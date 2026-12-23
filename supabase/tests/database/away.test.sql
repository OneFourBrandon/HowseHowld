-- Away mode coverage; run only against a disposable test backend.
begin;
create extension if not exists pgtap with schema extensions;
select plan(83);

-- Ana (the admin), Ben, Cam and Dee share a house. Eli lives in another one.
insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated',
  'away' || n || '@example.com', '{"provider":"email","providers":["email"]}', '{}', now(), now()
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

-- Saying you are away -----------------------------------------------------------
set local role authenticated;
select pg_temp.as_user(1);
select throws_ok($$select public.go_away(pg_temp.house(), pg_temp.d(0), null)$$, 'P0001', 'Choose the day you are back.', 'going away needs a return date');
select throws_ok($$select public.go_away(pg_temp.house(), pg_temp.d(3), pg_temp.d(3))$$, 'P0001', 'The day you are back has to be after the day you leave.', 'the return date is after the day you leave');
select throws_ok($$select public.go_away(pg_temp.house(), pg_temp.d(-9), pg_temp.d(-2))$$, 'P0001', 'The day you are back has to be after the day you leave.', 'the return date cannot be in the past');
select throws_ok($$select public.go_away(pg_temp.house(), null, pg_temp.d(400))$$, 'P0001', 'Choose a day within the next year.', 'the return date is at most a year out');
select pg_temp.as_user(5);
select throws_ok($$select public.go_away(pg_temp.house(), null, pg_temp.d(4))$$, 'P0001', 'Not a household member', 'an outsider cannot go away from this house');
select throws_ok($$select public.come_back(pg_temp.house())$$, 'P0001', 'Not a household member', 'an outsider cannot come back to this house');
select pg_temp.as_user(1);
-- Refused outright, or no row is theirs to change, depending on the project's default grants.
do $$ begin
  update public.household_members set away_from = pg_temp.d(0), back_on = pg_temp.d(9) where id = pg_temp.m(2);
exception when insufficient_privilege then null; end $$;
select is((select back_on from public.household_members where id = pg_temp.m(2)), null, 'nobody can mark a roommate away directly');
select throws_ok($$select private.reassign_open_chores(pg_temp.house(), pg_temp.m(2))$$, '42501', null, 'members cannot call the reassignment themselves');
reset role;
select throws_ok($$update public.household_members set away_from = pg_temp.d(0) where id = pg_temp.m(2)$$, '23514', null, 'an absence without a return date cannot be stored');
select ok(not has_function_privilege('anon', 'public.go_away(uuid, date, date)', 'execute'), 'signed-out visitors cannot go away');

-- A rotation swaps turns ----------------------------------------------------------
set local role authenticated;
select pg_temp.as_user(1);
select pg_temp.chore('Dishes', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(1, 2, 3, 4), 'startsOn', pg_temp.d(0)));
select pg_temp.chore('Garbage', jsonb_build_object('assignmentMode', 'fixed', 'fixedMemberId', pg_temp.m(1), 'startsOn', pg_temp.d(0), 'recurrence', '{"frequency":"daily","interval":3}'::jsonb));
select is(pg_temp.plan_of('Dishes', 1, 14), '1:B 2:C 3:D 4:A 5:B 6:C 7:D 8:A 9:B 10:C 11:D 12:A 13:B 14:C', 'the rotation starts in order');
select set_config('test.dishes', pg_temp.plan_of('Dishes', 0, 30), true);
select set_config('test.garbage', pg_temp.plan_of('Garbage', 0, 30), true);

