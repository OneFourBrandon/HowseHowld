-- Chores of a removed roommate; run only against a disposable test backend.
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);

-- Ana (the admin), Ben, Cam and Dee share a house. Eli lives in another one.
insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated',
  'left' || n || '@example.com', '{"provider":"email","providers":["email"]}', '{}', now(), now()
from generate_series(1, 5) n;
update public.profiles set display_name = (array['Ana', 'Ben', 'Cam', 'Dee', 'Eli'])[right(id::text, 1)::integer]
where id::text like 'a0000000-0000-4000-8000-%';
insert into public.households (id, name, created_by, timezone) values
  ('a1000000-0000-4000-8000-000000000000', 'Away house', 'a0000000-0000-4000-8000-000000000001', 'America/Toronto'),
  ('a2000000-0000-4000-8000-000000000000', 'Other house', 'a0000000-0000-4000-8000-000000000005', 'America/Toronto');
insert into public.household_members (id, household_id, profile_id, role, joined_at)
select ('a1100000-0000-4000-8000-00000000000' || n)::uuid,
  case when n = 5 then 'a2000000-0000-4000-8000-000000000000'::uuid else 'a1000000-0000-4000-8000-000000000000'::uuid end,
  ('a0000000-0000-4000-8000-00000000000' || n)::uuid,
  (case when n in (1, 5) then 'owner' else 'member' end)::public.household_role, now() - make_interval(days => 100 - n)
from generate_series(1, 5) n;

create function pg_temp.house() returns uuid language sql as $$ select 'a1000000-0000-4000-8000-000000000000'::uuid $$;
create function pg_temp.m(n integer) returns uuid language sql as $$ select ('a1100000-0000-4000-8000-00000000000' || n)::uuid $$;
-- Days from today in the house's time zone.
create function pg_temp.d(n integer) returns date language sql as $$ select (now() at time zone 'America/Toronto')::date + n $$;
create function pg_temp.as_user(n integer) returns void language sql as $$
  select set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-00000000000' || n, true)
$$;
create function pg_temp.away(n integer, first integer, back integer) returns void language plpgsql as $$
begin
  perform pg_temp.as_user(n);
  perform public.go_away(pg_temp.house(), pg_temp.d(first), pg_temp.d(back));
end $$;
create function pg_temp.back(n integer) returns void language plpgsql as $$
begin
  perform pg_temp.as_user(n);
  perform public.come_back(pg_temp.house());
end $$;
create function pg_temp.rotation(variadic members integer[]) returns jsonb language sql as $$
  select jsonb_agg(pg_temp.m(n) order by place) from unnest(members) with ordinality member(n, place)
$$;
create function pg_temp.chore(title text, input jsonb) returns uuid language sql as $$
  select public.create_task(jsonb_build_object('householdId', pg_temp.house(), 'title', title, 'dueTime', '23:59',
    'recurrence', '{"frequency":"daily","interval":1}'::jsonb) || input)
$$;
-- "4:B(A)" is Ben covering for Ana in four days; "10:A+" is Ana making up a turn.
create function pg_temp.plan_of(chore text, first integer, last integer) returns text language sql security definer as $$
  select string_agg((o.scheduled_date - pg_temp.d(0)) || ':' || left(private.member_display_name(o.assignee_member_id), 1)
    || case when o.covering_for_member_id is not null then '(' || left(private.member_display_name(o.covering_for_member_id), 1) || ')'
      when o.repays_occurrence_id is not null then '+' else '' end, ' ' order by o.scheduled_date)
  from public.task_occurrences o join public.task_definitions t on t.id = o.task_id
  where t.title = chore and t.household_id = pg_temp.house()
    and o.scheduled_date between pg_temp.d(first) and pg_temp.d(last)
