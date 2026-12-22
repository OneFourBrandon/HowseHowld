-- Removing a roommate left them in every rotation and on every chore of theirs,
-- so their turns kept coming up with nobody to do them. Now their chores go to
-- the people who still live there, for good.

-- Takes someone who has left out of the household's chores.
create function private.release_chores(p_member_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_house public.households%rowtype;
  v_today date;
  -- The same notice as when someone goes away.
  v_cutoff timestamptz := now() + interval '3 hours';
  v_task record;
  v_row record;
  v_order uuid[];
  v_rest uuid[];
  v_turns integer;
  v_dropped integer;
  v_shared integer := 0;
  v_late uuid[];
  v_date date;
  v_due timestamptz;
begin
  select house.* into v_house
  from public.households house
  join public.household_members member on member.household_id = house.id
  where member.id = p_member_id;
  perform private.lock_chores(v_house.id);
  v_today := (now() at time zone v_house.timezone)::date;

  if not exists (select 1 from public.household_members where household_id = v_house.id and active) then
    return;
  end if;

  -- Turns too close to hand over, or already late. The one who left can no longer
  -- do them, so they are dropped rather than counted as missed.
  select coalesce(array_agg(occurrence.id), '{}'::uuid[]) into v_late
  from public.task_occurrences occurrence
  join public.task_definitions task on task.id = occurrence.task_id
  where occurrence.assignee_member_id = p_member_id
    and occurrence.status = 'assigned' and occurrence.due_at <= v_cutoff
    and (task.deleted_at is not null
      or (task.assignment_mode in ('rotation', 'fixed') and task.recurrence->>'frequency' <> 'once'))
    and not exists (select 1 from public.infractions where occurrence_id = occurrence.id);

  for v_task in
    select task.id, task.assignment_mode
    from public.task_definitions task
    where task.household_id = v_house.id and task.deleted_at is null
      and task.assignment_mode in ('rotation', 'fixed')
      and (task.fixed_member_id = p_member_id or (task.assignment_mode = 'rotation' and exists (
        select 1 from public.task_rotation_members rotation
        where rotation.task_id = task.id and rotation.member_id = p_member_id
      )))
    order by task.created_at, task.id
    for update of task
  loop
    -- Whose turn it is follows from how many turns there have been, so a shorter
    -- order starts at a different place. It is lined up again so that the next
    -- turn still goes to whoever was next.
    select count(*), count(*) filter (where id = any(v_late)) into v_turns, v_dropped
    from public.task_occurrences
    where task_id = v_task.id and not (status = 'assigned' and due_at > v_cutoff);

    v_rest := null;
    if v_task.assignment_mode = 'rotation' then
      select array_agg(member_id order by position) into v_order
      from public.task_rotation_members where task_id = v_task.id and active;
      select array_agg(member_id order by (place - 1 - v_turns % cardinality(v_order) + cardinality(v_order)) % cardinality(v_order))
      into v_rest
      from unnest(v_order) with ordinality turn(member_id, place)
      where member_id <> p_member_id;
    end if;

    -- A chore only they did is shared by everyone who is left. With several of
    -- those, a different roommate starts each one.
    if v_rest is null then
      select array_agg(id order by (place - 1 + v_shared) % total) into v_rest
      from (
        select id, row_number() over (order by joined_at, id) as place, count(*) over () as total
        from public.household_members where household_id = v_house.id and active
      ) housemate;
      v_shared := v_shared + 1;
    end if;

    v_turns := v_turns - v_dropped;
    delete from public.task_rotation_members where task_id = v_task.id;
    insert into public.task_rotation_members(task_id, household_id, member_id, position)
    select v_task.id, v_house.id, member_id, (v_turns + place - 1) % cardinality(v_rest)
    from unnest(v_rest) with ordinality turn(member_id, place);
    if v_task.assignment_mode = 'fixed' then
      update public.task_definitions set assignment_mode = 'rotation', fixed_member_id = null where id = v_task.id;
    end if;
  end loop;

  delete from public.task_rotation_members rotation
  using public.task_definitions task
  where task.id = rotation.task_id and rotation.member_id = p_member_id
    and task.deleted_at is null and task.assignment_mode in ('manual', 'one_off');
  update public.task_definitions set fixed_member_id = null
  where fixed_member_id = p_member_id and deleted_at is null;

  update public.notification_outbox set status = 'cancelled'
  where entity_type = 'task_occurrence' and status = 'pending' and entity_id = any(v_late);
  delete from public.task_occurrences where id = any(v_late);

  -- One-time chores have no next turn, so a late one moves to the next day that
  -- leaves enough notice.
  for v_row in
    select occurrence.id, occurrence.task_id, task.due_time, task.title
    from public.task_occurrences occurrence
    join public.task_definitions task on task.id = occurrence.task_id
    where occurrence.assignee_member_id = p_member_id
      and occurrence.status = 'assigned' and occurrence.due_at <= v_cutoff
      and not exists (select 1 from public.infractions where occurrence_id = occurrence.id)
    for update of occurrence
  loop
    select day::date into v_date
    from generate_series(v_today, v_today + 60, interval '1 day') day
    where (day::date + v_row.due_time) at time zone v_house.timezone > v_cutoff
      and not exists (
        select 1 from public.task_occurrences where task_id = v_row.task_id and scheduled_date = day::date
      )
    order by day limit 1;
    v_due := (v_date + v_row.due_time) at time zone v_house.timezone;

    update public.task_occurrences set scheduled_date = v_date, due_at = v_due, postponed_from = null where id = v_row.id;
    update public.task_definitions set starts_on = v_date where id = v_row.task_id and assignment_mode <> 'manual';
    update public.notification_outbox set status = 'cancelled'
    where entity_type = 'task_occurrence' and status = 'pending' and entity_id = v_row.id;
    insert into public.notification_outbox(
      household_id, member_id, kind, entity_type, entity_id, scheduled_at,
      title, body, deep_link, urgency
    ) values (
      v_house.id, p_member_id, 'task_reminder', 'task_occurrence', v_row.id, v_due - interval '30 minutes',
      'Last call: ' || v_row.title, 'Due in 30 minutes', '/chores', 'high'
    ) on conflict do nothing;
  end loop;

  update public.household_members set away_from = null, back_on = null where id = p_member_id;
  perform private.reassign_open_chores(v_house.id, p_member_id);
end
$$;
revoke all on function private.release_chores(uuid) from public, anon, authenticated;

create or replace function private.remove_household_member_impl(p_member_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.household_members%rowtype;
  v_actor_member_id uuid;
  v_before public.task_occurrences[];
begin
  select * into v_target
  from public.household_members
  where id = p_member_id and active;
  if v_target.id is null then
    raise exception 'That roommate is no longer active';
  end if;
  if not private.is_household_owner(v_target.household_id) then
    raise exception 'Only the household owner can remove roommates';
  end if;
  if v_target.role = 'owner' then
    raise exception 'The household owner cannot be removed';
  end if;

  v_actor_member_id := private.current_member_id(v_target.household_id);
  update public.household_members
  set active = false, left_at = now()
  where id = p_member_id and active;
  update public.member_recovery_codes
  set revoked_at = now()
  where member_id = p_member_id
    and used_at is null
    and revoked_at is null;

  insert into public.audit_events (
    household_id, actor_member_id, action, entity_type, entity_id,
    before_data, after_data, summary
  ) values (
    v_target.household_id, v_actor_member_id, 'member.removed',
    'household_members', p_member_id,
    jsonb_build_object('profile_id', v_target.profile_id, 'active', true),
    jsonb_build_object('profile_id', v_target.profile_id, 'active', false),
    'Roommate removed from the household'
  );

  perform private.lock_chores(v_target.household_id);
  v_before := array(
    select occurrence from public.task_occurrences occurrence
    where occurrence.household_id = v_target.household_id and occurrence.status = 'assigned'
  );
  perform private.release_chores(p_member_id);

  -- One message per roommate whose turns changed. The admin who did this sees it
  -- on screen.
  insert into public.notification_outbox(
    household_id, member_id, kind, entity_type, entity_id, scheduled_at,
    title, body, deep_link, urgency
  )
  select distinct on (occurrence.assignee_member_id)
    v_target.household_id, occurrence.assignee_member_id, 'chore_turns', 'household_member', p_member_id, now(),
    private.member_display_name(p_member_id) || ' left the house',
    'Your chore turns changed. Next is ' || task.title || ' on ' || to_char(occurrence.scheduled_date, 'Dy, Mon FMDD'),
    '/chores', 'normal'
  from public.task_occurrences occurrence
  join public.task_definitions task on task.id = occurrence.task_id
  where occurrence.household_id = v_target.household_id
    and occurrence.status = 'assigned' and occurrence.due_at > now()
    and occurrence.assignee_member_id is distinct from v_actor_member_id
    and exists (
      select 1 from public.task_occurrences changed
      where changed.household_id = v_target.household_id and changed.status = 'assigned'
        and changed.assignee_member_id = occurrence.assignee_member_id
        and not exists (
          select 1 from unnest(v_before) earlier
          where (earlier.task_id, earlier.scheduled_date, earlier.assignee_member_id)
            = (changed.task_id, changed.scheduled_date, changed.assignee_member_id)
        )
    )
  order by occurrence.assignee_member_id, occurrence.due_at, occurrence.id
  on conflict do nothing;
end
$$;

-- Houses where someone was already removed.
do $$
declare
  v_member uuid;
begin
  for v_member in
    select member.id
    from public.household_members member
    where not member.active and (
      exists (
        select 1 from public.task_rotation_members rotation
        join public.task_definitions task on task.id = rotation.task_id
        where rotation.member_id = member.id and task.deleted_at is null
      )
      or exists (
        select 1 from public.task_definitions task
        where task.fixed_member_id = member.id and task.deleted_at is null
      )
      or exists (
        select 1 from public.task_occurrences occurrence
        where occurrence.assignee_member_id = member.id and occurrence.status = 'assigned'
      )
    )
    order by member.left_at, member.id
  loop
    perform private.release_chores(v_member);
  end loop;
end
$$;