select pg_temp.away(1, 1, 5);
select is(pg_temp.plan_of('Dishes', 1, 14), '1:B 2:C 3:D 4:B(A) 5:A+ 6:C 7:D 8:A 9:B 10:C 11:D 12:A 13:B 14:C', 'the next roommate covers, and the one who was away takes their turn');
select pg_temp.away(1, 1, 10);
select is(pg_temp.plan_of('Dishes', 1, 14), '1:B 2:C 3:D 4:B(A) 5:B 6:C 7:D 8:C(A) 9:B 10:A+ 11:D 12:A 13:A+ 14:C', 'a longer absence spreads the cover and makes up every turn');
select is(pg_temp.plan_of('Garbage', 1, 14), '3:B(A) 6:C(A) 9:D(A) 12:A', 'a one-person chore goes around the roommates who are home');
reset role;
select is((select count(*)::integer from public.notification_outbox n join public.task_occurrences o on o.id = n.entity_id
  where o.household_id = pg_temp.house() and n.status = 'pending' and n.member_id <> o.assignee_member_id), 0, 'reminders follow the chore');
select is((select count(*)::integer from public.notification_outbox where kind = 'chore_cover' and member_id = pg_temp.m(1)), 0, 'the roommate who is away is not told to cover');
select ok((select bool_and(title like 'Ana is away until %') and count(*) > 0 from public.notification_outbox where kind = 'chore_cover'), 'covering roommates hear who is away and until when');
select is((select count(distinct (entity_id, member_id)) from public.notification_outbox where kind = 'chore_cover'),
  (select count(*) from public.notification_outbox where kind = 'chore_cover'), 'each covering roommate gets one message, not one per chore');
select ok(exists (select 1 from public.audit_events where household_id = pg_temp.house() and action = 'member.away' and actor_member_id = pg_temp.m(1)), 'the history says who went away');
select is((select count(*)::integer from public.task_occurrences where household_id = pg_temp.house() and covering_for_member_id is not null
  and assignee_member_id = pg_temp.m(1)), 0, 'nobody covers while away');

set local role authenticated;
-- Someone covering can go away too.
select pg_temp.away(2, 5, 9);
select is(pg_temp.plan_of('Dishes', 1, 14), '1:B 2:C 3:D 4:B(A) 5:C(B) 6:C 7:D 8:D(A) 9:B 10:B+ 11:A+ 12:A 13:A+ 14:C', 'overlapping absences each make up their own turns');

-- Everyone away -----------------------------------------------------------------
select pg_temp.back(2);
select pg_temp.away(1, 5, 9), pg_temp.away(2, 5, 9), pg_temp.away(3, 5, 9), pg_temp.away(4, 5, 9);
select is(pg_temp.plan_of('Dishes', 1, 12), '1:B 2:C 3:D 4:A 9:B 10:C 11:D 12:A', 'with everyone away the chore pauses and the order picks up where it stopped');
select is(pg_temp.plan_of('Garbage', 1, 12), '3:A 9:A 12:A', 'a one-person chore pauses too');
reset role;
select is((select count(*)::integer from public.notification_outbox n where n.entity_type = 'task_occurrence' and n.status = 'pending'
  and n.household_id = pg_temp.house() and not exists (select 1 from public.task_occurrences o where o.id = n.entity_id)), 0, 'paused days send no reminders');
select private.process_due_work();
select is(pg_temp.plan_of('Dishes', 5, 8), null, 'the scheduled job leaves paused days alone');

-- Back early, or not going after all.
set local role authenticated;
select pg_temp.back(3);
select is(pg_temp.plan_of('Dishes', 1, 12), '1:B 2:C 3:D 4:A 5:C(B) 6:C 7:C(D) 8:C(A) 9:B 10:B+ 11:D 12:A', 'the first one home brings the chore back');
select pg_temp.back(1), pg_temp.back(2), pg_temp.back(4);
select is(pg_temp.plan_of('Dishes', 0, 30), current_setting('test.dishes'), 'once nobody is away the rotation is exactly what it was');
select is(pg_temp.plan_of('Garbage', 0, 30), current_setting('test.garbage'), 'and so is the one-person chore');
select lives_ok($$select pg_temp.back(1)$$, 'coming back twice is harmless');

