begin;
create extension if not exists pgtap with schema extensions;
select plan(19);
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select ('50000000-0000-0000-0000-00000000000'||n)::uuid,'authenticated','authenticated',
 'receipt'||n||'@example.com','{"provider":"email","providers":["email"]}','{}',now(),now() from generate_series(1,3) n;
insert into public.households(id,name,created_by) values
 ('51000000-0000-0000-0000-000000000000','Receipt tests','50000000-0000-0000-0000-000000000001');
insert into public.household_members(id,household_id,profile_id,role)
select ('52000000-0000-0000-0000-00000000000'||n)::uuid,'51000000-0000-0000-0000-000000000000',
 ('50000000-0000-0000-0000-00000000000'||n)::uuid,case when n=1 then 'owner'::public.household_role else 'member'::public.household_role end
from generate_series(1,2) n;

set local role authenticated;
select set_config('request.jwt.claim.sub','50000000-0000-0000-0000-000000000001',true);
select is(public.get_receipt_ai('51000000-0000-0000-0000-000000000000'),null,'nothing is set up at first');
select throws_ok($$select public.save_receipt_ai('51000000-0000-0000-0000-000000000000','anthropic','claude-sonnet-5-6',null)$$,'P0001','Enter an API key first.','a key is needed first');
select throws_ok($$select public.save_receipt_ai('51000000-0000-0000-0000-000000000000','anthropic','claude-sonnet-5-6','sk-or-v1-0000000000000000')$$,'P0001','That does not look like a key from Anthropic.','a key from the other provider is refused');
select lives_ok($$select public.save_receipt_ai('51000000-0000-0000-0000-000000000000','anthropic','claude-sonnet-5-6','sk-ant-test-000000000000aaaa')$$,'admin saves an Anthropic key');
select lives_ok($$select public.save_receipt_ai('51000000-0000-0000-0000-000000000000','openrouter','google/gemini-3.8-flash','sk-or-test-0000000000000bbbb')$$,'admin saves an OpenRouter key too');
select is(public.get_receipt_ai('51000000-0000-0000-0000-000000000000'),
 '{"provider":"openrouter","model":"google/gemini-3.8-flash","ready":true,"anthropicLast4":"aaaa","openrouterLast4":"bbbb"}'::jsonb,'admin sees only the last four characters');
select throws_ok($$select public.receipt_ai_credentials('51000000-0000-0000-0000-000000000000','50000000-0000-0000-0000-000000000001')$$,'42501',null,'not even the admin can read a key back');
select throws_ok($$select * from private.household_receipt_ai$$,'42501',null,'the table cannot be read directly');

select set_config('request.jwt.claim.sub','50000000-0000-0000-0000-000000000002',true);
select is(public.get_receipt_ai('51000000-0000-0000-0000-000000000000'),
 '{"provider":"openrouter","model":"google/gemini-3.8-flash","ready":true,"anthropicLast4":null,"openrouterLast4":null}'::jsonb,'a roommate sees that scanning is ready, not the keys');
select throws_ok($$select public.save_receipt_ai('51000000-0000-0000-0000-000000000000','anthropic','claude-sonnet-5-6','sk-ant-test-000000000000cccc')$$,'P0001','Only the admin can set up receipt scanning.','a roommate cannot save a key');
select throws_ok($$select public.remove_receipt_ai_key('51000000-0000-0000-0000-000000000000','anthropic')$$,'P0001','Only the admin can set up receipt scanning.','a roommate cannot remove a key');

set local role service_role;
select is(public.receipt_ai_credentials('51000000-0000-0000-0000-000000000000','50000000-0000-0000-0000-000000000001')->>'apiKey','sk-or-test-0000000000000bbbb','the function gets the key in use for the admin');
select is(public.receipt_ai_credentials('51000000-0000-0000-0000-000000000000','50000000-0000-0000-0000-000000000002')->>'apiKey','sk-or-test-0000000000000bbbb','and for a roommate');
select is(public.receipt_ai_credentials('51000000-0000-0000-0000-000000000000','50000000-0000-0000-0000-000000000003'),'{"allowed":false}'::jsonb,'but not for someone outside the house');

set local role authenticated;
select set_config('request.jwt.claim.sub','50000000-0000-0000-0000-000000000001',true);
select lives_ok($$select public.save_receipt_ai('51000000-0000-0000-0000-000000000000','anthropic','claude-haiku-5-5',null)$$,'switching back needs no key');
select lives_ok($$select public.remove_receipt_ai_key('51000000-0000-0000-0000-000000000000','openrouter')$$,'admin removes a key');
reset role;
select is((select count(*) from vault.secrets where name like 'receipt_ai:%:51000000-0000-0000-0000-000000000000'),1::bigint,'a removed key leaves Vault');
delete from private.household_receipt_ai where household_id='51000000-0000-0000-0000-000000000000';
select is((select count(*) from vault.secrets where name like 'receipt_ai:%:51000000-0000-0000-0000-000000000000'),0::bigint,'deleting the setup removes its keys');
select ok(not has_function_privilege('anon','public.save_receipt_ai(uuid,text,text,text)','execute'),'anonymous role cannot save a key');
select * from finish();
rollback;
