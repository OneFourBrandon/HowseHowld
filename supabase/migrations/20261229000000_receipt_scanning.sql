-- Receipt scanning: the house admin saves their own Anthropic or OpenRouter key and
-- the scan-receipt Edge Function reads receipts with it. Keys are encrypted in Vault.
-- No browser can read one back, not even the admin's; they only see its last four
-- characters. The table is in the private schema, so the API does not expose it.
create table private.household_receipt_ai (
  household_id uuid primary key references public.households(id) on delete cascade,
  provider text not null check (provider in ('anthropic', 'openrouter')),
  model text not null check (char_length(model) between 1 and 100),
  anthropic_secret_id uuid,
  anthropic_last4 text,
  openrouter_secret_id uuid,
  openrouter_last4 text,
  updated_at timestamptz not null default now()
);
alter table private.household_receipt_ai enable row level security;
revoke all on private.household_receipt_ai from public, anon, authenticated;

create function private.delete_receipt_ai_secrets()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from vault.secrets where id in (old.anthropic_secret_id, old.openrouter_secret_id);
  return old;
end;
$$;
revoke all on function private.delete_receipt_ai_secrets() from public, anon, authenticated;
create trigger household_receipt_ai_delete_secrets
  after delete on private.household_receipt_ai
  for each row execute function private.delete_receipt_ai_secrets();