-- Only the people who do a chore can cover it -------------------------------------
select pg_temp.as_user(1);
select pg_temp.chore('Upstairs bath', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(1, 2), 'startsOn', pg_temp.d(0)));
select pg_temp.away(1, 1, 6), pg_temp.away(2, 3, 6);
select is(pg_temp.plan_of('Upstairs bath', 1, 9), '1:B 2:B(A) 6:A+ 7:A 8:B 9:A', 'a rotation pauses when everyone in it is away, even with others home');
select pg_temp.back(1), pg_temp.back(2);

-- The return date does it on its own ------------------------------------------------
reset role;
update public.household_members set away_from = pg_temp.d(-6), back_on = pg_temp.d(0) where id = pg_temp.m(1);
select ok(private.is_away(pg_temp.m(1), pg_temp.d(-1)), 'away through the day before the return date');
select ok(not private.is_away(pg_temp.m(1), pg_temp.d(0)), 'home again on the return date without doing anything');
update public.household_members set away_from = pg_temp.d(-2), back_on = pg_temp.d(3) where id = pg_temp.m(1);
set local role authenticated;
select pg_temp.away(1, -2, 6);
select is((select away_from || ' ' || back_on from public.household_members where id = pg_temp.m(1)), pg_temp.d(-2) || ' ' || pg_temp.d(6), 'changing the return date keeps the day you left');
select throws_ok($$select pg_temp.away(1, -2, 0)$$, 'P0001', 'The day you are back has to be after the day you leave.', 'and the return date still has to be ahead');
select pg_temp.back(1);
reset role;

-- Turns covered in the past are still owed, until they are made up once.
insert into public.task_definitions (id, household_id, title, assignment_mode, recurrence, starts_on, due_time, created_by, created_at)
values ('a1300000-0000-4000-8000-000000000001', pg_temp.house(), 'Sweep', 'rotation', '{"frequency":"daily","interval":1}', pg_temp.d(-1), '23:59', pg_temp.m(1), now() - interval '3 days');
insert into public.task_rotation_members (task_id, household_id, member_id, position)
select 'a1300000-0000-4000-8000-000000000001', pg_temp.house(), pg_temp.m(n), n - 1 from generate_series(1, 3) n;
insert into public.task_occurrences (household_id, task_id, scheduled_date, assignee_member_id, due_at, status, completed_at, covering_for_member_id)
values (pg_temp.house(), 'a1300000-0000-4000-8000-000000000001', pg_temp.d(-1), pg_temp.m(2), now() - interval '1 day', 'completed', now() - interval '1 day', pg_temp.m(1));
select private.generate_task_occurrences(30);
select is(pg_temp.plan_of('Sweep', 0, 7), '0:A+ 1:C 2:A 3:B 4:C 5:A 6:B 7:C', 'a covered turn from before is made up once');

-- A chore paused earlier today does not come back already late.
insert into public.task_definitions (id, household_id, title, assignment_mode, fixed_member_id, recurrence, starts_on, due_time, created_by, created_at)
values ('a1300000-0000-4000-8000-000000000002', pg_temp.house(), 'Early bins', 'fixed', pg_temp.m(1), '{"frequency":"daily","interval":1}', pg_temp.d(-3), '00:00', pg_temp.m(1), now() - interval '4 days');
select private.generate_task_occurrences(30);
select is(pg_temp.plan_of('Early bins', 0, 2), '1:A 2:A', 'a paused day whose time has passed stays skipped');

-- Chores assigned by hand -------------------------------------------------------
set local role authenticated;
select pg_temp.as_user(1);
select set_config('test.windows', pg_temp.chore('Windows', '{"assignmentMode":"manual"}')::text, true);
select public.assign_manual_task(current_setting('test.windows')::uuid, pg_temp.m(1), pg_temp.d(4));
select pg_temp.chore('Fix the tap', jsonb_build_object('assignmentMode', 'one_off', 'fixedMemberId', pg_temp.m(1),
  'rotationMemberIds', pg_temp.rotation(1), 'startsOn', pg_temp.d(3), 'recurrence', '{"frequency":"once","interval":1}'::jsonb));
