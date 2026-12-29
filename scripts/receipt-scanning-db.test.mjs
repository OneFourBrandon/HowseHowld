import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const house = '00000000-0000-0000-0000-000000000001'
const owner = '00000000-0000-0000-0000-000000000002'
const member = '00000000-0000-0000-0000-000000000003'
const stranger = '00000000-0000-0000-0000-000000000004'
const key = 'sk-ant-api03-abcdefghijklmnop-WXYZ'

test('only the admin can save a key, the house scans with it, and no browser can read one back', async () => {
  const db = new PGlite()
  try {
    // A stand-in for Vault: the same calls, without the encryption.
    await db.exec(`
      create role authenticated; create role anon; create role service_role;
      create schema private; create schema vault;
      create table vault.secrets(id uuid primary key default gen_random_uuid(), name text unique, secret text);
      create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
      create function vault.create_secret(new_secret text, new_name text) returns uuid language sql as $$
        insert into vault.secrets(secret, name) values (new_secret, new_name) returning id $$;
      create function vault.update_secret(secret_id uuid, new_secret text) returns void language sql as $$
        update vault.secrets set secret = new_secret where id = secret_id $$;
      create table public.households(id uuid primary key);
      create table public.household_members(household_id uuid, profile_id uuid, role text, active boolean default true);
      create function private.is_household_owner(p uuid) returns boolean language sql security definer as $$
        select exists (select 1 from public.household_members where household_id = p and role = 'owner' and active
          and profile_id = nullif(current_setting('test.actor', true), '')::uuid) $$;
      create function private.is_household_member(p uuid) returns boolean language sql security definer as $$
        select exists (select 1 from public.household_members where household_id = p and active
          and profile_id = nullif(current_setting('test.actor', true), '')::uuid) $$;
      insert into households values ('${house}');
      insert into household_members values ('${house}','${owner}','owner'), ('${house}','${member}','member');
      grant usage on schema private to authenticated, service_role;
    `)
    for (const migration of ['20261229000000_receipt_scanning', '20261229010000_shared_receipt_scanning']) {
      await db.exec(await readFile(new URL(`../supabase/migrations/${migration}.sql`, import.meta.url), 'utf8'))
    }
    const as = async (role, actor, sql) => {
      await db.exec(`set test.actor = '${actor}'; set role ${role};`)
      try { return (await db.query(sql)).rows[0] } finally { await db.exec('reset role') }
    }
    const save = (provider, value) => `select public.save_receipt_ai('${house}','${provider}','some-model',${value ? `'${value}'` : 'null'})`
    const read = `select public.get_receipt_ai('${house}') as ai`
    const credentials = who => `select public.receipt_ai_credentials('${house}','${who}') as c`

    await assert.rejects(as('authenticated', member, save('anthropic', key)), /Only the admin/)
    await assert.rejects(as('authenticated', stranger, read), /not in this house/)
    await assert.rejects(as('anon', owner, read), /permission denied/)
    assert.equal((await as('authenticated', owner, read)).ai, null)
    assert.deepEqual((await as('service_role', owner, credentials(owner))).c, { allowed: true, provider: null, model: null, apiKey: null })

    await assert.rejects(as('authenticated', owner, save('anthropic')), /Enter an API key first/)
    await assert.rejects(as('authenticated', owner, save('openrouter', key)), /does not look like a key from OpenRouter/)
    assert.equal((await as('authenticated', owner, read)).ai, null, 'a refused save leaves nothing behind')

    await as('authenticated', owner, save('anthropic', key))
    await as('authenticated', owner, save('openrouter', 'sk-or-v1-abcdefghijklmnop1234'))
    const saved = (await as('authenticated', owner, read)).ai
    assert.deepEqual(saved, { provider: 'openrouter', model: 'some-model', ready: true, anthropicLast4: 'WXYZ', openrouterLast4: '1234' })
    assert.deepEqual((await as('authenticated', member, read)).ai,
      { provider: 'openrouter', model: 'some-model', ready: true, anthropicLast4: null, openrouterLast4: null })

    // Switching back needs no key, since both are kept.
    await as('authenticated', owner, save('anthropic'))
    assert.equal((await as('service_role', owner, credentials(owner))).c.apiKey, key)
    assert.deepEqual((await as('service_role', owner, credentials(stranger))).c, { allowed: false })
    assert.equal((await as('service_role', member, credentials(member))).c.apiKey, key)
    for (const role of ['authenticated', 'anon']) {
      await assert.rejects(as(role, owner, credentials(owner)), /permission denied/)
      await assert.rejects(as(role, owner, 'select * from private.household_receipt_ai'), /permission denied/)
    }

    // A replaced key reuses its secret, and a removed one is deleted.
    await as('authenticated', owner, save('anthropic', key.replace('WXYZ', '9999')))
    assert.equal((await db.query('select count(*)::integer as n from vault.secrets')).rows[0].n, 2)
    await assert.rejects(as('authenticated', member, `select public.remove_receipt_ai_key('${house}','anthropic')`), /Only the admin/)
    await as('authenticated', owner, `select public.remove_receipt_ai_key('${house}','anthropic')`)
    assert.equal((await as('service_role', owner, credentials(owner))).c.apiKey, null)
    assert.equal((await as('authenticated', owner, read)).ai.anthropicLast4, null)
    assert.equal((await as('authenticated', member, read)).ai.ready, false)

    await db.exec(`delete from households where id = '${house}'`)
    assert.equal((await db.query('select count(*)::integer as n from vault.secrets')).rows[0].n, 0, 'deleting the house deletes its keys')
  } finally { await db.close() }
})