create function private.get_receipt_ai_impl(p_household_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_row private.household_receipt_ai%rowtype;
begin
  if not private.is_household_owner(p_household_id) then
    raise exception 'Only the admin can set up receipt scanning.';
  end if;
  select * into v_row from private.household_receipt_ai where household_id = p_household_id;
  if not found then return null; end if;
  return jsonb_build_object(
    'provider', v_row.provider,
    'model', v_row.model,
    'anthropicLast4', v_row.anthropic_last4,
    'openrouterLast4', v_row.openrouter_last4
  );
end;
$$;

-- Leaving the key out keeps the one already saved for that provider.
create function private.save_receipt_ai_impl(p_household_id uuid, p_provider text, p_model text, p_key text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_row private.household_receipt_ai%rowtype;
  v_key text := nullif(btrim(p_key), '');
  v_secret uuid;
begin
  if not private.is_household_owner(p_household_id) then
    raise exception 'Only the admin can set up receipt scanning.';
  end if;
  if p_provider is null or p_provider not in ('anthropic', 'openrouter') then
    raise exception 'Choose Anthropic or OpenRouter.';
  end if;
  if p_model is null or char_length(p_model) not between 1 and 100 then
    raise exception 'Choose a model.';
  end if;
  if v_key is not null and (char_length(v_key) not between 20 and 500 or v_key ~ '\s'
    or not starts_with(v_key, case p_provider when 'anthropic' then 'sk-ant-' else 'sk-or-' end)) then
    raise exception 'That does not look like a key from %.', case p_provider when 'anthropic' then 'Anthropic' else 'OpenRouter' end;
  end if;

  insert into private.household_receipt_ai (household_id, provider, model)
  values (p_household_id, p_provider, p_model)
  on conflict (household_id) do update
    set provider = excluded.provider, model = excluded.model, updated_at = now()
  returning * into v_row;

  v_secret := case p_provider when 'anthropic' then v_row.anthropic_secret_id else v_row.openrouter_secret_id end;
  if v_key is null then
    if v_secret is null then raise exception 'Enter an API key first.'; end if;
    return;
  end if;
  if v_secret is null then
    v_secret := vault.create_secret(v_key, 'receipt_ai:' || p_provider || ':' || p_household_id);
  else
    perform vault.update_secret(v_secret, v_key);
  end if;
  if p_provider = 'anthropic' then
    update private.household_receipt_ai set anthropic_secret_id = v_secret, anthropic_last4 = right(v_key, 4)
    where household_id = p_household_id;
  else
    update private.household_receipt_ai set openrouter_secret_id = v_secret, openrouter_last4 = right(v_key, 4)
    where household_id = p_household_id;
  end if;
end;
$$;

create function private.remove_receipt_ai_key_impl(p_household_id uuid, p_provider text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_secret uuid;
begin
  if not private.is_household_owner(p_household_id) then
    raise exception 'Only the admin can set up receipt scanning.';
  end if;
  select case p_provider when 'anthropic' then anthropic_secret_id when 'openrouter' then openrouter_secret_id end
  into v_secret from private.household_receipt_ai where household_id = p_household_id for update;
  if v_secret is null then return; end if;
  delete from vault.secrets where id = v_secret;
  if p_provider = 'anthropic' then
    update private.household_receipt_ai set anthropic_secret_id = null, anthropic_last4 = null, updated_at = now()
    where household_id = p_household_id;
  else
    update private.household_receipt_ai set openrouter_secret_id = null, openrouter_last4 = null, updated_at = now()
    where household_id = p_household_id;
  end if;
end;
$$;

-- For the Edge Function only. It passes the signed-in person's id, and this checks
-- that they are the admin of that house before the key leaves the database.
create function private.receipt_ai_credentials_impl(p_household_id uuid, p_profile_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_row private.household_receipt_ai%rowtype;
  v_key text;
begin
  if not exists (
    select 1 from public.household_members
    where household_id = p_household_id and profile_id = p_profile_id and role = 'owner' and active
  ) then return jsonb_build_object('allowed', false); end if;
  select * into v_row from private.household_receipt_ai where household_id = p_household_id;
  select decrypted_secret into v_key from vault.decrypted_secrets
  where id = case v_row.provider when 'anthropic' then v_row.anthropic_secret_id else v_row.openrouter_secret_id end;
  return jsonb_build_object('allowed', true, 'provider', v_row.provider, 'model', v_row.model, 'apiKey', v_key);
end;
$$;

revoke all on function private.get_receipt_ai_impl(uuid) from public, anon;
revoke all on function private.save_receipt_ai_impl(uuid, text, text, text) from public, anon;
revoke all on function private.remove_receipt_ai_key_impl(uuid, text) from public, anon;
revoke all on function private.receipt_ai_credentials_impl(uuid, uuid) from public, anon, authenticated;
grant execute on function private.get_receipt_ai_impl(uuid) to authenticated;
grant execute on function private.save_receipt_ai_impl(uuid, text, text, text) to authenticated;
grant execute on function private.remove_receipt_ai_key_impl(uuid, text) to authenticated;
grant execute on function private.receipt_ai_credentials_impl(uuid, uuid) to service_role;

create function public.get_receipt_ai(p_household_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select private.get_receipt_ai_impl(p_household_id)
$$;
create function public.save_receipt_ai(p_household_id uuid, p_provider text, p_model text, p_key text default null)
returns void language sql security invoker set search_path = '' as $$
  select private.save_receipt_ai_impl(p_household_id, p_provider, p_model, p_key)
$$;
create function public.remove_receipt_ai_key(p_household_id uuid, p_provider text)
returns void language sql security invoker set search_path = '' as $$
  select private.remove_receipt_ai_key_impl(p_household_id, p_provider)
$$;
create function public.receipt_ai_credentials(p_household_id uuid, p_profile_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select private.receipt_ai_credentials_impl(p_household_id, p_profile_id)
$$;

revoke all on function public.get_receipt_ai(uuid) from public, anon;
revoke all on function public.save_receipt_ai(uuid, text, text, text) from public, anon;
revoke all on function public.remove_receipt_ai_key(uuid, text) from public, anon;
revoke all on function public.receipt_ai_credentials(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_receipt_ai(uuid) to authenticated;
grant execute on function public.save_receipt_ai(uuid, text, text, text) to authenticated;
grant execute on function public.remove_receipt_ai_key(uuid, text) to authenticated;
grant execute on function public.receipt_ai_credentials(uuid, uuid) to service_role;