select pg_temp.away(1, 2, 8);
select matches(pg_temp.plan_of('Windows', 0, 30), '^4:[BCD]\(A\)$', 'a chore assigned by hand is handed over');
select matches(pg_temp.plan_of('Fix the tap', 0, 30), '^3:[BCD]\(A\)$', 'a one-time chore is handed over');
select throws_ok($$select public.assign_manual_task(current_setting('test.windows')::uuid, pg_temp.m(1), pg_temp.d(5))$$, 'P0001', 'Ana is away that day. Choose someone who is home.', 'nobody can be assigned a chore by hand while away');
select lives_ok($$select public.assign_manual_task(current_setting('test.windows')::uuid, pg_temp.m(1), pg_temp.d(8))$$, 'the return date itself is fine');
select pg_temp.chore('Hang shelf', jsonb_build_object('assignmentMode', 'one_off', 'fixedMemberId', pg_temp.m(1),
  'rotationMemberIds', pg_temp.rotation(1), 'startsOn', pg_temp.d(5), 'recurrence', '{"frequency":"once","interval":1}'::jsonb));
select matches(pg_temp.plan_of('Hang shelf', 0, 30), '^5:[BCD]\(A\)$', 'a one-time chore made for someone away goes straight to someone home');
select pg_temp.back(1);
select is(pg_temp.plan_of('Fix the tap', 0, 30), '3:A', 'it returns to its owner when they are home after all');

-- One-time chores wait for someone instead of being skipped.
select pg_temp.as_user(1);
select pg_temp.chore('Defrost', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(1, 2, 3, 4),
  'startsOn', pg_temp.d(4), 'recurrence', '{"frequency":"once","interval":1}'::jsonb));
select pg_temp.away(1, 2, 9), pg_temp.away(2, 2, 7), pg_temp.away(3, 2, 9), pg_temp.away(4, 2, 9);
select is(pg_temp.plan_of('Fix the tap', 0, 30), '7:B(A)', 'with everyone away a one-time chore moves to the first day someone is home');
select is((select (due_at at time zone 'America/Toronto')::timestamp from public.task_occurrences o join public.task_definitions t on t.id = o.task_id where t.title = 'Fix the tap'),
  pg_temp.d(7) + time '23:59', 'and so does its due time');
select is(pg_temp.plan_of('Defrost', 0, 30), '7:B(A)', 'a one-time rotating chore moves too');
select is((select string_agg(starts_on - pg_temp.d(0) || '', ' ' order by title) from public.task_definitions where title in ('Defrost', 'Fix the tap')), '7 7', 'their own dates move along, so the edit form shows the new day');
select is(pg_temp.plan_of('Windows', 0, 30), '7:B(A) 8:B(A)', 'chores assigned by hand wait as well');
select pg_temp.back(1), pg_temp.back(2), pg_temp.back(3), pg_temp.back(4);
select is((select count(*)::integer from public.task_occurrences o join public.task_definitions t on t.id = o.task_id where t.title = 'Defrost'), 1, 'a postponed chore is never doubled');
select is(pg_temp.plan_of('Fix the tap', 0, 30) || ' / ' || pg_temp.plan_of('Defrost', 0, 30) || ' / ' || pg_temp.plan_of('Windows', 0, 30), '3:A / 4:A / 4:A 8:A',
  'when plans change, postponed chores go back to the day they were meant for');
select is((select string_agg(starts_on - pg_temp.d(0) || '', ' ' order by title) from public.task_definitions where title in ('Defrost', 'Fix the tap')), '4 3', 'and so do their own dates');
select is((select (due_at at time zone 'America/Toronto')::timestamp from public.task_occurrences o join public.task_definitions t on t.id = o.task_id where t.title = 'Fix the tap'),
  pg_temp.d(3) + time '23:59', 'at the time they were meant for');

