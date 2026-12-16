-- ============================================================
-- 002_api_hardening.sql  (MERGED INTO 000_main_query.sql)
-- Kept for reference only. The fresh-install script is now
-- 000_main_query.sql, which already includes this file.
-- ============================================================

-- ─── Admin audit log (password resets, role edits, force logout) ───
create table if not exists public.admin_audit_log (
  id          uuid        primary key default gen_random_uuid(),
  actor_id    uuid        not null references public.users(id) on delete cascade,
  action      text        not null,
  target_id   uuid,
  metadata    jsonb       not null default '{}'::jsonb,
  ip          inet,
  created_at  timestamptz not null default now()
);

create index if not exists idx_admin_audit_log_created_at
  on public.admin_audit_log (created_at desc);

create index if not exists idx_admin_audit_log_target
  on public.admin_audit_log (target_id, created_at desc);

create or replace function public.api_write_audit_log(
  p_actor_id  uuid,
  p_action    text,
  p_target_id uuid default null,
  p_metadata  jsonb default '{}'::jsonb,
  p_ip        text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ip inet;
begin
  if p_ip is not null and trim(p_ip) <> '' then
    begin
      v_ip := trim(p_ip)::inet;
    exception when others then
      v_ip := null;
    end;
  end if;

  insert into public.admin_audit_log (actor_id, action, target_id, metadata, ip)
  values (p_actor_id, trim(p_action), p_target_id, coalesce(p_metadata, '{}'::jsonb), v_ip);
end;
$$;

revoke all on table public.admin_audit_log from public, anon, authenticated;
grant select on table public.admin_audit_log to wms_api;

revoke all on function public.api_write_audit_log(uuid, text, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.api_write_audit_log(uuid, text, uuid, jsonb, text) to wms_api;

-- ─── Revoke unnecessary direct writes from authenticated ───────
-- All mutations on ledger/archive/pending/label tables must go through
-- validated SECURITY DEFINER RPCs or wms_api helpers.
revoke insert, update, delete on table public.users from public, anon, authenticated;
revoke insert, update, delete on table public.outbound_transactions from public, anon, authenticated;
revoke insert, update, delete on table public.item_relocations from public, anon, authenticated;
revoke insert, update, delete on table public.trx_current from public, anon, authenticated;
revoke insert, update, delete on table public.out_prepare from public, anon, authenticated;
revoke insert, update, delete on table public.throw_allocation from public, anon, authenticated;
revoke insert, update, delete on table public.log_entry from public, anon, authenticated;
revoke insert, update, delete on table public.log_archive from public, anon, authenticated;
revoke insert, update, delete on table public.output_archive from public, anon, authenticated;
revoke insert, update, delete on table public.labels from public, anon, authenticated;
revoke insert, update, delete on table public.inventory_lot from public, anon, authenticated;
revoke insert, update, delete on table public.scan_pending from public, anon, authenticated;

-- Direct table access still used by API routes (guarded by RLS + route middleware):
--   items (select, update for qty/soft-delete/restore)
--   locators (select, insert, update)
--   parts_master (select, insert, update, delete)
--   profiles (select, update own must_change_password)
revoke delete on table public.items from public, anon, authenticated;
revoke delete on table public.locators from public, anon, authenticated;
revoke insert, delete on table public.profiles from public, anon, authenticated;

