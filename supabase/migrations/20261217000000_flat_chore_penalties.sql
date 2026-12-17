-- Keep each household's base amount. Existing infractions and claims retain
-- the amounts recorded when they were created.
alter table public.households add column chore_penalty_cents integer not null
  default 1000 check (chore_penalty_cents between 1 and 1000000);

update public.households set chore_penalty_cents = penalty_tiers[1]
where penalty_tiers[1] <> chore_penalty_cents;

drop function public.update_penalty_tiers(uuid, integer[]);
drop function private.update_penalty_tiers_impl(uuid, integer[]);
alter table public.households drop column penalty_tiers;
drop function private.valid_penalty_tiers(integer[]);

create function private.update_chore_penalty_impl(p_household_id uuid, p_amount_cents integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.household_members
    where id = private.current_member_id(p_household_id)
      and household_id = p_household_id and active and role = 'owner'
  ) then raise exception 'Only the admin can change the chore penalty.'; end if;
  if p_amount_cents is null or p_amount_cents not between 1 and 1000000 then
    raise exception 'Enter an amount between $0.01 and $10,000.00.';
  end if;
  update public.households set chore_penalty_cents = p_amount_cents where id = p_household_id;
end;
$$;
revoke all on function private.update_chore_penalty_impl(uuid, integer) from public, anon;
grant execute on function private.update_chore_penalty_impl(uuid, integer) to authenticated;

create function public.update_chore_penalty(p_household_id uuid, p_amount_cents integer)
returns void language sql security invoker set search_path = '' as $$
  select private.update_chore_penalty_impl(p_household_id, p_amount_cents);
$$;
revoke all on function public.update_chore_penalty(uuid, integer) from public, anon;
grant execute on function public.update_chore_penalty(uuid, integer) to authenticated;

create or replace function private.process_due_work()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_occurrence record;
  v_infraction public.infractions%rowtype;
  v_household_id uuid;
  v_claim_id uuid;
  v_missed integer := 0;
  v_finalized integer := 0;
  v_departures integer := 0;
  v_calendar_notifications integer := 0;
  v_driveway_notifications integer := 0;
  v_claims_lapsed integer := 0;
  v_claims_resolved integer := 0;
begin
  perform private.generate_task_occurrences(30);
  v_departures := private.generate_departure_occurrences(30);
  v_calendar_notifications := private.enqueue_calendar_reminders();
  v_driveway_notifications := private.enqueue_departure_reminders();

  -- A chore counts as missed only once its household's grace period has ended.
  for v_occurrence in
    select occurrence.id, occurrence.household_id, occurrence.assignee_member_id, house.chore_penalty_cents
    from public.task_occurrences occurrence
    join public.households house on house.id = occurrence.household_id
    where occurrence.status = 'assigned' and occurrence.due_at < now()
      and occurrence.due_at + make_interval(mins => house.chore_grace_minutes) < now()
    for update of occurrence skip locked
  loop
    update public.task_occurrences set status = 'missed' where id = v_occurrence.id;
    insert into public.infractions(
      household_id, occurrence_id, member_id, amount_cents, dispute_deadline
    ) values (
      v_occurrence.household_id, v_occurrence.id, v_occurrence.assignee_member_id,
      v_occurrence.chore_penalty_cents,
      now() + interval '7 days'
    ) on conflict (occurrence_id) do nothing;
    update public.notification_outbox set status = 'cancelled'
    where entity_id = v_occurrence.id and status = 'pending';
    v_missed := v_missed + 1;
  end loop;

  -- This also creates the first item for a newly configured queue and advances
  -- queues whose previous item was marked missed above.
  for v_household_id in
    select distinct task.household_id
    from public.task_definitions task
    where task.active and task.recurrence->>'frequency' = 'rolling_queue'
  loop
    perform private.ensure_rolling_queue_occurrences_impl(v_household_id, 30);
  end loop;

  -- A claim without its after photo by the deadline lapses, and the infraction
  -- returns to the normal review.
  update public.chore_claims set status = 'lapsed', resolved_at = now()
  where status = 'claimed' and claim_deadline <= now();
  get diagnostics v_claims_lapsed = row_count;

  -- Each claim and each penalty settles on its own, so one bad row is logged
  -- and retried next minute instead of blocking every household's due work.
  for v_claim_id in
    select id from public.chore_claims where status = 'submitted'
    for update skip locked
  loop
    begin
      if private.resolve_chore_claim(v_claim_id) <> 'submitted' then
        v_claims_resolved := v_claims_resolved + 1;
      end if;
    exception when others then
      raise warning 'Could not resolve chore claim %: %', v_claim_id, sqlerrm;
    end;
  end loop;

  for v_infraction in
    select * from public.infractions infraction
    where infraction.status in ('pending', 'disputed', 'upheld')
      and infraction.dispute_deadline < now()
      and infraction.ledger_transaction_id is null
      and not private.infraction_has_live_claim(infraction.id)
    for update skip locked
  loop
    begin
      perform private.post_penalty(v_infraction.id);
      v_finalized := v_finalized + 1;
    exception when others then
      raise warning 'Could not post penalty for infraction %: %', v_infraction.id, sqlerrm;
    end;
  end loop;

  return jsonb_build_object(
    'missed', v_missed,
    'finalized', v_finalized,
    'departures', v_departures,
    'calendar_notifications', v_calendar_notifications,
    'driveway_notifications', v_driveway_notifications,
    'claims_lapsed', v_claims_lapsed,
    'claims_resolved', v_claims_resolved
  );
end
$$;
