-- Penalties split between the other roommates; run only against a disposable test backend.
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

-- A house of four (Ashton is the admin) and one person living alone.
insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select ('e0000000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated',
  'split' || n || '@example.com', '{"provider":"email","providers":["email"]}', '{}', now(), now()
from generate_series(1, 5) n;
insert into public.households (id, name, created_by, timezone) values
  ('e1000000-0000-4000-8000-000000000000', 'Split house', 'e0000000-0000-4000-8000-000000000001', 'America/Toronto'),
  ('e2000000-0000-4000-8000-000000000000', 'Solo house', 'e0000000-0000-4000-8000-000000000005', 'America/Toronto');
insert into public.household_members (id, household_id, profile_id, role)
select ('e1100000-0000-4000-8000-00000000000' || n)::uuid,
  case when n = 5 then 'e2000000-0000-4000-8000-000000000000'::uuid else 'e1000000-0000-4000-8000-000000000000'::uuid end,
  ('e0000000-0000-4000-8000-00000000000' || n)::uuid, (case when n in (1, 5) then 'owner' else 'member' end)::public.household_role
from generate_series(1, 5) n;

create function pg_temp.member(n integer) returns uuid language sql as $$ select ('e1100000-0000-4000-8000-00000000000' || n)::uuid $$;
create function pg_temp.miss(n integer) returns uuid language sql as $$ select ('e1500000-0000-4000-8000-00000000000' || n)::uuid $$;
create function pg_temp.balance(n integer) returns bigint language sql as $$
  select coalesce(sum(amount_cents), 0)::bigint from public.ledger_entries where member_id = pg_temp.member(n)
$$;
-- A miss scheduled some days ago whose review ends some days from now.
create function pg_temp.add_miss(n integer, who integer, state text, scheduled_days_ago integer, review_days_left integer, cents integer default 1000)
returns void language plpgsql as $$
declare v_house uuid := (select household_id from public.household_members where id = pg_temp.member(who));
begin
  insert into public.task_definitions (id, household_id, title, assignment_mode, recurrence, active, created_by)
  values (('e1300000-0000-4000-8000-00000000000' || n)::uuid, v_house, 'Chore ' || n, 'manual', '{"frequency":"once","interval":1}', false, pg_temp.member(who));
  insert into public.task_occurrences (id, household_id, task_id, scheduled_date, assignee_member_id, due_at, status)
  values (('e1400000-0000-4000-8000-00000000000' || n)::uuid, v_house, ('e1300000-0000-4000-8000-00000000000' || n)::uuid,
    (now() at time zone 'America/Toronto')::date - scheduled_days_ago, pg_temp.member(who), now() - make_interval(days => scheduled_days_ago), 'missed');
  insert into public.infractions (id, household_id, occurrence_id, member_id, amount_cents, status, dispute_deadline)
  values (pg_temp.miss(n), v_house, ('e1400000-0000-4000-8000-00000000000' || n)::uuid, pg_temp.member(who), cents,
    state::public.infraction_status, now() + make_interval(days => review_days_left));
end $$;
create function pg_temp.posted(n integer) returns boolean language sql as $$
  select ledger_transaction_id is not null from public.infractions where id = pg_temp.miss(n)
$$;
grant execute on all functions in schema pg_temp to authenticated;

select hasnt_function('public', 'propose_fund_payment', 'nobody pays into a penalty account');
select hasnt_function('public', 'confirm_fund_payment', 'nobody confirms penalty account payments');
select ok(not has_function_privilege('authenticated', 'private.penalty_shares(uuid,uuid,bigint,uuid)', 'execute'), 'members cannot call the split directly');
select ok(not has_function_privilege('authenticated', 'private.post_penalty(uuid)', 'execute'), 'members cannot post penalties');

-- When a penalty is charged.
select pg_temp.add_miss(1, 1, 'upheld', 2, 5);
select pg_temp.add_miss(2, 2, 'upheld', 1, 6);
select pg_temp.add_miss(3, 2, 'disputed', 2, 5);
select pg_temp.add_miss(4, 3, 'pending', 8, -1, 1);
select private.process_due_work();
select ok(pg_temp.posted(1), 'an upheld penalty is charged once nobody can cover the chore, not a week later');
select ok(not pg_temp.posted(2), 'an upheld penalty waits while the chore can still be covered');
select ok(not pg_temp.posted(3), 'a penalty still being voted on is not charged');
select ok(pg_temp.posted(4), 'an unanswered review ends in a charge');

-- Who gets it.
select is((select e.amount_cents from public.ledger_entries e join public.infractions i on i.ledger_transaction_id = e.transaction_id where i.id = pg_temp.miss(1) and e.member_id = pg_temp.member(1)), -1000::bigint, 'the roommate who missed it pays the whole $10');
select results_eq($$select e.amount_cents from public.ledger_entries e join public.infractions i on i.ledger_transaction_id = e.transaction_id where i.id = pg_temp.miss(1) and e.member_id <> pg_temp.member(1) order by 1 desc$$, array[334, 333, 333]::bigint[], 'the other three split it to the cent');
select is((select count(*)::integer from public.ledger_entries e join public.infractions i on i.ledger_transaction_id = e.transaction_id where i.id = pg_temp.miss(4)), 2, 'a one cent penalty goes to one roommate');
select is((select count(*)::integer from public.ledger_entries where household_id = 'e1000000-0000-4000-8000-000000000000' and (household_fund or fund_liability_cents <> 0)), 0, 'nothing goes to or is owed to a household account');
select is((select sum(net_cents)::bigint from public.member_balances where household_id = 'e1000000-0000-4000-8000-000000000000'), 0::bigint, 'the house balances still add up to zero');
select is((select net_cents from public.member_balances where member_id = pg_temp.member(1)), pg_temp.balance(1), 'the balance roommates see includes the penalty');
select private.process_due_work();
select is((select count(*)::integer from public.ledger_transactions where type = 'penalty' and household_id = 'e1000000-0000-4000-8000-000000000000'), 2, 'a penalty is charged only once');
select is((select count(distinct member_id)::integer from (
  select (select s.member_id from private.penalty_shares('e1000000-0000-4000-8000-000000000000', pg_temp.member(1), 1000, md5(n::text)::uuid) s where s.amount_cents = 334) member_id
  from generate_series(1, 200) n
) extra), 3, 'the extra cent does not always go to the same roommate');

-- Forgiving takes every share back.
select set_config('test.before2', pg_temp.balance(2)::text, true);
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000001', true);
select lives_ok($$select public.forgive_infraction(pg_temp.miss(1))$$, 'the admin forgives a charged penalty');
reset role;
select is((select sum(e.amount_cents)::bigint from public.ledger_entries e join public.ledger_transactions t on t.id = e.transaction_id where t.source_id = pg_temp.miss(1) and e.member_id = pg_temp.member(1)), 0::bigint, 'the penalized roommate gets it back');
select is((select count(*)::integer from (select e.member_id from public.ledger_entries e join public.ledger_transactions t on t.id = e.transaction_id where t.source_id = pg_temp.miss(1) group by 1 having sum(e.amount_cents) <> 0) x), 0, 'every share is taken back');

-- Only roommates who live here take part.
update public.household_members set active = false, left_at = now() where id = pg_temp.member(4);
select pg_temp.add_miss(5, 1, 'upheld', 3, 4, 1001);
select pg_temp.add_miss(6, 4, 'upheld', 3, 4);
select pg_temp.add_miss(7, 5, 'pending', 8, -1);
select private.process_due_work();
select results_eq($$select e.amount_cents from public.ledger_entries e join public.infractions i on i.ledger_transaction_id = e.transaction_id where i.id = pg_temp.miss(5) and e.amount_cents > 0 order by 1 desc$$, array[501, 500]::bigint[], 'a roommate who left gets no share');
select is((select status::text from public.infractions where id = pg_temp.miss(6)), 'excused', 'a roommate who left is not charged');
select ok(not pg_temp.posted(6), 'and nobody is credited money that will never come');
select is((select status::text from public.infractions where id = pg_temp.miss(7)), 'excused', 'living alone, there is nobody to pay');
select ok(not pg_temp.posted(7), 'so nothing is charged');

-- A chore somebody is covering stays out of the split.
insert into public.chore_claims (household_id, occurrence_id, infraction_id, claimer_member_id, assignee_member_id, reward_cents, before_photo_path, claim_deadline)
values ('e1000000-0000-4000-8000-000000000000', 'e1400000-0000-4000-8000-000000000002', pg_temp.miss(2), pg_temp.member(3), pg_temp.member(2), 1000, 'x', now() + interval '1 hour');
update public.task_occurrences set scheduled_date = scheduled_date - 2 where id = 'e1400000-0000-4000-8000-000000000002';
select private.process_due_work();
select ok(not pg_temp.posted(2), 'a penalty under a claim is not split');
update public.chore_claims set claim_deadline = now() - interval '1 minute' where infraction_id = pg_temp.miss(2);
select private.process_due_work();
select ok(pg_temp.posted(2), 'it is split once the claim lapses');
select is((select sum(e.amount_cents)::bigint from public.ledger_entries e join public.infractions i on i.ledger_transaction_id = e.transaction_id where i.id = pg_temp.miss(2) and e.amount_cents > 0), 1000::bigint, 'for the full amount');
select is((select coalesce(sum(amount_cents), 0)::bigint from public.ledger_entries), 0::bigint, 'every ledger transaction balances');

select * from finish();
rollback;