-- Two of the same chore never land on one day, and neither is lost.
select pg_temp.away(1, 2, 8), pg_temp.away(2, 2, 8), pg_temp.away(3, 2, 8), pg_temp.away(4, 2, 8);
select is(pg_temp.plan_of('Windows', 0, 30), '8:A 9:A', 'the same chore waiting twice takes two days');
select pg_temp.back(1), pg_temp.back(2), pg_temp.back(3), pg_temp.back(4);
select is(pg_temp.plan_of('Windows', 0, 30), '4:A 8:A', 'and both return to their own day');

-- An absence longer than the thirty days that are planned ahead.
select pg_temp.away(1, 1, 45), pg_temp.away(2, 1, 40), pg_temp.away(3, 1, 45), pg_temp.away(4, 1, 45);
select pg_temp.as_user(1);
select pg_temp.chore('Boiler', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(1, 2),
  'startsOn', pg_temp.d(3), 'recurrence', '{"frequency":"once","interval":1}'::jsonb));
select is(pg_temp.plan_of('Boiler', 0, 60) || ' / ' || pg_temp.plan_of('Defrost', 0, 60), '40:B(A) / 40:B(A)', 'a one-time chore is kept however long everyone is gone');
select pg_temp.away(2, 1, 6);
select is(pg_temp.plan_of('Boiler', 0, 60) || ' / ' || pg_temp.plan_of('Defrost', 0, 60), '6:B(A) / 6:B(A)', 'and comes forward when someone is home sooner');
select pg_temp.back(1), pg_temp.back(2), pg_temp.back(3), pg_temp.back(4);
select is(pg_temp.plan_of('Boiler', 0, 60), '3:A', 'back to its own day once everyone is home');

-- The edit form sends the chore's own date back, whatever was changed.
select pg_temp.chore('Gutters', jsonb_build_object('assignmentMode', 'one_off', 'fixedMemberId', pg_temp.m(1),
  'rotationMemberIds', pg_temp.rotation(1), 'startsOn', pg_temp.d(3), 'recurrence', '{"frequency":"once","interval":1}'::jsonb));
create function pg_temp.save_form(chore text, member integer) returns void language sql as $$
  select public.update_task(id, jsonb_build_object('title', title, 'startsOn', starts_on, 'dueTime', due_time, 'recurrence', recurrence,
    'assignmentMode', assignment_mode, 'fixedMemberId', fixed_member_id, 'rotationMemberIds', pg_temp.rotation(member)))
  from public.task_definitions where title = chore and household_id = pg_temp.house()
$$;
select pg_temp.away(1, 2, 8), pg_temp.away(2, 2, 6), pg_temp.away(3, 2, 8), pg_temp.away(4, 2, 8);
select pg_temp.as_user(1);
select pg_temp.save_form('Gutters', 1), pg_temp.save_form('Boiler', 2);
select is(pg_temp.plan_of('Gutters', 0, 60) || ' / ' || pg_temp.plan_of('Boiler', 0, 60), '6:B(A) / 6:B', 'editing a postponed chore keeps it, on its new day');
reset role;
update public.task_occurrences set status = 'completed', completed_at = now(), completed_by = assignee_member_id
where task_id in (select id from public.task_definitions where title in ('Gutters', 'Boiler'));
set local role authenticated;
select pg_temp.save_form('Gutters', 1), pg_temp.save_form('Boiler', 2);
select is(pg_temp.plan_of('Gutters', 0, 60) || ' / ' || pg_temp.plan_of('Boiler', 0, 60), '6:B(A) / 6:B', 'and once it is done, editing it does not bring it back');
select pg_temp.back(1), pg_temp.back(2), pg_temp.back(3), pg_temp.back(4);