$$;
-- The open items in the rolling queue, whichever chore each one is.
create function pg_temp.queue() returns text language sql security definer as $$
  select string_agg((o.scheduled_date - pg_temp.d(0)) || ':' || left(private.member_display_name(o.assignee_member_id), 1)
    || case when o.covering_for_member_id is not null then '(' || left(private.member_display_name(o.covering_for_member_id), 1) || ')' else '' end, ' ' order by o.scheduled_date)
  from public.task_occurrences o join public.task_definitions t on t.id = o.task_id
  where t.title like 'Queue %' and o.status = 'assigned'
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- The tests share one instant, so chores are aged to count as created earlier.
create function pg_temp.age_chores() returns void language sql security definer as $$
  update public.task_definitions task set created_at = now() - interval '9 days' + make_interval(mins => place::integer), updated_at = now() - interval '9 days'
  from (select id, row_number() over (order by title) as place from public.task_definitions where household_id = pg_temp.house()) aged
  where aged.id = task.id
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- The next turn stays put ---------------------------------------------------------
set local role authenticated;
select pg_temp.as_user(1);
select pg_temp.chore('Dishes', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(1, 2, 3, 4), 'startsOn', pg_temp.d(1)));
select pg_temp.chore('Floors', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(3, 1, 2, 4), 'startsOn', pg_temp.d(1)));
select pg_temp.chore('Cam only', jsonb_build_object('assignmentMode', 'fixed', 'fixedMemberId', pg_temp.m(3), 'rotationMemberIds', pg_temp.rotation(3), 'startsOn', pg_temp.d(1)));
select pg_temp.chore('Cam rotation', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(3), 'startsOn', pg_temp.d(1)));
select pg_temp.chore('Ben only', jsonb_build_object('assignmentMode', 'fixed', 'fixedMemberId', pg_temp.m(2), 'rotationMemberIds', pg_temp.rotation(2), 'startsOn', pg_temp.d(1)));
select set_config('test.windows', pg_temp.chore('Windows', '{"assignmentMode":"manual"}')::text, true);
select public.assign_manual_task(current_setting('test.windows')::uuid, pg_temp.m(3), pg_temp.d(4));
select pg_temp.chore('Fix the tap', jsonb_build_object('assignmentMode', 'one_off', 'fixedMemberId', pg_temp.m(3),
  'rotationMemberIds', pg_temp.rotation(3), 'startsOn', pg_temp.d(3), 'recurrence', '{"frequency":"once","interval":1}'::jsonb));
select set_config('test.ben', pg_temp.plan_of('Ben only', 0, 30), true);

-- A chore with some history: five turns had, so Ben is next.
reset role;
insert into public.task_definitions (id, household_id, title, assignment_mode, recurrence, starts_on, due_time, created_by, created_at)
values ('a1300000-0000-4000-8000-000000000001', pg_temp.house(), 'Sweep', 'rotation', '{"frequency":"daily","interval":1}', pg_temp.d(-5), '23:59', pg_temp.m(1), now() - interval '9 days');
insert into public.task_rotation_members (task_id, household_id, member_id, position)
select 'a1300000-0000-4000-8000-000000000001', pg_temp.house(), pg_temp.m(n), n - 1 from generate_series(1, 4) n;
insert into public.task_occurrences (household_id, task_id, scheduled_date, assignee_member_id, due_at, status, completed_at)
select pg_temp.house(), 'a1300000-0000-4000-8000-000000000001', pg_temp.d(n - 6), pg_temp.m((n - 1) % 4 + 1), now() - make_interval(days => 6 - n), 'completed', now() - make_interval(days => 6 - n) from generate_series(1, 5) n;
update public.task_definitions set starts_on = pg_temp.d(1) where title = 'Sweep';
select private.generate_task_occurrences(30);
select pg_temp.age_chores();
select is(pg_temp.plan_of('Sweep', 1, 6), '1:B 2:C 3:D 4:A 5:B 6:C', 'before anyone leaves, Ben is next to sweep');

-- Chores Cam can no longer do in time: one late, one due in two hours, one one-time.
insert into public.task_definitions (id, household_id, title, assignment_mode, fixed_member_id, recurrence, starts_on, due_time, created_by, created_at, updated_at)
select ('a1300000-0000-4000-8000-00000000000' || n)::uuid, pg_temp.house(), title, mode::public.task_assignment_mode,
  case when mode = 'fixed' then pg_temp.m(3) end, recurrence::jsonb, ((now() + soon) at time zone 'America/Toronto')::date,
  ((now() + soon) at time zone 'America/Toronto')::time, pg_temp.m(1), now() - interval '8 days', now() - interval '8 days'
