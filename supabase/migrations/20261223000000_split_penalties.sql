-- The penalty account is gone. A missed chore's penalty is now split between
-- every roommate except the one who missed it, on the same balances as
-- everything else. A covered chore still pays the roommate who covered it.

-- The split, in whole cents. Leftover cents go to roommates in an order that
-- changes from one penalty to the next, so nobody always gets the extra one.
-- It is empty when there is nobody to pay, or when the penalized roommate has
-- left and will never pay it.
create function private.penalty_shares(
  p_household_id uuid, p_member_id uuid, p_amount_cents bigint, p_seed uuid
)
returns table(member_id uuid, amount_cents bigint)
language sql stable security definer set search_path = '' as $$
  select split.id, split.cents
  from (
    select other.id,
      p_amount_cents / count(*) over ()
        + (row_number() over (order by md5(other.id::text || p_seed::text)) <= p_amount_cents % count(*) over ())::integer as cents
    from public.household_members other
    where other.household_id = p_household_id and other.active and other.id <> p_member_id
      and exists (select 1 from public.household_members where id = p_member_id and active)
  ) split
  where split.cents > 0
$$;
revoke all on function private.penalty_shares(uuid, uuid, bigint, uuid) from public, anon, authenticated;

create or replace function private.post_penalty(p_infraction_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.infractions%rowtype;
  v_transaction uuid;
begin
  select * into v_row from public.infractions where id = p_infraction_id for update;
  if v_row.ledger_transaction_id is not null or v_row.status not in ('pending', 'disputed', 'upheld') then return; end if;
  -- A claim settles its own penalty when it is decided.
  if private.infraction_has_live_claim(p_infraction_id) then return; end if;
  if not exists (
    select 1 from private.penalty_shares(v_row.household_id, v_row.member_id, v_row.amount_cents, v_row.id)
  ) then
    update public.infractions set status = 'excused', resolved_at = now() where id = p_infraction_id;
    return;
  end if;
  insert into public.ledger_transactions(
    household_id, type, source_id, description, posted_at
  ) values (
    v_row.household_id, 'penalty', v_row.id, 'Missed chore penalty', now()
  ) returning id into v_transaction;
  insert into public.ledger_entries(household_id, transaction_id, member_id, amount_cents)
  values (v_row.household_id, v_transaction, v_row.member_id, -v_row.amount_cents);
  insert into public.ledger_entries(household_id, transaction_id, member_id, amount_cents)
  select v_row.household_id, v_transaction, share.member_id, share.amount_cents
  from private.penalty_shares(v_row.household_id, v_row.member_id, v_row.amount_cents, v_row.id) share;
  perform private.assert_balanced_transaction(v_transaction);
  update public.infractions
  set status = 'upheld', resolved_at = coalesce(resolved_at, now()),
      ledger_transaction_id = v_transaction
  where id = p_infraction_id;
end
$$;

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
      and infraction.ledger_transaction_id is null
      -- An upheld penalty posts once nobody can cover the chore any more. An
      -- undecided one waits for the end of the review.
      and (
        infraction.dispute_deadline < now()
        or (infraction.status = 'upheld' and exists (
          select 1
          from public.task_occurrences occurrence
          join public.households house on house.id = occurrence.household_id
          where occurrence.id = infraction.occurrence_id
            and private.chore_claim_deadline(occurrence.scheduled_date, house.timezone) <= now()
        ))
      )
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

drop function public.propose_fund_payment(integer);
drop function private.propose_fund_payment_impl(integer);
drop function public.confirm_fund_payment(uuid, boolean);
drop function private.confirm_fund_payment_impl(uuid, boolean);

-- What is still owed to the account moves to the other roommates. The penalized
-- roommate's balance already carries the charge, so it does not change. Whatever
-- was already paid in, oldest penalties first, stays as it was recorded.
do $$
declare
  v_member record;
  v_entry record;
  v_left bigint;
  v_take bigint;
begin
  lock table public.ledger_transactions, public.ledger_entries, public.infractions in share row exclusive mode;

  -- Nobody can confirm these now. The debt they were for stays on the balance.
  update public.fund_payments set status = 'rejected', confirmed_at = now() where status = 'pending';

  for v_member in
    select entry.member_id, sum(entry.fund_liability_cents)::bigint owed
    from public.ledger_entries entry
    where entry.member_id is not null
    group by entry.member_id having sum(entry.fund_liability_cents) > 0
  loop
    v_left := v_member.owed;
    for v_entry in
      select entry.id, entry.household_id, entry.transaction_id, entry.fund_liability_cents, infraction.id infraction_id
      from public.infractions infraction
      join public.ledger_transactions transaction on transaction.id = infraction.ledger_transaction_id
      join public.ledger_entries entry on entry.transaction_id = transaction.id
        and entry.member_id = infraction.member_id and entry.fund_liability_cents > 0
      where infraction.member_id = v_member.member_id and infraction.status in ('upheld', 'paid')
      order by infraction.status = 'paid', transaction.posted_at desc, entry.id
    loop
      exit when v_left <= 0;
      v_take := least(v_left, v_entry.fund_liability_cents);
      insert into public.ledger_entries(household_id, transaction_id, member_id, amount_cents)
      select v_entry.household_id, v_entry.transaction_id, share.member_id, share.amount_cents
      from private.penalty_shares(v_entry.household_id, v_member.member_id, v_take, v_entry.infraction_id) share;
      -- Nobody to pay: leave the old entry alone.
      if not found then exit; end if;
      delete from public.ledger_entries
      where transaction_id = v_entry.transaction_id and household_fund and amount_cents = v_take;
      update public.ledger_entries set amount_cents = amount_cents - v_take
      where transaction_id = v_entry.transaction_id and household_fund;
      update public.ledger_entries set fund_liability_cents = fund_liability_cents - v_take
      where id = v_entry.id;
      perform private.assert_balanced_transaction(v_entry.transaction_id);
      v_left := v_left - v_take;
    end loop;
  end loop;
end
$$;
