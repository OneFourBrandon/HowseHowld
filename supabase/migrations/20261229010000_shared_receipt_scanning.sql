-- Everyone in the house can scan receipts with the key the admin saved. Only the admin
-- can set it up, and a roommate is told whether scanning is ready, not which key it uses.
create or replace function private.get_receipt_ai_impl(p_household_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_row private.household_receipt_ai%rowtype;
  v_owner boolean := private.is_household_owner(p_household_id);
begin
  if not private.is_household_member(p_household_id) then
    raise exception 'You are not in this house.';
  end if;
  select * into v_row from private.household_receipt_ai where household_id = p_household_id;
  if not found then return null; end if;
  return jsonb_build_object(
    'provider', v_row.provider,
    'model', v_row.model,
    'ready', case v_row.provider when 'anthropic' then v_row.anthropic_secret_id else v_row.openrouter_secret_id end is not null,
    'anthropicLast4', case when v_owner then v_row.anthropic_last4 end,
    'openrouterLast4', case when v_owner then v_row.openrouter_last4 end
  );
end;
$$;

-- For the Edge Function only. It passes the signed-in person's id, and this checks
-- that they live in that house before the key leaves the database.
create or replace function private.receipt_ai_credentials_impl(p_household_id uuid, p_profile_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_row private.household_receipt_ai%rowtype;
  v_key text;
begin
  if not exists (
    select 1 from public.household_members
    where household_id = p_household_id and profile_id = p_profile_id and active
  ) then return jsonb_build_object('allowed', false); end if;
  select * into v_row from private.household_receipt_ai where household_id = p_household_id;
  select decrypted_secret into v_key from vault.decrypted_secrets
  where id = case v_row.provider when 'anthropic' then v_row.anthropic_secret_id else v_row.openrouter_secret_id end;
  return jsonb_build_object('allowed', true, 'provider', v_row.provider, 'model', v_row.model, 'apiKey', v_key);
end;
$$;
