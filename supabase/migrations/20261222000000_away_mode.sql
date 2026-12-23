-- A roommate can say they are away until a set day. Until then their chores go
-- to roommates who are home, and in a rotation they take over one later turn
-- from whoever covered, so everyone still does the same number of turns. When
-- nobody who does a chore is home, the chore pauses and the order stands still.

-- Away from away_from up to, but not including, back_on. The dates decide it on
-- their own, so nothing has to run for a roommate to be back.
alter table public.household_members
  add column away_from date,
  add column back_on date,
  add constraint household_members_away_check check (
    (away_from is null and back_on is null)
    or (away_from is not null and back_on is not null and back_on > away_from)
  );

alter table public.task_occurrences
  -- Whose chore this is, when the assignee is only covering it.
  add column covering_for_member_id uuid references public.household_members(id),
  -- The covered turn this one makes up for: the roommate who was away takes the
  -- turn of the one who covered.
  add column repays_occurrence_id uuid references public.task_occurrences(id) on delete set null,
  -- The day a one-time chore was meant for, while it waits for someone to be home.
  -- The chore's own starts_on moves with it, so editing the chore keeps its new day.
  add column postponed_from date,
  add constraint task_occurrences_covering_check check (
    covering_for_member_id is null
    or (covering_for_member_id <> assignee_member_id and repays_occurrence_id is null)
  );
create index task_occurrences_covering_idx on public.task_occurrences(covering_for_member_id)
  where covering_for_member_id is not null;
create index task_occurrences_repays_idx on public.task_occurrences(repays_occurrence_id)
  where repays_occurrence_id is not null;

create function private.is_away(p_member_id uuid, p_date date)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.household_members
    where id = p_member_id and p_date >= away_from and p_date < back_on
  )
$$;
revoke all on function private.is_away(uuid, date) from public, anon, authenticated;

-- Who stands in for a chore that belongs to one person. There is no rotation to
-- even these out later, so they go to whoever has covered the fewest lately.
create function private.pick_cover(p_household_id uuid, p_task_id uuid, p_date date)
returns uuid language sql stable security definer set search_path = '' as $$
  select member.id
  from public.household_members member
  where member.household_id = p_household_id and member.active
    and not private.is_away(member.id, p_date)
  order by (
    select count(*)
    from public.task_occurrences covered
    join public.task_definitions task on task.id = covered.task_id
    where covered.assignee_member_id = member.id
      and covered.covering_for_member_id is not null
      and task.assignment_mode <> 'rotation'
      and covered.scheduled_date between p_date - 60 and p_date
      and not (covered.task_id = p_task_id and covered.scheduled_date = p_date)
  ), member.joined_at, member.id
  limit 1
$$;
revoke all on function private.pick_cover(uuid, uuid, date) from public, anon, authenticated;

-- Who takes on a one-person chore for good when its roommate has left the house.
create function private.pick_successor(p_household_id uuid, p_date date)
returns uuid language sql stable security definer set search_path = '' as $$
  select member.id
  from public.household_members member
  where member.household_id = p_household_id and member.active
    and not private.is_away(member.id, p_date)
  order by (
    select count(*) from public.task_occurrences
    where assignee_member_id = member.id and status = 'assigned'
  ), member.joined_at, member.id
  limit 1
$$;
revoke all on function private.pick_successor(uuid, date) from public, anon, authenticated;