-- Nobody is handed a chore at the last minute ---------------------------------------
reset role;
insert into public.task_occurrences (id, household_id, task_id, scheduled_date, assignee_member_id, due_at)
values ('a1400000-0000-4000-8000-000000000001', pg_temp.house(), current_setting('test.windows')::uuid,
  ((now() + interval '2 hours') at time zone 'America/Toronto')::date, pg_temp.m(1), now() + interval '2 hours');
set local role authenticated;
select pg_temp.away(1, 0, 3);
select is((select assignee_member_id from public.task_occurrences where id = 'a1400000-0000-4000-8000-000000000001'), pg_temp.m(1), 'a chore due within three hours stays with its assignee');
select pg_temp.back(1);

-- Rolling queue ----------------------------------------------------------------------
select pg_temp.as_user(1);
select pg_temp.chore('Queue one', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(1, 2),
  'startsOn', pg_temp.d(1), 'recurrence', '{"frequency":"rolling_queue","interval":1}'::jsonb));
select pg_temp.chore('Queue two', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(1, 2),
  'startsOn', pg_temp.d(1), 'recurrence', '{"frequency":"rolling_queue","interval":1}'::jsonb));
select public.ensure_rolling_queue_occurrences(pg_temp.house(), 30), public.ensure_rolling_queue_occurrences(pg_temp.house(), 30);
select is(pg_temp.queue(), '1:A 2:A', 'the queue starts with Ana');
reset role;
delete from public.notification_outbox where kind = 'chore_cover';
set local role authenticated;
select pg_temp.away(1, 1, 5);
select is(pg_temp.queue(), '1:B(A) 2:B(A)', 'queued chores are covered');
reset role;
select matches((select title || ' / ' || body from public.notification_outbox where kind = 'chore_cover' and member_id = pg_temp.m(2)),
  '^Ana is away until .+ / You’re covering [0-9]+ chores, starting with ', 'and whoever covers them is told');
delete from public.notification_outbox where kind = 'chore_cover';
set local role authenticated;
select pg_temp.away(1, 1, 5);
reset role;
select is((select count(*)::integer from public.notification_outbox where kind = 'chore_cover'), 0, 'saving the same dates again tells nobody anything');
set local role authenticated;
select pg_temp.away(2, 1, 4);
select is(pg_temp.queue(), '4:B(A) 5:A', 'the queue waits for the first day someone in it is home');
select pg_temp.back(1);
select is(pg_temp.queue(), '1:A 2:A', 'and starts again when someone comes back early');
select pg_temp.back(2);

-- Plans that change are passed on too.
select pg_temp.away(1, 1, 5);
reset role;
delete from public.notification_outbox where kind = 'chore_cover';
set local role authenticated;
select pg_temp.back(1);
reset role;
select ok((select count(*) > 0 and bool_and(title = 'Ana’s plans changed' and body like 'You no longer need to cover %') from public.notification_outbox where kind = 'chore_cover'),
  'coming back early tells everyone who was covering');
select is((select count(*)::integer from public.notification_outbox where kind = 'chore_cover' and member_id = pg_temp.m(1)), 0, 'but not the one who came back');

-- One roommate's absence does not hold up queue chores that others do.
update public.task_definitions set active = false where title like 'Queue %';
delete from public.task_occurrences where status = 'assigned' and task_id in (select id from public.task_definitions where title like 'Queue %');
set local role authenticated;
select pg_temp.as_user(1);
select pg_temp.chore('Queue shared', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(1, 2, 3),
  'startsOn', pg_temp.d(1), 'recurrence', '{"frequency":"rolling_queue","interval":1}'::jsonb));
select pg_temp.chore('Queue Dee', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(4),
  'startsOn', pg_temp.d(2), 'recurrence', '{"frequency":"rolling_queue","interval":1}'::jsonb));