from (values
  (2, 'Late bins', 'fixed', '{"frequency":"weekly","interval":1}', interval '-1 hour'),
  (3, 'Soon bins', 'fixed', '{"frequency":"weekly","interval":1}', interval '2 hours'),
  (4, 'Late errand', 'manual', '{"frequency":"once","interval":1}', interval '-1 hour'),
  (5, 'Late repair', 'one_off', '{"frequency":"once","interval":1}', interval '-1 hour')
) chore(n, title, mode, recurrence, soon);
insert into public.task_occurrences (household_id, task_id, scheduled_date, assignee_member_id, due_at)
select household_id, id, starts_on, pg_temp.m(3), (starts_on + due_time) at time zone 'America/Toronto'
from public.task_definitions where title in ('Late bins', 'Soon bins', 'Late errand', 'Late repair');

set local role authenticated;
select pg_temp.as_user(1);
select pg_temp.chore('Queue one', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(3, 2),
  'startsOn', pg_temp.d(1), 'recurrence', '{"frequency":"rolling_queue","interval":1}'::jsonb));
select pg_temp.chore('Queue two', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(1, 3),
  'startsOn', pg_temp.d(1), 'recurrence', '{"frequency":"rolling_queue","interval":1}'::jsonb));
select public.ensure_rolling_queue_occurrences(pg_temp.house(), 30), public.ensure_rolling_queue_occurrences(pg_temp.house(), 30);
select matches(pg_temp.queue(), 'C', 'Cam has a turn in the queue');

select pg_temp.as_user(2);
select throws_ok($$select public.remove_household_member(pg_temp.m(3))$$, 'P0001', 'Only the household owner can remove roommates', 'only the admin removes roommates');
select pg_temp.as_user(1);
select lives_ok($$select public.remove_household_member(pg_temp.m(3))$$, 'the admin removes Cam');

select is(pg_temp.plan_of('Dishes', 1, 9), '1:A 2:B 3:D 4:A 5:B 6:D 7:A 8:B 9:D', 'the rotation closes the gap');
select is(pg_temp.plan_of('Floors', 1, 6), '1:A 2:B 3:D 4:A 5:B 6:D', 'when it was their turn, the one after them is next');
select is(pg_temp.plan_of('Sweep', 1, 6), '1:B 2:D 3:A 4:B 5:D 6:A', 'the next turn stays with whoever was next');
select is(pg_temp.plan_of('Ben only', 0, 30), current_setting('test.ben'), 'chores they had no part in stay as they were');
select is(pg_temp.plan_of('Cam only', 1, 6), '1:A 2:B 3:D 4:A 5:B 6:D', 'a chore only they did is shared by everyone left');
select is(pg_temp.plan_of('Cam rotation', 1, 6), '1:D 2:A 3:B 4:D 5:A 6:B', 'so is a rotation of one, starting with someone else');
select matches(pg_temp.plan_of('Windows', 0, 30), '^4:[ABD]$', 'a chore assigned by hand goes to someone else');
select matches(pg_temp.plan_of('Fix the tap', 0, 30), '^3:[ABD]$', 'and so does a one-time chore');
select matches(pg_temp.queue(), '^1:[AB] 2:[AB]$', 'the queue goes on without them');

reset role;
select is((select count(*)::integer from public.task_occurrences where household_id = pg_temp.house() and status = 'assigned' and assignee_member_id = pg_temp.m(3)), 0, 'nothing is left assigned to them');
select is((select count(*)::integer from public.notification_outbox where member_id = pg_temp.m(3) and entity_type = 'task_occurrence' and status = 'pending' and kind = 'task_reminder'), 0, 'they get no more chore reminders');
select is((select count(*)::integer from public.notification_outbox n join public.task_occurrences o on o.id = n.entity_id
  where o.household_id = pg_temp.house() and n.status = 'pending' and n.member_id <> o.assignee_member_id), 0, 'reminders follow the chore');
select is((select string_agg(left(private.member_display_name(member_id), 1), '' order by member_id) from public.notification_outbox where kind = 'chore_turns'), 'BD', 'each roommate whose turns changed hears once, and the admin who did it does not');
select matches((select title || ' / ' || body from public.notification_outbox where kind = 'chore_turns' and member_id = pg_temp.m(2)), '^Cam left the house / Your chore turns changed\. Next is .+ on ', 'and hears what is next');