-- Decides one turn of a rotating or fixed chore from the turns before it. No
-- assignee means nobody who does this chore is home that day: it is paused.
create function private.pick_chore_assignee(
  p_task_id uuid, p_date date,
  out assignee_id uuid, out covering_for_id uuid, out repays_id uuid
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_task public.task_definitions%rowtype;
  v_order uuid[];
  v_slot integer;
  v_owner uuid;
  v_once boolean;
begin
  select * into v_task from public.task_definitions where id = p_task_id;
  -- A one-time chore that is being moved is not a turn before itself.
  v_once := v_task.recurrence->>'frequency' = 'once';

  if v_task.assignment_mode = 'fixed' then
    if private.is_away(v_task.fixed_member_id, p_date) then
      assignee_id := private.pick_cover(v_task.household_id, p_task_id, p_date);
      covering_for_id := case when assignee_id is not null then v_task.fixed_member_id end;
    else
      assignee_id := v_task.fixed_member_id;
    end if;
    return;
  end if;
  if v_task.assignment_mode <> 'rotation' then return; end if;

  select array_agg(member_id order by position) into v_order
  from public.task_rotation_members where task_id = p_task_id and active;
  if not exists (
    select 1 from public.household_members
    where id = any(v_order) and active and not private.is_away(id, p_date)
  ) then return; end if;

  -- Paused days have no turn, so they do not move the order along.
  select count(*) % cardinality(v_order) into v_slot
  from public.task_occurrences
  where task_id = p_task_id and scheduled_date < p_date and not (v_once and status = 'assigned');
  v_owner := v_order[v_slot + 1];

  -- Someone this roommate covered for takes this turn in return, oldest first.
  select covered.id, covered.covering_for_member_id into repays_id, assignee_id
  from public.task_occurrences covered
  join public.household_members member on member.id = covered.covering_for_member_id and member.active
  where covered.task_id = p_task_id
    and covered.assignee_member_id = v_owner
    and covered.covering_for_member_id = any(v_order)
    and covered.scheduled_date < p_date and not (v_once and covered.status = 'assigned')
    and not private.is_away(covered.covering_for_member_id, p_date)
    and not exists (
      select 1 from public.task_occurrences repaid
      where repaid.repays_occurrence_id = covered.id and repaid.scheduled_date < p_date
    )
  order by covered.scheduled_date
  limit 1;
  if repays_id is not null then return; end if;

  if not private.is_away(v_owner, p_date) then
    assignee_id := v_owner;
    return;
  end if;

  -- The next roommate in the order who is home covers. Over a longer absence
  -- the turns spread out: whoever is owed the fewest goes first.
  select candidate.member_id into assignee_id
  from unnest(v_order) with ordinality candidate(member_id, place)
  join public.household_members member on member.id = candidate.member_id and member.active
  where not private.is_away(candidate.member_id, p_date)
  order by (
    select count(*) from public.task_occurrences covered
    where covered.task_id = p_task_id
      and covered.assignee_member_id = candidate.member_id
      and covered.covering_for_member_id is not null
      and covered.scheduled_date < p_date and not (v_once and covered.status = 'assigned')
      and not exists (
        select 1 from public.task_occurrences repaid
        where repaid.repays_occurrence_id = covered.id and repaid.scheduled_date < p_date
      )
  ), (candidate.place - 1 - v_slot + cardinality(v_order)) % cardinality(v_order)
  limit 1;
  covering_for_id := case when assignee_id is not null then v_owner end;
end
$$;
revoke all on function private.pick_chore_assignee(uuid, date) from public, anon, authenticated;

-- The first day from p_date on when someone who does this chore is home. People
-- only become home on the day they are back, so those are the only days to check.
create function private.next_chore_date(p_task_id uuid, p_date date)
returns date language sql stable security definer set search_path = '' as $$
  select min(day.value)
  from public.task_definitions task
  cross join lateral (
    select p_date as value
    union all
    select back_on from public.household_members
    where household_id = task.household_id and active and back_on > p_date
  ) day
  where task.id = p_task_id and case
    when task.assignment_mode in ('rotation', 'fixed')
      then (private.pick_chore_assignee(task.id, day.value)).assignee_id is not null
    else exists (
      select 1 from public.household_members member
      where member.household_id = task.household_id and member.active
        and not private.is_away(member.id, day.value)
    )
  end
$$;
revoke all on function private.next_chore_date(uuid, date) from public, anon, authenticated;

-- Generation -------------------------------------------------------------------

create or replace function private.generate_task_occurrences(p_horizon_days integer default 30)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.task_definitions%rowtype;
  v_house public.households%rowtype;
  v_date date;
  v_matches boolean;
  v_pick record;
  v_inserted integer := 0;
  v_due timestamptz;
  v_interval integer;
  v_month_difference integer;
  v_month_last_day integer;
  v_postponed_from date;
begin
  for v_task in
    select * from public.task_definitions
    where active and assignment_mode in ('fixed', 'rotation')
  loop
    select * into v_house from public.households where id = v_task.household_id;
    v_interval := greatest(coalesce((v_task.recurrence->>'interval')::integer, 1), 1);

    for v_date in
      select generate_series(
        greatest(v_task.starts_on, (now() at time zone v_house.timezone)::date),
        least(
          coalesce(v_task.ends_on, (now() at time zone v_house.timezone)::date + p_horizon_days),
          (now() at time zone v_house.timezone)::date + p_horizon_days
        ),
        interval '1 day'
      )::date
    loop
      if exists (
        select 1 from public.task_occurrences where task_id = v_task.id and scheduled_date = v_date
      ) then continue; end if;

      v_month_difference :=
        (extract(year from v_date)::integer - extract(year from v_task.starts_on)::integer) * 12
        + extract(month from v_date)::integer - extract(month from v_task.starts_on)::integer;
      v_month_last_day := extract(
        day from (date_trunc('month', v_date) + interval '1 month - 1 day')
      )::integer;

      v_matches := case coalesce(v_task.recurrence->>'frequency', 'weekly')
        when 'daily' then
          ((v_date - v_task.starts_on) % v_interval) = 0
        when 'weekly' then
          ((v_date - v_task.starts_on) / 7) % v_interval = 0
          and (
            (
              coalesce(jsonb_array_length(v_task.recurrence->'weekdays'), 0) = 0
              and extract(isodow from v_date) = extract(isodow from v_task.starts_on)
            )
            or exists (
              select 1
              from jsonb_array_elements_text(coalesce(v_task.recurrence->'weekdays', '[]'::jsonb)) weekday(value)
              where weekday.value::integer = extract(isodow from v_date)::integer
            )
          )
        when 'monthly' then
          v_month_difference % v_interval = 0
          and extract(day from v_date)::integer = least(
            extract(day from v_task.starts_on)::integer,
            v_month_last_day
          )
        when 'once' then
          v_date = v_task.starts_on and not exists (
            select 1 from public.task_occurrences
            where task_id = v_task.id and scheduled_date >= v_task.starts_on
          )
        else false
      end;

      if not v_matches then continue; end if;

      -- A one-time chore has no next turn, so instead of being skipped it waits
      -- for the first day someone who does it is home.
      v_postponed_from := null;
      if v_task.recurrence->>'frequency' = 'once' then
        v_date := private.next_chore_date(v_task.id, v_task.starts_on);
        if v_date is null then continue; end if;
        v_postponed_from := nullif(v_task.starts_on, v_date);
      end if;

      v_due := (v_date + v_task.due_time) at time zone v_house.timezone;
      -- A day that was paused stays skipped once its due time has passed, so
      -- coming home early never starts with a chore that is already late.
      if v_due <= now() and v_task.created_at < v_due then continue; end if;
      -- Nor is anyone handed a chore in its last three hours, unless it was
      -- created or edited just now and is meant to start today.
      if v_due > now() and v_due <= now() + interval '3 hours'
        and greatest(v_task.created_at, v_task.updated_at) < now() then continue; end if;

      select * into v_pick from private.pick_chore_assignee(v_task.id, v_date);
      if v_pick.assignee_id is null then continue; end if;

      insert into public.task_occurrences(
        household_id, task_id, scheduled_date, assignee_member_id, due_at,
        covering_for_member_id, repays_occurrence_id, postponed_from
      ) values (
        v_task.household_id, v_task.id, v_date, v_pick.assignee_id, v_due,
        v_pick.covering_for_id, v_pick.repays_id, v_postponed_from
      ) on conflict (task_id, scheduled_date) do nothing;

      if found then
        v_inserted := v_inserted + 1;
        if v_postponed_from is not null then
          update public.task_definitions set starts_on = v_date where id = v_task.id;
        end if;
        insert into public.notification_outbox(
          household_id, member_id, kind, entity_type, entity_id, scheduled_at,
          title, body, deep_link, urgency
        )
        select
          v_task.household_id, v_pick.assignee_id, 'task_reminder', 'task_occurrence',
          occurrence.id,
          (v_date + reminder.local_time) at time zone v_house.timezone,
          case when reminder.local_time = '23:30' then 'Last call: ' || v_task.title else v_task.title end,
          'Due by ' || to_char(v_task.due_time, 'HH12:MI AM'),
          '/chores',
          case when reminder.local_time = '23:30' then 'high' else 'normal' end
        from public.task_occurrences occurrence
        cross join lateral (
          select (value->>'value')::time as local_time
          from jsonb_array_elements(coalesce(v_task.reminder_override, v_house.default_task_reminders))
          where value->>'type' = 'local_time'
        ) reminder
        where occurrence.task_id = v_task.id
          and occurrence.scheduled_date = v_date
          and (v_date + reminder.local_time) at time zone v_house.timezone < v_due
        on conflict do nothing;
      end if;
    end loop;
  end loop;

  return v_inserted;
end
$$;

-- The queue chores that can be handed out on a day: someone in the rotation is
-- home and gets the same three hours' notice, except for one added or edited that day.
create function private.queue_chores_on(p_household_id uuid, p_date date)
returns setof public.task_definitions
language sql stable security definer set search_path = '' as $$
  select task.*
  from public.task_definitions task
  join public.households house on house.id = task.household_id
  cross join lateral (select (p_date + task.due_time) at time zone house.timezone as due_at) turn
  where task.household_id = p_household_id
    and task.active
    and task.assignment_mode = 'rotation'
    and task.recurrence->>'frequency' = 'rolling_queue'
    and task.starts_on <= p_date
    and (task.ends_on is null or task.ends_on >= p_date)
    and turn.due_at > now()
    and (turn.due_at > now() + interval '3 hours'
      or (greatest(task.created_at, task.updated_at) at time zone house.timezone)::date >= p_date)
    and (private.pick_chore_assignee(task.id, p_date)).assignee_id is not null
$$;
revoke all on function private.queue_chores_on(uuid, date) from public, anon, authenticated;

-- The queue passes over a chore on a day when nobody in its rotation is home.
create or replace function private.ensure_rolling_queue_occurrences_impl(
  p_household_id uuid,
  p_horizon_days integer default 30
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_house public.households%rowtype;
  v_date date;
  v_start_date date;
  v_free date;
  v_cutoff timestamptz := now() + interval '3 hours';
  v_winner public.task_definitions%rowtype;
  v_open_count integer;
  v_pick record;
  v_due timestamptz;
  v_occurrence_id uuid;
  v_horizon integer := greatest(1, least(coalesce(p_horizon_days, 30), 90));
begin
  if (select auth.uid()) is not null
    and not private.is_household_member(p_household_id)
  then
    raise exception 'Household membership required';
  end if;

  select * into v_house
  from public.households
  where id = p_household_id;

  if not found then
    raise exception 'Household not found';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_household_id::text, 0));

  -- Turns can be booked far ahead while people in the queue are away. When someone
  -- joins or edits a queue chore in the meantime and an earlier day could be used
  -- after all, the turns after that day are booked again, from that day on. With
  -- none of them away, or only today free, everyone keeps the day they have.
  select greatest(
    (now() at time zone v_house.timezone)::date + 1,
    coalesce(max(occurrence.scheduled_date) + 1, (now() at time zone v_house.timezone)::date + 1)
  )
  into v_start_date
  from public.task_occurrences occurrence
  join public.task_definitions task on task.id = occurrence.task_id
  where occurrence.household_id = p_household_id
    and task.recurrence->>'frequency' = 'rolling_queue'
    and not (occurrence.status = 'assigned' and occurrence.due_at > v_cutoff);

  select min(day.value)::date into v_free
  from generate_series(v_start_date, (
    select max(occurrence.scheduled_date) - 1
    from public.task_occurrences occurrence
    join public.task_definitions task on task.id = occurrence.task_id
    where occurrence.household_id = p_household_id
      and occurrence.status = 'assigned'
      and task.recurrence->>'frequency' = 'rolling_queue'
  ), interval '1 day') day(value)
  where exists (
    select 1
    from public.household_members member
    join public.task_rotation_members rotation on rotation.member_id = member.id and rotation.active
    join public.task_definitions task on task.id = rotation.task_id and task.active
    where member.household_id = p_household_id and member.active
      and member.back_on > (now() at time zone v_house.timezone)::date
      and task.recurrence->>'frequency' = 'rolling_queue'
  )
  and not exists (
    select 1
    from public.task_occurrences occurrence
    join public.task_definitions task on task.id = occurrence.task_id
    where occurrence.household_id = p_household_id
      and occurrence.scheduled_date = day.value::date
      and task.recurrence->>'frequency' = 'rolling_queue'
  )
  and exists (
    select 1 from private.queue_chores_on(p_household_id, day.value::date) chore
    where not exists (
      select 1 from public.task_occurrences
      where task_id = chore.id and status = 'assigned'
    )
  );

  if v_free is not null then
    with stopped as (
      delete from public.task_occurrences
      where id in (
        select occurrence.id
        from public.task_occurrences occurrence
        join public.task_definitions task on task.id = occurrence.task_id
        where occurrence.household_id = p_household_id
          and occurrence.status = 'assigned' and occurrence.due_at > v_cutoff
          and occurrence.scheduled_date > v_free
          and task.recurrence->>'frequency' = 'rolling_queue'
        for update of occurrence skip locked
      )
      returning id
    )
    update public.notification_outbox set status = 'cancelled'
    where entity_type = 'task_occurrence' and status = 'pending'
      and entity_id in (select id from stopped);
  end if;

  select count(*)::integer into v_open_count
  from public.task_occurrences occurrence
  join public.task_definitions task on task.id = occurrence.task_id
  where occurrence.household_id = p_household_id
    and occurrence.status = 'assigned'
    and task.recurrence->>'frequency' = 'rolling_queue';

  if v_open_count >= 2 then
    return 0;
  end if;

  select greatest(
    (now() at time zone v_house.timezone)::date,
    coalesce(max(occurrence.scheduled_date) + 1, (now() at time zone v_house.timezone)::date),
    v_free
  )
  into v_start_date
  from public.task_occurrences occurrence
  join public.task_definitions task on task.id = occurrence.task_id
  where occurrence.household_id = p_household_id
    and task.recurrence->>'frequency' = 'rolling_queue';

  for v_date in
    select generate_series(v_start_date, v_start_date + v_horizon, interval '1 day')::date
  loop
    select candidate.* into v_winner
    from private.queue_chores_on(p_household_id, v_date) candidate
    where not exists (
      select 1
      from public.task_occurrences open_occurrence
      where open_occurrence.task_id = candidate.id
        and open_occurrence.status = 'assigned'
    )
    order by
      (select count(*) from public.task_occurrences history where history.task_id = candidate.id),
      candidate.starts_on,
      candidate.id
    limit 1;

    if not found then
      -- The day belongs to a queued chore that is still open, so the next one is
      -- chosen when that is done. Booking past it, to the day someone who is away
      -- gets back, would leave the days in between empty.
      if exists (select 1 from private.queue_chores_on(p_household_id, v_date)) then return 0; end if;
      continue;
    end if;

    select * into v_pick from private.pick_chore_assignee(v_winner.id, v_date);

    v_due := (v_date + v_winner.due_time) at time zone v_house.timezone;
    v_occurrence_id := null;
    insert into public.task_occurrences(
      household_id, task_id, scheduled_date, assignee_member_id, due_at,
      covering_for_member_id, repays_occurrence_id
    ) values (
      p_household_id, v_winner.id, v_date, v_pick.assignee_id, v_due,
      v_pick.covering_for_id, v_pick.repays_id
    )
    on conflict (task_id, scheduled_date) do nothing
    returning id into v_occurrence_id;

    if v_occurrence_id is null then
      continue;
    end if;

    insert into public.notification_outbox(
      household_id, member_id, kind, entity_type, entity_id, scheduled_at,
      title, body, deep_link, urgency
    )
    select
      p_household_id, v_pick.assignee_id, 'task_reminder', 'task_occurrence', v_occurrence_id,
      (v_date + reminder.local_time) at time zone v_house.timezone,
      case when reminder.local_time = '23:30' then 'Last call: ' || v_winner.title else v_winner.title end,
      'Due by ' || to_char(v_winner.due_time, 'HH12:MI AM'),
      '/chores',
      case when reminder.local_time = '23:30' then 'high' else 'normal' end
    from (
      select (value->>'value')::time as local_time
      from jsonb_array_elements(coalesce(v_winner.reminder_override, v_house.default_task_reminders))
      where value->>'type' = 'local_time'
    ) reminder
    where (v_date + reminder.local_time) at time zone v_house.timezone < v_due
    on conflict do nothing;

    return 1;
  end loop;

  return 0;