select pg_temp.away(4, 1, 9);
select is(pg_temp.queue(), '1:A', 'nothing is booked on the day someone gets back while others have the queue');
reset role;
update public.task_occurrences set status = 'completed', completed_at = now(), completed_by = assignee_member_id
where status = 'assigned' and task_id = (select id from public.task_definitions where title = 'Queue shared');
set local role authenticated;
select public.ensure_rolling_queue_occurrences(pg_temp.house(), 30), public.ensure_rolling_queue_occurrences(pg_temp.house(), 30);
select is(pg_temp.queue(), '2:B', 'so the next turn is the very next day');
select pg_temp.back(4);
select is(pg_temp.queue(), '2:D 3:B', 'and the one who was away is up as soon as they are back');

-- Nor does it hold up someone who joins the queue in the meantime.
reset role;
update public.task_definitions set active = false where title like 'Queue %';
delete from public.task_occurrences where status = 'assigned' and task_id in (select id from public.task_definitions where title like 'Queue %');
delete from public.notification_outbox n where n.entity_type = 'task_occurrence' and not exists (select 1 from public.task_occurrences o where o.id = n.entity_id);
set local role authenticated;
select pg_temp.away(3, 1, 12), pg_temp.away(4, 1, 12);
select pg_temp.as_user(1);
select pg_temp.chore('Queue five', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(3, 4),
  'startsOn', pg_temp.d(1), 'recurrence', '{"frequency":"rolling_queue","interval":1}'::jsonb));
select pg_temp.chore('Queue six', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(4, 3),
  'startsOn', pg_temp.d(2), 'recurrence', '{"frequency":"rolling_queue","interval":1}'::jsonb));
select public.ensure_rolling_queue_occurrences(pg_temp.house(), 30), public.ensure_rolling_queue_occurrences(pg_temp.house(), 30);
select is(pg_temp.queue(), '12:C 13:D', 'with everyone in the queue away, it waits for them');
select set_config('test.queue', (select string_agg(id::text, ' ' order by id) from public.task_occurrences where status = 'assigned' and scheduled_date >= pg_temp.d(12)
  and task_id in (select id from public.task_definitions where title like 'Queue %')), true);
select public.ensure_rolling_queue_occurrences(pg_temp.house(), 30);
select is((select string_agg(id::text, ' ' order by id) from public.task_occurrences where status = 'assigned' and scheduled_date >= pg_temp.d(12)
  and task_id in (select id from public.task_definitions where title like 'Queue %')), current_setting('test.queue'), 'and is left alone while it does');
select public.update_task((select id from public.task_definitions where title = 'Queue six'), jsonb_build_object('rotationMemberIds', pg_temp.rotation(4, 3, 1)));
select public.ensure_rolling_queue_occurrences(pg_temp.house(), 30);
select is(pg_temp.queue(), '2:A(D)', 'someone home who is added to it starts right away');
select pg_temp.chore('Queue seven', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(2),
  'startsOn', pg_temp.d(2), 'recurrence', '{"frequency":"rolling_queue","interval":1}'::jsonb));
select public.ensure_rolling_queue_occurrences(pg_temp.house(), 30);
select is(pg_temp.queue(), '2:A(D) 3:B', 'and so does a new chore for someone home');
reset role;
select is((select count(*)::integer from public.notification_outbox n where n.entity_type = 'task_occurrence' and n.status = 'pending'
  and n.household_id = pg_temp.house() and not exists (select 1 from public.task_occurrences o where o.id = n.entity_id)), 0, 'turns that were booked again leave no reminders behind');
set local role authenticated;
select pg_temp.back(3), pg_temp.back(4);

-- In a house where nobody is away, pausing one queue chore leaves the others' days alone.
select pg_temp.as_user(1);
select public.update_task(id, '{"active": false}') from public.task_definitions where title in ('Queue five', 'Queue six', 'Queue seven');
select pg_temp.chore('Queue today', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(1),
  'startsOn', pg_temp.d(0), 'recurrence', '{"frequency":"rolling_queue","interval":1}'::jsonb));