-- Turns nobody could take over in time ----------------------------------------------
select is(pg_temp.plan_of('Late bins', -2, 2), null, 'a late turn is dropped');
select is(pg_temp.plan_of('Soon bins', -2, 2), null, 'so is one due within three hours');
select ok((select assignee_member_id <> pg_temp.m(3) and due_at > now() + interval '3 hours' and due_at < now() + interval '2 days'
  from public.task_occurrences o join public.task_definitions t on t.id = o.task_id where t.title = 'Late errand'), 'a late one-time chore moves on instead of disappearing');
select ok((select o.scheduled_date = t.starts_on and t.starts_on >= pg_temp.d(0) and o.assignee_member_id <> pg_temp.m(3)
  from public.task_occurrences o join public.task_definitions t on t.id = o.task_id where t.title = 'Late repair'), 'and its own date moves along, so editing it later keeps it');
select private.process_due_work(), private.generate_task_occurrences(60);
select is(pg_temp.plan_of('Soon bins', -2, 2), null, 'the scheduled job does not bring the dropped turn back');
select is((select count(*)::integer from public.infractions where member_id = pg_temp.m(3)), 0, 'nobody is charged for a chore they were removed from');
select is((select count(*)::integer from public.task_occurrences where status = 'assigned' and assignee_member_id = pg_temp.m(3)), 0, 'and later turns skip them too');

-- Their chores can be edited again.
set local role authenticated;
select lives_ok($$select public.update_task((select id from public.task_definitions where title = 'Dishes' and household_id = pg_temp.house()),
  jsonb_build_object('dueTime', '21:00', 'rotationMemberIds', (select jsonb_agg(member_id order by position) from public.task_rotation_members
    where task_id = (select id from public.task_definitions where title = 'Dishes' and household_id = pg_temp.house()))))$$, 'the admin can edit a chore they were part of');

-- Fay's only turns are in the queue, and Dee is next in it.
reset role;
insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('a0000000-0000-4000-8000-000000000006', 'authenticated', 'authenticated', 'left6@example.com', '{"provider":"email","providers":["email"]}', '{}', now(), now());
insert into public.household_members (id, household_id, profile_id, role) values (pg_temp.m(6), pg_temp.house(), 'a0000000-0000-4000-8000-000000000006', 'member');
delete from public.notification_outbox where kind = 'chore_turns';
update public.task_definitions set active = false where title in ('Queue one', 'Queue two');
delete from public.task_occurrences where status = 'assigned' and task_id in (select id from public.task_definitions where title in ('Queue one', 'Queue two'));
insert into public.task_definitions (id, household_id, title, assignment_mode, recurrence, starts_on, due_time, created_by)
values ('a1300000-0000-4000-8000-000000000009', pg_temp.house(), 'Queue three', 'rotation', '{"frequency":"rolling_queue","interval":1}', pg_temp.d(1), '23:59', pg_temp.m(1));
insert into public.task_rotation_members (task_id, household_id, member_id, position)
select 'a1300000-0000-4000-8000-000000000009', pg_temp.house(), pg_temp.m(n), (6 - n) / 2 from unnest(array[6, 4]) n;
select private.ensure_rolling_queue_occurrences_impl(pg_temp.house(), 30);
set local role authenticated;
select pg_temp.as_user(1);
select public.remove_household_member(pg_temp.m(6));
select is(pg_temp.queue(), '1:D', 'the next in the queue takes their turn');
reset role;
select is((select string_agg(left(private.member_display_name(member_id), 1), '') from public.notification_outbox where kind = 'chore_turns'), 'D', 'and is the one who is told');
set local role authenticated;

-- Someone removed while away ----------------------------------------------------------
select pg_temp.chore('Plants', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(4, 1, 2), 'startsOn', pg_temp.d(1)));
select pg_temp.away(4, 1, 6);
select is(pg_temp.plan_of('Plants', 1, 7), '1:A(D) 2:A 3:B 4:B(D) 5:A 6:D+ 7:D', 'Dee is away and owes turns');
select pg_temp.as_user(1);
select public.remove_household_member(pg_temp.m(4));
select is(pg_temp.plan_of('Plants', 1, 7), '1:A 2:B 3:A 4:B 5:A 6:B 7:A', 'what they owed or were owed goes with them');
reset role;
select ok((select away_from is null and back_on is null from public.household_members where id = pg_temp.m(4)), 'and they are no longer away');
select is((select count(*)::integer from public.task_occurrences where household_id = pg_temp.house() and status = 'assigned' and covering_for_member_id is not null), 0, 'nobody covers for someone who left');

select * from finish();
rollback;