end
$$;

-- Handing chores over ----------------------------------------------------------

-- Takes everything a hand-over may change, in the order that editing and
-- finishing a chore take it, so people acting at the same moment wait for each
-- other instead of one of them getting an error.
create function private.lock_chores(p_household_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.task_definitions
  where household_id = p_household_id and deleted_at is null
  order by id for no key update;
  perform 1 from public.task_occurrences
  where household_id = p_household_id and status = 'assigned'
  order by id for no key update;
  perform pg_advisory_xact_lock(hashtextextended(p_household_id::text, 0));
end
$$;
revoke all on function private.lock_chores(uuid) from public, anon, authenticated;

create function private.lock_chores_of_task(p_task_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
begin
  select household_id into v_household from public.task_definitions where id = p_task_id;
  if private.is_household_member(v_household) then perform private.lock_chores(v_household); end if;
end
$$;
revoke all on function private.lock_chores_of_task(uuid) from public, anon;
grant execute on function private.lock_chores_of_task(uuid) to authenticated;

-- Editing a chore can hand over others too, so it waits its turn as well.
create or replace function public.update_task(p_task_id uuid, p_input jsonb)
returns void language sql security invoker set search_path = '' as $$
  select private.lock_chores_of_task(p_task_id);
  select private.update_task_impl(p_task_id, p_input);
$$;

-- Brings the open chores a roommate is part of in line with who is home. Rows
-- are changed in place where possible, so only real changes reach the history
-- and the reminders.
create function private.reassign_open_chores(p_household_id uuid, p_member_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_house public.households%rowtype;
  v_today date;
  -- Nobody is handed a chore in its last hours; it stays with whoever had it.
  v_cutoff timestamptz := now() + interval '3 hours';
  v_in_queue boolean;
  v_tasks uuid[];
  v_row record;
  v_pick record;
  v_assignee uuid;
  v_covering uuid;
  v_repays uuid;
  v_date date;
  v_due timestamptz;
  v_meant_for date;
begin
  select * into v_house from public.households where id = p_household_id;
  v_today := (now() at time zone v_house.timezone)::date;

  -- Queue chores share their days, so they move together.
  select exists (
    select 1 from public.task_rotation_members rotation
    join public.task_definitions task on task.id = rotation.task_id
    where rotation.member_id = p_member_id and rotation.active and task.active
      and task.recurrence->>'frequency' = 'rolling_queue'
    union all
    select 1 from public.task_occurrences occurrence
    join public.task_definitions task on task.id = occurrence.task_id
    where occurrence.status = 'assigned' and task.active
      and p_member_id in (occurrence.assignee_member_id, occurrence.covering_for_member_id)
      and task.recurrence->>'frequency' = 'rolling_queue'
  ) into v_in_queue;

  select coalesce(array_agg(task.id), '{}'::uuid[]) into v_tasks
  from public.task_definitions task
  where task.household_id = p_household_id and task.deleted_at is null and (
    task.fixed_member_id = p_member_id
    or (v_in_queue and task.recurrence->>'frequency' = 'rolling_queue')
    or exists (
      select 1 from public.task_rotation_members rotation
      where rotation.task_id = task.id and rotation.member_id = p_member_id and rotation.active
    )
    or exists (
      select 1 from public.task_occurrences occurrence
      where occurrence.task_id = task.id and occurrence.status = 'assigned'
        and p_member_id in (occurrence.assignee_member_id, occurrence.covering_for_member_id)
    )
  );

  -- Paused days go, and so do the queue's coming days: it fills up again below,
  -- from the first day someone is home.
  with stopped as (
    delete from public.task_occurrences occurrence
    using public.task_definitions task
    where task.id = occurrence.task_id
      and occurrence.task_id = any(v_tasks)
      and occurrence.status = 'assigned' and occurrence.due_at > v_cutoff
      and task.assignment_mode in ('rotation', 'fixed')
      and task.recurrence->>'frequency' <> 'once'
      and (
        (task.recurrence->>'frequency' = 'rolling_queue' and occurrence.scheduled_date > v_today)
        or (private.pick_chore_assignee(task.id, occurrence.scheduled_date)).assignee_id is null
      )
    returning occurrence.id
  )
  update public.notification_outbox set status = 'cancelled'
  where entity_type = 'task_occurrence' and status = 'pending'
    and entity_id in (select id from stopped);

  -- Days that are no longer paused come back before the turns are worked out.
  perform private.generate_task_occurrences(30);

  -- In date order, because each turn depends on the ones before it.
  for v_row in
    select occurrence.*, task.assignment_mode, task.due_time,
      task.assignment_mode in ('manual', 'one_off') or task.recurrence->>'frequency' = 'once' as one_time
    from public.task_occurrences occurrence
    join public.task_definitions task on task.id = occurrence.task_id
    where occurrence.task_id = any(v_tasks)
      and occurrence.status = 'assigned' and occurrence.due_at > v_cutoff
    order by occurrence.scheduled_date, occurrence.task_id
    for update of occurrence
  loop
    v_date := v_row.scheduled_date;
    v_due := v_row.due_at;
    v_meant_for := null;
    if v_row.one_time then
      -- There is no next turn to pause until, so with nobody home it waits for
      -- the first day someone is. It is worked out from the day it was meant for,
      -- so it moves back when plans change.
      v_meant_for := coalesce(v_row.postponed_from, v_row.scheduled_date);
      v_date := greatest(v_meant_for, (v_cutoff at time zone v_house.timezone)::date);
      if (v_date + v_row.due_time) at time zone v_house.timezone <= v_cutoff then v_date := v_date + 1; end if;
      v_date := private.next_chore_date(v_row.task_id, v_date);
      -- One a day, when the same chore was assigned more than once.
      while exists (
        select 1 from public.task_occurrences
        where task_id = v_row.task_id and scheduled_date = v_date and id <> v_row.id
      ) loop
        v_date := private.next_chore_date(v_row.task_id, v_date + 1);
      end loop;
      if v_date is null then continue; end if;
      if v_date <> v_row.scheduled_date then
        v_due := (v_date + v_row.due_time) at time zone v_house.timezone;
        update public.notification_outbox set scheduled_at = scheduled_at + (v_due - v_row.due_at)
        where entity_type = 'task_occurrence' and entity_id = v_row.id
          and kind = 'task_reminder' and status = 'pending';
      end if;
    end if;

    if v_row.assignment_mode in ('rotation', 'fixed') then
      select * into v_pick from private.pick_chore_assignee(v_row.task_id, v_date);
      v_assignee := v_pick.assignee_id;
      v_covering := v_pick.covering_for_id;
      v_repays := v_pick.repays_id;
    else
      v_covering := coalesce(v_row.covering_for_member_id, v_row.assignee_member_id);
      v_repays := null;
      if not exists (select 1 from public.household_members where id = v_covering and active) then
        -- Its roommate has left, so it is someone else's from now on.
        v_covering := null;
        if exists (select 1 from public.household_members where id = v_row.assignee_member_id and active)
          and not private.is_away(v_row.assignee_member_id, v_date)
        then v_assignee := v_row.assignee_member_id;
        else v_assignee := private.pick_successor(p_household_id, v_date);
        end if;
      elsif private.is_away(v_covering, v_date) then
        v_assignee := private.pick_cover(p_household_id, v_row.task_id, v_date);
      else
        v_assignee := v_covering;
        v_covering := null;
      end if;
    end if;

    -- Whoever already covers a one-person chore keeps it while they are home.
    if v_row.assignment_mode <> 'rotation' and v_covering = v_row.covering_for_member_id
      and not private.is_away(v_row.assignee_member_id, v_date)
      and exists (select 1 from public.household_members where id = v_row.assignee_member_id and active)
    then v_assignee := v_row.assignee_member_id; end if;

    if v_assignee is null or (v_assignee, v_covering, v_repays, v_date) is not distinct from
      (v_row.assignee_member_id, v_row.covering_for_member_id, v_row.repays_occurrence_id, v_row.scheduled_date)
    then continue; end if;

    update public.task_occurrences
    set assignee_member_id = v_assignee, covering_for_member_id = v_covering,
      repays_occurrence_id = v_repays, scheduled_date = v_date, due_at = v_due,
      postponed_from = nullif(v_meant_for, v_date)
    where id = v_row.id;
    if v_date <> v_row.scheduled_date and v_row.assignment_mode <> 'manual' then
      update public.task_definitions set starts_on = v_date where id = v_row.task_id;
    end if;

    if v_assignee <> v_row.assignee_member_id then
      update public.notification_outbox set member_id = v_assignee
      where entity_type = 'task_occurrence' and entity_id = v_row.id and status = 'pending';
    end if;
  end loop;

  -- The queue keeps two open items and adds one per call.
  if v_in_queue then
    perform private.ensure_rolling_queue_occurrences_impl(p_household_id, 30);
    perform private.ensure_rolling_queue_occurrences_impl(p_household_id, 30);
  end if;
end
$$;
revoke all on function private.reassign_open_chores(uuid, uuid) from public, anon, authenticated;

-- Hands chores over, or back, after someone's dates change and tells the others:
-- one message per roommate, however many chores they picked up or no longer cover.
create function private.cover_chores(p_household_id uuid, p_member_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_before public.task_occurrences[];
begin
  perform private.lock_chores(p_household_id);
  v_before := array(
    select occurrence from public.task_occurrences occurrence
    where occurrence.household_id = p_household_id and occurrence.status = 'assigned'
      and occurrence.covering_for_member_id is not null
  );
  perform private.reassign_open_chores(p_household_id, p_member_id);

  insert into public.notification_outbox(
    household_id, member_id, kind, entity_type, entity_id, scheduled_at,
    title, body, deep_link, urgency
  )
  with changed as (
    select true as gained, covered.*
    from public.task_occurrences covered
    where covered.household_id = p_household_id and covered.status = 'assigned'
      and covered.covering_for_member_id is not null
      and not exists (
        select 1 from unnest(v_before) earlier
        where (earlier.task_id, earlier.scheduled_date, earlier.assignee_member_id, earlier.covering_for_member_id)
          = (covered.task_id, covered.scheduled_date, covered.assignee_member_id, covered.covering_for_member_id)
      )
    union all
    select false, earlier.*
    from unnest(v_before) earlier
    where not exists (
      select 1 from public.task_occurrences covered
      where covered.status = 'assigned'
        and (covered.task_id, covered.scheduled_date, covered.assignee_member_id)
          = (earlier.task_id, earlier.scheduled_date, earlier.assignee_member_id)
    )
  ), news as (
    select changed.assignee_member_id, changed.gained, count(*) as chores,
      (array_agg(task.title order by changed.due_at, changed.id))[1]
        || ' on ' || to_char(min(changed.scheduled_date), 'Dy, Mon FMDD') as first_chore
    from changed join public.task_definitions task on task.id = changed.task_id
    where changed.assignee_member_id <> p_member_id
    group by changed.assignee_member_id, changed.gained
  )
  -- Someone with both only needs to hear what is new for them.
  select distinct on (news.assignee_member_id)
    p_household_id, news.assignee_member_id, 'chore_cover', 'household_member', p_member_id, now(),
    private.member_display_name(p_member_id) || case
      when news.gained and absent.back_on is not null then ' is away until ' || to_char(absent.back_on, 'Dy, Mon FMDD')
      else '’s plans changed' end,
    case when news.gained then 'You’re covering ' else 'You no longer need to cover ' end
      || case when news.chores = 1 then '' else news.chores || ' chores, starting with ' end
      || news.first_chore,
    '/chores', 'normal'
  from news
  join public.household_members absent on absent.id = p_member_id
  order by news.assignee_member_id, news.gained desc
  on conflict do nothing;
end
$$;
revoke all on function private.cover_chores(uuid, uuid) from public, anon, authenticated;

create function private.go_away_impl(p_household_id uuid, p_away_from date, p_back_on date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id(p_household_id);
  v_today date;
  v_from date;
begin
  if v_member is null then raise exception 'Not a household member'; end if;
  if p_back_on is null then raise exception 'Choose the day you are back.'; end if;
  select (now() at time zone timezone)::date into v_today from public.households where id = p_household_id;
  v_from := greatest(coalesce(p_away_from, v_today), v_today);
  if p_back_on <= v_from then raise exception 'The day you are back has to be after the day you leave.'; end if;
  -- Changing the dates while away keeps the day you left.
  select coalesce(min(away_from), v_from) into v_from from public.household_members
  where id = v_member and away_from = p_away_from and back_on > v_today;
  if p_back_on > v_today + 365 then raise exception 'Choose a day within the next year.'; end if;

  update public.household_members set away_from = v_from, back_on = p_back_on where id = v_member;
  insert into public.audit_events(household_id, actor_member_id, action, entity_type, entity_id, after_data, summary)
  values (
    p_household_id, v_member, 'member.away', 'household_members', v_member,
    jsonb_build_object('away_from', v_from, 'back_on', p_back_on),
    'Away from ' || to_char(v_from, 'Mon FMDD') || ', back ' || to_char(p_back_on, 'Mon FMDD')
  );
  perform private.cover_chores(p_household_id, v_member);
end
$$;
revoke all on function private.go_away_impl(uuid, date, date) from public, anon;
grant execute on function private.go_away_impl(uuid, date, date) to authenticated;

create function public.go_away(p_household_id uuid, p_away_from date, p_back_on date)
returns void language sql security invoker set search_path = '' as $$
  select private.go_away_impl(p_household_id, p_away_from, p_back_on);
$$;
revoke all on function public.go_away(uuid, date, date) from public, anon;
grant execute on function public.go_away(uuid, date, date) to authenticated;

-- Home sooner than planned, or not going after all.
create function private.come_back_impl(p_household_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id(p_household_id);
  v_before public.household_members%rowtype;
begin
  if v_member is null then raise exception 'Not a household member'; end if;
  select * into v_before from public.household_members where id = v_member;
  if v_before.back_on is null then return; end if;

  update public.household_members set away_from = null, back_on = null where id = v_member;
  insert into public.audit_events(household_id, actor_member_id, action, entity_type, entity_id, before_data, summary)
  values (
    p_household_id, v_member, 'member.back', 'household_members', v_member,
    jsonb_build_object('away_from', v_before.away_from, 'back_on', v_before.back_on), 'No longer away'
  );
  perform private.cover_chores(p_household_id, v_member);
end
$$;
revoke all on function private.come_back_impl(uuid) from public, anon;
grant execute on function private.come_back_impl(uuid) to authenticated;

create function public.come_back(p_household_id uuid)
returns void language sql security invoker set search_path = '' as $$
  select private.come_back_impl(p_household_id);
$$;
revoke all on function public.come_back(uuid) from public, anon;
grant execute on function public.come_back(uuid) to authenticated;

-- Chores assigned by hand ------------------------------------------------------

create or replace function private.create_one_off_occurrence()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.task_definitions%rowtype;
  v_timezone text;
  v_occurrence uuid;
  v_due timestamptz;
begin
  if new.position <> 0 then return new; end if;
  select * into v_task from public.task_definitions where id = new.task_id;
  if v_task.assignment_mode <> 'one_off' then return new; end if;
  select timezone into v_timezone from public.households where id = v_task.household_id;
  v_due := (v_task.starts_on + v_task.due_time) at time zone v_timezone;
  insert into public.task_occurrences(
    household_id, task_id, scheduled_date, assignee_member_id, due_at
  ) values (
    v_task.household_id, v_task.id, v_task.starts_on, new.member_id, v_due
  )
  on conflict (task_id, scheduled_date) do nothing
  returning id into v_occurrence;
  if v_occurrence is not null then
    insert into public.notification_outbox(
      household_id, member_id, kind, entity_type, entity_id, scheduled_at,
      title, body, deep_link, urgency
    ) values
      (
        v_task.household_id, new.member_id, 'task_assignment', 'task_occurrence',
        v_occurrence, now(), v_task.title, 'A one-time chore was assigned to you',
        '/chores', 'normal'
      ),
      (
        v_task.household_id, new.member_id, 'task_reminder', 'task_occurrence',
        v_occurrence, v_due - interval '30 minutes', 'Last call: ' || v_task.title,
        'Due in 30 minutes', '/chores', 'high'
      )
    on conflict do nothing;
    if private.is_away(new.member_id, v_task.starts_on) then
      perform private.cover_chores(v_task.household_id, new.member_id);
    end if;
  end if;
  return new;
end
$$;

create or replace function private.assign_manual_task_impl(
  p_task_id uuid,
  p_member_id uuid,
  p_scheduled_date date
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.task_definitions%rowtype;
  v_timezone text;
  v_occurrence uuid;
  v_due timestamptz;
begin
  select * into v_task from public.task_definitions where id = p_task_id for update;
  if not found
    or v_task.assignment_mode <> 'manual'
    or not private.is_household_member(v_task.household_id)
  then raise exception 'Manual task not found'; end if;
  if not exists (
    select 1 from public.household_members
    where id = p_member_id and household_id = v_task.household_id and active
  ) then raise exception 'Choose an active roommate'; end if;
  if p_scheduled_date < current_date - 1 then raise exception 'Choose a current or future date'; end if;
  if private.is_away(p_member_id, p_scheduled_date) then
    raise exception '% is away that day. Choose someone who is home.', private.member_display_name(p_member_id);
  end if;
  select timezone into v_timezone from public.households where id = v_task.household_id;
  v_due := (p_scheduled_date + v_task.due_time) at time zone v_timezone;
  insert into public.task_occurrences(
    household_id, task_id, scheduled_date, assignee_member_id, due_at
  ) values (
    v_task.household_id, v_task.id, p_scheduled_date, p_member_id, v_due
  )
  returning id into v_occurrence;
  insert into public.notification_outbox(
    household_id, member_id, kind, entity_type, entity_id, scheduled_at,
    title, body, deep_link, urgency
  ) values (
    v_task.household_id, p_member_id, 'task_assignment', 'task_occurrence',
    v_occurrence, now(), v_task.title, 'A chore was assigned to you',
    '/chores', 'normal'
  ) on conflict do nothing;
  return v_occurrence;
end
$$;

-- So everyone sees who is away straight away, even when no chore changed hands.
do $$
begin
  alter publication supabase_realtime add table public.household_members;
exception when duplicate_object or undefined_object then
  null;
end
$$;