select pg_temp.chore('Queue tomorrow', jsonb_build_object('assignmentMode', 'rotation', 'rotationMemberIds', pg_temp.rotation(2),
  'startsOn', pg_temp.d(0), 'recurrence', '{"frequency":"rolling_queue","interval":1}'::jsonb));
reset role;
delete from public.task_occurrences where status = 'assigned' and task_id in (select id from public.task_definitions where title like 'Queue %');
delete from public.task_occurrences where scheduled_date >= pg_temp.d(0) and task_id in (select id from public.task_definitions where title like 'Queue %');
insert into public.task_occurrences (household_id, task_id, scheduled_date, assignee_member_id, due_at)
select household_id, id, pg_temp.d(n), pg_temp.m(n + 1), (pg_temp.d(n) + due_time) at time zone 'America/Toronto'
from public.task_definitions join (values ('Queue today', 0), ('Queue tomorrow', 1)) turn(name, n) on turn.name = title;
set local role authenticated;
select public.update_task(id, '{"active": false}') from public.task_definitions where title = 'Queue today';
select public.ensure_rolling_queue_occurrences(pg_temp.house(), 30);
select is(pg_temp.queue(), '1:B', 'with nobody away, nobody''s turn is pulled forward');
select pg_temp.away(4, 5, 9);
select pg_temp.as_user(1);
select public.ensure_rolling_queue_occurrences(pg_temp.house(), 30);
select is(pg_temp.queue(), '1:B', 'nor is it pulled into today because someone else is');
reset role;
update public.task_occurrences set scheduled_date = pg_temp.d(2), due_at = due_at + interval '1 day' where status = 'assigned' and task_id = (select id from public.task_definitions where title = 'Queue tomorrow');
set local role authenticated;
select public.ensure_rolling_queue_occurrences(pg_temp.house(), 30);
select is(pg_temp.queue(), '2:B', 'and a trip by someone who is not in the queue moves nothing');
select public.update_task((select id from public.task_definitions where title = 'Queue five'), '{"active": true}');
select public.ensure_rolling_queue_occurrences(pg_temp.house(), 30);
select is(pg_temp.queue(), '1:B 2:C', 'a turn that does move goes to the free day, not to today');
select pg_temp.back(4);
reset role;

-- A queued chore gets the same notice as any other.
update public.task_definitions set active = false where title like 'Queue %';
delete from public.task_occurrences where status = 'assigned' and task_id in (select id from public.task_definitions where title like 'Queue %');
insert into public.task_definitions (household_id, title, assignment_mode, recurrence, starts_on, due_time, created_by, created_at, updated_at)
values (pg_temp.house(), 'Queue soon', 'rotation', '{"frequency":"rolling_queue","interval":1}', pg_temp.d(-3), ((now() + interval '2 hours') at time zone 'America/Toronto')::time, pg_temp.m(1), now() - interval '4 days', now() - interval '4 days');
insert into public.task_rotation_members (task_id, household_id, member_id, position)
select id, household_id, pg_temp.m(1), 0 from public.task_definitions where title = 'Queue soon';
select private.ensure_rolling_queue_occurrences_impl(pg_temp.house(), 30);
select ok((select due_at > now() + interval '3 hours' from public.task_occurrences o join public.task_definitions t on t.id = o.task_id where t.title = 'Queue soon'), 'the queue does not hand out a chore due within three hours');

-- Editing and deleting still work around covered turns.
set local role authenticated;
select pg_temp.away(1, 1, 5);
select lives_ok($$select public.update_task((select id from public.task_definitions where title = 'Dishes' and household_id = pg_temp.house()), '{"dueTime":"21:00"}')$$, 'the admin can edit a chore with covered turns');
select matches(pg_temp.plan_of('Dishes', 1, 5), '4:B\(A\) 5:A\+$', 'and the cover is worked out again');
select lives_ok($$select public.delete_task((select id from public.task_definitions where title = 'Dishes' and household_id = pg_temp.house()))$$, 'a chore with covered turns can be deleted');
reset role;

select * from finish();
rollback;
