-- ============================================================
-- 000_main_query.sql
-- Warehouse Management System — Consolidated Lean Schema
-- Target: PostgreSQL 16 (standalone API, NO Supabase required)
--
-- Consolidated from migrations 000 -> 023 (with 6 unused/duplicate
-- tables removed: inventory_lot, throw_allocation, out_prepare,
-- log_archive, output_archive, outbound_transactions).
--
-- WARNING: THIS SCRIPT DROPS ALL EXISTING WMS TABLES & DATA FIRST!
-- After running this file, set the API role password once:
--   alter role wms_api with login password 'your-strong-password';
-- ============================================================

-- ─── Extensions ──────────────────────────────────────────────
create extension if not exists pgcrypto;

-- ─── FULL RESET (drop old tables & obsolete functions) ───────
drop table if exists public.output_archive cascade;
drop table if exists public.log_archive cascade;
drop table if exists public.log_entry cascade;
drop table if exists public.throw_allocation cascade;
drop table if exists public.item_relocations cascade;
drop table if exists public.outbound_transactions cascade;
drop table if exists public.out_prepare cascade;
drop table if exists public.trx_current cascade;
drop table if exists public.scan_pending cascade;
drop table if exists public.labels cascade;
drop table if exists public.inventory_lot cascade;
drop table if exists public.items cascade;
drop table if exists public.parts_master cascade;
drop table if exists public.locators cascade;
drop table if exists public.admin_audit_log cascade;
drop table if exists public.login_attempts cascade;
drop table if exists public.auth_sessions cascade;
drop table if exists public.profiles cascade;
drop table if exists public.users cascade;

drop function if exists public.throw_lot(text, integer, text) cascade;
drop function if exists public.get_inventory_lots(text, text) cascade;
drop function if exists public.archive_week(date) cascade;
drop function if exists public.dispatch_item(uuid, integer, text, text, text) cascade;
drop function if exists public.record_label(text, integer, text, text) cascade;
drop function if exists public.scan_item(uuid, text, integer, date) cascade;
drop function if exists public.scan_item(uuid, text, integer, date, text) cascade;
drop function if exists public.get_monitoring_events(date, date) cascade;
drop function if exists public.get_log_rows(date, date) cascade;
drop function if exists public.update_print_label_status(uuid, text, text[]) cascade;
drop function if exists public.create_print_labels(text, jsonb) cascade;
drop function if exists public.mark_item_throw(uuid, text) cascade;
drop function if exists public.submit_out_scan(text, integer, text, uuid) cascade;
drop function if exists public.submit_scan(uuid) cascade;
drop function if exists public.create_scan_pending(text, text, integer, text, uuid, text, text, text, uuid) cascade;
drop function if exists public.relocate_item(uuid, uuid, integer, text) cascade;
drop function if exists public.create_manual_item(uuid, text, integer, date) cascade;
drop function if exists public.find_active_item_by_unique(text) cascade;
drop function if exists public.get_inventory_listing() cascade;
drop function if exists public.get_locator_summary() cascade;
drop function if exists public.set_locator_capacity(uuid, integer) cascade;
drop function if exists public.admin_delete_locator(uuid) cascade;
drop function if exists public.admin_delete_user(uuid) cascade;
drop function if exists public.admin_set_comp_code(uuid, text) cascade;
drop function if exists public.admin_set_user(uuid, boolean, text) cascade;
drop function if exists public.api_write_audit_log(uuid, text, uuid, jsonb, text) cascade;
drop function if exists public.api_reset_password(uuid, text) cascade;
drop function if exists public.api_register_user(text, text, text, text) cascade;
drop function if exists public.api_set_password_hash(uuid, text) cascade;
drop function if exists public.api_get_credentials(text) cascade;
drop function if exists public.register(text, text, text, text) cascade;
drop function if exists public.login(text, text) cascade;
drop function if exists public.get_item_md_expiry_date(text, date) cascade;
drop function if exists public.get_item_md_date(text, date) cascade;
drop function if exists public.stamp_attribution() cascade;
drop function if exists public.set_item_attribution() cascade;
drop function if exists public.guard_profile_update() cascade;
drop function if exists public.enforce_item_capacity() cascade;
drop function if exists public.locator_occupancy(uuid) cascade;
drop function if exists public.is_parts_admin() cascade;
drop function if exists public.is_super_admin() cascade;
drop function if exists public.is_admin() cascade;
drop function if exists public.is_approved() cascade;
drop function if exists public.current_week_ending() cascade;
drop function if exists public.current_user_id() cascade;
drop function if exists public.set_updated_at() cascade;

-- ============================================================
-- ROLES
-- ============================================================
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'wms_api') then
    create role wms_api login;
  else
    alter role wms_api login;
  end if;
end
$$;

-- ============================================================
-- TABLES (13 active tables)
-- ============================================================

-- 1. public.users (replaces Supabase auth.users)
create table public.users (
  id            uuid        primary key default gen_random_uuid(),
  email         text        not null unique,
  password_hash text        not null,
  created_at    timestamptz not null default now()
);

-- 2. public.profiles (5 roles, forced password reset, comp_code)
create table public.profiles (
  id                   uuid        primary key references public.users (id) on delete cascade,
  name                 text        not null,
  nik                  text        not null unique,
  role                 text        not null default 'staff'
                                   check (role in ('staff', 'admin', 'user-desktop', 'admin-pc', 'super-admin')),
  approved             boolean     not null default false,
  must_change_password boolean     not null default false,
  comp_code            text,
  created_at           timestamptz not null default now()
);

-- 3. public.auth_sessions (hashed refresh tokens for standalone API)
create table public.auth_sessions (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        not null references public.users (id) on delete cascade,
  token_hash text        not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  user_agent text,
  ip         inet
);

create index idx_auth_sessions_user
  on public.auth_sessions (user_id)
  where revoked_at is null;

create index idx_auth_sessions_expiry
  on public.auth_sessions (expires_at)
  where revoked_at is null;

-- 4. public.login_attempts (server-side rate limiting)
create table public.login_attempts (
  id         uuid        primary key default gen_random_uuid(),
  identifier text        not null,
  succeeded  boolean     not null default false,
  created_at timestamptz not null default now()
);

create index idx_login_attempts_lookup
  on public.login_attempts (identifier, created_at desc);

-- 5. public.admin_audit_log (security & admin action audit trail)
create table public.admin_audit_log (
  id         uuid        primary key default gen_random_uuid(),
  actor_id   uuid        not null references public.users (id) on delete cascade,
  action     text        not null,
  target_id  uuid,
  metadata   jsonb       not null default '{}'::jsonb,
  ip         inet,
  created_at timestamptz not null default now()
);

create index idx_admin_audit_log_created_at
  on public.admin_audit_log (created_at desc);

create index idx_admin_audit_log_target
  on public.admin_audit_log (target_id, created_at desc);

-- 6. public.locators
create table public.locators (
  id           uuid        primary key default gen_random_uuid(),
  code         text        not null,
  description  text,
  max_capacity integer     not null default 10000,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz
);

create unique index uq_locators_code_active
  on public.locators (code)
  where deleted_at is null;

-- 7. public.parts_master (BOM & printable label parts)
create table public.parts_master (
  part        text        primary key,
  description text,
  color       text,
  qty         integer     not null default 500 check (qty >= 0),
  from_loc    text,
  to_loc      text,
  packing     text,
  workcentre  text,
  countpoint  boolean     not null default false,
  include     boolean     not null default false,
  needs_md    boolean     not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- 8. public.items (primary operational stock table)
create table public.items (
  id            uuid        primary key default gen_random_uuid(),
  locator_id    uuid        not null references public.locators (id) on delete cascade,
  item_name     text        not null,
  qty           integer     not null check (qty >= 0),
  unique_id     text,
  is_manual     boolean     not null default false,
  md_date       date,
  user_nik      text,
  user_name     text,
  status        text        not null default 'in_storage'
                            check (status in ('in_storage', 'dispatched', 'transferred')),
  dispatched_at timestamptz,
  dispatched_by text,
  dispatch_note text,
  keterangan    text,
  throw_reason  text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz,
  constraint items_manual_has_no_unique_id check (not is_manual or unique_id is null)
);

create index idx_items_locator_item_active
  on public.items (locator_id, item_name)
  where deleted_at is null;

create index idx_items_locator_id on public.items (locator_id);
create index idx_items_user_nik on public.items (user_nik);
create index idx_items_md_date on public.items (md_date) where deleted_at is null;
create index idx_items_status on public.items (status) where deleted_at is null;

-- 9. public.labels (QR label generation & print status log)
create table public.labels (
  id             uuid        primary key default gen_random_uuid(),
  unique_code    text        not null unique,
  part           text        not null references public.parts_master (part) on delete restrict,
  qty            integer     not null check (qty > 0),
  md_date        date,
  print_type     text        not null default 'thermal' check (print_type in ('thermal', 'a4')),
  recreated_from uuid        references public.labels (id) on delete set null,
  created_by     uuid        references public.profiles (id) on delete set null,
  payload        text,
  mode           text        not null default 'Normal' check (mode in ('Normal', 'RE')),
  station_code   text,
  batch_id       uuid,
  print_status   text        not null default 'created'
                             check (print_status in ('created', 'sent', 'failed', 'cancelled')),
  error_message  text,
  printed_at     timestamptz,
  printer_name   text,
  month_label    text,
  from_loc       text,
  to_loc         text,
  created_at     timestamptz not null default now()
);

create index idx_labels_batch_id on public.labels (batch_id);
create index idx_labels_station_code on public.labels (station_code);

-- 10. public.scan_pending (staging queue prior to submit_scan)
create table public.scan_pending (
  id            uuid        primary key default gen_random_uuid(),
  locator_code  text,
  locator_id    uuid        references public.locators (id) on delete set null,
  part          text        references public.parts_master (part) on delete set null,
  description   text,
  qty           integer     not null check (qty > 0),
  unique_code   text        not null,
  mode          text,
  parse_version text        not null default 'canonical' check (parse_version in ('canonical', 'legacy')),
  label_id      uuid        references public.labels (id) on delete set null,
  status        text        not null default 'pending' check (status in ('pending', 'committed', 'failed')),
  error         text,
  created_by    uuid        references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index idx_scan_pending_status on public.scan_pending (status, created_at);
create unique index uq_scan_pending_pending_unique
  on public.scan_pending (unique_code)
  where status = 'pending';

-- 11. public.trx_current (active transaction ledger)
create table public.trx_current (
  id          uuid        primary key default gen_random_uuid(),
  part        text        references public.parts_master (part) on delete set null,
  qty         integer     not null check (qty > 0),
  unique_code text,
  locator     text        not null,
  mode        text,
  label_id    uuid        references public.labels (id) on delete set null,
  occurred_at timestamptz not null default now(),
  created_by  uuid        references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  archived_at timestamptz
);

create index idx_trx_unique_code on public.trx_current (unique_code);
create index idx_trx_locator on public.trx_current (locator);
create index idx_trx_occurred_at on public.trx_current (occurred_at desc);
create index idx_trx_archived on public.trx_current (archived_at) where archived_at is null;

-- 12. public.item_relocations (MOVE history between locators)
create table public.item_relocations (
  id              uuid        primary key default gen_random_uuid(),
  item_id         uuid        not null references public.items (id) on delete cascade,
  from_locator_id uuid        not null references public.locators (id) on delete cascade,
  to_locator_id   uuid        not null references public.locators (id) on delete cascade,
  item_name       text        not null,
  unique_id       text,
  qty             integer     not null check (qty > 0),
  user_nik        text        not null,
  user_name       text        not null,
  note            text,
  trx_id          uuid        references public.trx_current (id) on delete set null,
  part            text,
  unique_code     text,
  created_by      uuid        references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now()
);

create index idx_relocations_item_id on public.item_relocations (item_id);
create index idx_relocations_from_loc on public.item_relocations (from_locator_id);
create index idx_relocations_to_loc on public.item_relocations (to_locator_id);
create index idx_relocations_created_at on public.item_relocations (created_at desc);
create index idx_relocation_trx_id on public.item_relocations (trx_id);
create index idx_relocation_unique_code on public.item_relocations (unique_code);

-- 13. public.log_entry (central event log)
create table public.log_entry (
  id                uuid        primary key default gen_random_uuid(),
  event_type        text        not null
                                check (event_type in ('IN', 'MOVE', 'OUT', 'OUT PREPARE', 'RE', 'THROW', 'ARCHIVE')),
  ref_trx_id        uuid        references public.trx_current (id) on delete set null,
  ref_relocation_id uuid        references public.item_relocations (id) on delete set null,
  week_ending       date        not null,
  payload           jsonb       not null default '{}'::jsonb,
  occurred_at       timestamptz not null default now(),
  created_by        uuid        references public.profiles (id) on delete set null,
  archived_at       timestamptz
);

create index idx_log_week_ending on public.log_entry (week_ending);
create index idx_log_event_type on public.log_entry (event_type);
create index idx_log_occurred_at on public.log_entry (occurred_at desc);
create index idx_log_archived on public.log_entry (archived_at) where archived_at is null;
create index idx_log_entry_in_unique
  on public.log_entry (upper(trim(coalesce(payload ->> 'unique_code', ''))))
  where event_type = 'IN';

-- ============================================================
-- HELPER FUNCTIONS & TRIGGERS
-- ============================================================

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create function public.current_user_id()
returns uuid
language sql
stable
set search_path = public
as $$
  select nullif(current_setting('app.current_user_id', true), '')::uuid;
$$;

create function public.current_week_ending()
returns date
language sql
stable
set search_path = public
as $$
  select date_trunc('week', current_date)::date + 5;
$$;

create function public.is_approved()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = public.current_user_id() and p.approved = true
  );
$$;

create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = public.current_user_id()
      and p.approved = true
      and p.role in ('admin', 'super-admin')
  );
$$;

create function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = public.current_user_id()
      and p.approved = true
      and p.role = 'super-admin'
  );
$$;

create function public.is_parts_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = public.current_user_id()
      and p.approved = true
      and p.role in ('admin', 'admin-pc', 'super-admin')
  );
$$;

create function public.locator_occupancy(p_locator_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_total integer;
begin
  select coalesce(sum(i.qty), 0)::integer into v_total
  from public.items i
  where i.locator_id = p_locator_id
    and i.deleted_at is null
    and i.status = 'in_storage';

  return v_total;
end;
$$;

create function public.enforce_item_capacity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_max_capacity integer;
  v_used integer;
begin
  if new.deleted_at is not null
     or new.status <> 'in_storage'
     or coalesce(new.qty, 0) <= 0 then
    return new;
  end if;

  select l.max_capacity into v_max_capacity
  from public.locators l
  where l.id = new.locator_id;

  if v_max_capacity is null then
    return new;
  end if;

  select coalesce(sum(i.qty), 0)::integer into v_used
  from public.items i
  where i.locator_id = new.locator_id
    and i.deleted_at is null
    and i.status = 'in_storage'
    and (tg_op = 'INSERT' or i.id <> new.id);

  if v_used + new.qty > v_max_capacity then
    raise exception 'Target locator is at full capacity';
  end if;

  return new;
end;
$$;

create function public.guard_profile_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.id = public.current_user_id()
     and (new.role is distinct from old.role
          or new.approved is distinct from old.approved
          or new.nik is distinct from old.nik) then
    raise exception 'You cannot change your own role, approval, or NIK';
  end if;
  return new;
end;
$$;

create function public.set_item_attribution()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select p.nik, p.name into new.user_nik, new.user_name
  from public.profiles p where p.id = public.current_user_id();

  if new.user_nik is null then
    raise exception 'User profile not found. Make sure you are logged in.';
  end if;

  return new;
end;
$$;

create function public.stamp_attribution()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.current_user_id() is not null then
    if tg_table_name <> 'scan_pending' then
      select p.nik, p.name into new.user_nik, new.user_name
      from public.profiles p where p.id = public.current_user_id();
    end if;
    new.created_by := public.current_user_id();
  end if;
  return new;
end;
$$;

create trigger locators_updated_at
  before update on public.locators
  for each row execute function public.set_updated_at();

create trigger items_updated_at
  before update on public.items
  for each row execute function public.set_updated_at();

create trigger parts_master_updated_at
  before update on public.parts_master
  for each row execute function public.set_updated_at();

create trigger scan_pending_updated_at
  before update on public.scan_pending
  for each row execute function public.set_updated_at();

create trigger items_capacity
  before insert or update on public.items
  for each row execute function public.enforce_item_capacity();

create trigger items_attribution
  before insert on public.items
  for each row execute function public.set_item_attribution();

create trigger profiles_guard_update
  before update on public.profiles
  for each row execute function public.guard_profile_update();

create trigger scan_pending_attribution
  before insert on public.scan_pending
  for each row execute function public.stamp_attribution();

create trigger relocation_attribution
  before insert on public.item_relocations
  for each row execute function public.stamp_attribution();

-- ============================================================
-- MD DATE HELPERS (MMYY manufacture month, 3-month expiry)
-- ============================================================

create function public.get_item_md_date(p_item_name text, p_md_date date)
returns date
language sql
stable
set search_path = public
as $$
  select coalesce(
    p_md_date,
    case
      when substring(trim(coalesce(p_item_name, '')) from '(?:^|\s)((?:0[1-9]|1[0-2])\d{2})$') is null
        then null
      else to_date(
        '20'
        || substring(substring(trim(p_item_name) from '(?:^|\s)((?:0[1-9]|1[0-2])\d{2})$') from 3 for 2)
        || substring(substring(trim(p_item_name) from '(?:^|\s)((?:0[1-9]|1[0-2])\d{2})$') from 1 for 2)
        || '01',
        'YYYYMMDD'
      )
    end
  );
$$;

create function public.get_item_md_expiry_date(p_item_name text, p_md_date date)
returns date
language sql
stable
set search_path = public
as $$
  select (date_trunc('month', public.get_item_md_date(p_item_name, p_md_date)) + interval '3 months')::date;
$$;

-- ============================================================
-- AUTH & API FUNCTIONS
-- ============================================================

create function public.login(p_email text, p_password text)
returns table (
  user_id  uuid,
  name     text,
  nik      text,
  role     text,
  approved boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
begin
  select u.id into v_user_id
  from public.users u
  where u.email = lower(trim(p_email))
    and u.password_hash = crypt(p_password, u.password_hash);

  if v_user_id is null then
    raise exception 'Invalid email or password';
  end if;

  perform set_config('app.current_user_id', v_user_id::text, false);

  return query
    select p.id, p.name, p.nik, p.role, p.approved
    from public.profiles p
    where p.id = v_user_id;
end;
$$;

create function public.register(
  p_email    text,
  p_password text,
  p_name     text,
  p_nik      text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
begin
  insert into public.users (email, password_hash)
  values (lower(trim(p_email)), crypt(p_password, gen_salt('bf')))
  returning id into v_user_id;

  insert into public.profiles (id, name, nik, role, approved)
  values (v_user_id, p_name, p_nik, 'staff', false);

  return v_user_id;
end;
$$;

create function public.api_get_credentials(p_nik text)
returns table (
  user_id              uuid,
  email                text,
  password_hash        text,
  name                 text,
  nik                  text,
  role                 text,
  approved             boolean,
  must_change_password boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    u.id,
    u.email,
    u.password_hash,
    p.name,
    p.nik,
    p.role,
    p.approved,
    p.must_change_password
  from public.users u
  join public.profiles p on p.id = u.id
  where lower(p.nik) = lower(trim(p_nik))
  limit 1;
$$;

create function public.api_set_password_hash(p_user_id uuid, p_hash text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.users
     set password_hash = p_hash
   where id = p_user_id;
$$;

create function public.api_register_user(
  p_email         text,
  p_password_hash text,
  p_name          text,
  p_nik           text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
begin
  insert into public.users (email, password_hash)
  values (lower(trim(p_email)), p_password_hash)
  returning id into v_user_id;

  insert into public.profiles (id, name, nik, role, approved)
  values (v_user_id, trim(p_name), trim(p_nik), 'staff', false);

  return v_user_id;
end;
$$;

create function public.api_reset_password(p_user_id uuid, p_hash text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.users
     set password_hash = p_hash
   where id = p_user_id;

  update public.profiles
     set must_change_password = true
   where id = p_user_id;
end;
$$;

create function public.api_write_audit_log(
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

-- ============================================================
-- ADMIN RPCs
-- ============================================================

create function public.admin_set_user(user_id uuid, approved boolean, role text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  target_role text;
  target_ok   boolean;
  admin_count integer;
  super_count integer;
begin
  if not public.is_admin() then
    raise exception 'Not authorized to modify users';
  end if;

  if user_id = public.current_user_id() then
    raise exception 'Super admin cannot modify their own account';
  end if;

  if role not in ('staff', 'admin', 'user-desktop', 'admin-pc', 'super-admin') then
    raise exception 'Invalid role';
  end if;

  select p.role, p.approved into target_role, target_ok
  from public.profiles p where p.id = user_id;

  if not found then
    raise exception 'User not found';
  end if;

  if target_role = 'super-admin' and target_ok and (role <> 'super-admin' or approved = false) then
    select count(*) into super_count
    from public.profiles p where p.role = 'super-admin' and p.approved = true;

    if super_count <= 1 then
      raise exception 'Cannot remove the last super admin';
    end if;
  end if;

  if target_role = 'admin' and target_ok and (role <> 'admin' or approved = false) then
    select count(*) into admin_count
    from public.profiles p where p.role = 'admin' and p.approved = true;

    if admin_count <= 1 then
      raise exception 'Cannot remove the last admin';
    end if;
  end if;

  update public.profiles p
     set approved = $2, role = $3
   where p.id = $1;
end;
$$;

create function public.admin_set_comp_code(
  target_user_id uuid,
  p_comp_code    text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_code text;
begin
  if not public.is_super_admin() then
    raise exception 'Access denied: super-admin role required';
  end if;

  select p.role into v_role
  from public.profiles p
  where p.id = target_user_id
  for update;

  if not found then
    raise exception 'User not found';
  end if;

  if v_role not in ('super-admin', 'admin', 'admin-pc') then
    raise exception 'Comp code can only be set for super-admin, admin, or admin-pc accounts';
  end if;

  v_code := upper(regexp_replace(coalesce(p_comp_code, ''), '[^A-Za-z0-9-]', '', 'g'));
  if v_code = '' or v_code !~ '[A-Z0-9]' then
    v_code := null;
  else
    v_code := lpad(right(v_code, 6), 6, '0');
  end if;

  update public.profiles
     set comp_code = v_code
   where id = target_user_id;

  return v_code;
end;
$$;

create function public.admin_delete_user(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  target_role text;
  target_ok   boolean;
  admin_count integer;
  super_count integer;
begin
  if not public.is_admin() then
    raise exception 'Not authorized to delete users';
  end if;

  if target_user_id = public.current_user_id() then
    raise exception 'Super admin cannot delete their own account';
  end if;

  select p.role, p.approved into target_role, target_ok
  from public.profiles p where p.id = target_user_id;

  if not found then
    raise exception 'User not found in the database';
  end if;

  if target_role = 'super-admin' and target_ok then
    select count(*) into super_count
    from public.profiles p where p.role = 'super-admin' and p.approved = true;

    if super_count <= 1 then
      raise exception 'Cannot delete the last super admin';
    end if;
  end if;

  if target_role = 'admin' and target_ok then
    select count(*) into admin_count
    from public.profiles p where p.role = 'admin' and p.approved = true;

    if admin_count <= 1 then
      raise exception 'Cannot delete the last active admin';
    end if;
  end if;

  delete from public.users where id = target_user_id;
end;
$$;

create function public.admin_delete_locator(locator_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can delete locators';
  end if;

  update public.items i
     set deleted_at = now(), updated_at = now()
   where i.locator_id = $1 and i.deleted_at is null;

  update public.locators l
     set deleted_at = now(), updated_at = now()
   where l.id = $1 and l.deleted_at is null;
end;
$$;

create function public.set_locator_capacity(
  p_locator_id   uuid,
  p_max_capacity integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can set locator capacity';
  end if;

  if p_max_capacity is null or p_max_capacity <= 0 then
    raise exception 'Capacity must be greater than zero';
  end if;

  update public.locators
     set max_capacity = p_max_capacity,
         updated_at = now()
   where id = p_locator_id
     and deleted_at is null;

  if not found then
    raise exception 'Locator not found or inactive';
  end if;
end;
$$;

-- ============================================================
-- OPERATIONAL & REPORTING RPCs
-- ============================================================

create function public.get_locator_summary()
returns table (
  id                 uuid,
  code               text,
  description        text,
  item_count         bigint,
  total_qty          bigint,
  last_item_name     text,
  last_updated       timestamptz,
  expired_count      bigint,
  manual_count       bigint,
  max_capacity       integer,
  used_capacity      bigint,
  available_capacity bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select
    l.id,
    l.code,
    l.description,
    count(i.id)             as item_count,
    coalesce(sum(i.qty), 0) as total_qty,
    (
      select i2.item_name
      from public.items i2
      where i2.locator_id = l.id and i2.deleted_at is null
      order by i2.created_at desc
      limit 1
    )                       as last_item_name,
    greatest(l.updated_at, max(i.updated_at)) as last_updated,
    count(i.id) filter (
      where i.status = 'in_storage'
        and public.get_item_md_expiry_date(i.item_name, i.md_date) <= current_date
    )                       as expired_count,
    count(i.id) filter (
      where i.status = 'in_storage'
        and (
          i.is_manual
          or upper(coalesce(i.unique_id, '')) like 'MANUAL-%'
          or upper(coalesce(i.unique_id, '')) like '%-VACUM%'
          or lower(i.item_name) like '%manual%'
        )
    )                       as manual_count,
    l.max_capacity,
    coalesce(sum(i.qty) filter (where i.status = 'in_storage'), 0) as used_capacity,
    (l.max_capacity - coalesce(sum(i.qty) filter (where i.status = 'in_storage'), 0)) as available_capacity
  from public.locators l
  left join public.items i
    on i.locator_id = l.id and i.deleted_at is null
  where public.is_approved()
    and l.deleted_at is null
  group by l.id
  order by greatest(l.updated_at, max(i.updated_at)) desc nulls last;
$$;

create function public.get_inventory_listing()
returns table (
  id          uuid,
  locator     text,
  part        text,
  description text,
  qty         integer,
  keterangan  text,
  unique_code text,
  md_date     date,
  is_manual   boolean,
  created_at  timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  with active_uniques as (
    select distinct upper(trim(i.unique_id)) as unique_code
    from public.items i
    where i.deleted_at is null
      and upper(coalesce(i.keterangan, '')) not in ('OUT', 'THROW')
      and nullif(trim(coalesce(i.unique_id, '')), '') is not null
  ),
  first_in as (
    select
      upper(trim(coalesce(le.payload ->> 'unique_code', ''))) as unique_code,
      min(le.occurred_at) as occurred_at
    from public.log_entry le
    join active_uniques au
      on au.unique_code = upper(trim(coalesce(le.payload ->> 'unique_code', '')))
    where le.event_type = 'IN'
    group by upper(trim(coalesce(le.payload ->> 'unique_code', '')))
  )
  select
    i.id,
    l.code,
    i.item_name,
    coalesce(nullif(trim(pm.description), ''), 'na'),
    i.qty,
    i.keterangan,
    i.unique_id,
    i.md_date,
    i.is_manual,
    coalesce(fi.occurred_at, i.created_at) as created_at
  from public.items i
  left join public.locators l on l.id = i.locator_id
  left join public.parts_master pm on pm.part = i.item_name
  left join first_in fi on fi.unique_code = upper(trim(i.unique_id))
  where public.is_approved()
    and i.deleted_at is null
    and upper(coalesce(i.keterangan, '')) not in ('OUT', 'THROW')
  order by coalesce(fi.occurred_at, i.created_at) asc;
$$;

create function public.find_active_item_by_unique(p_unique text)
returns table (
  source       text,
  item_id      uuid,
  locator_id   uuid,
  locator_code text,
  item_name    text,
  qty          integer,
  unique_code  text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_unique text := upper(trim(coalesce(p_unique, '')));
begin
  if not public.is_approved() then
    raise exception 'Access denied: account not approved';
  end if;
  if v_unique = '' then
    return;
  end if;

  return query
  select
    'items'::text,
    i.id,
    i.locator_id,
    l.code,
    i.item_name,
    i.qty,
    i.unique_id
  from public.items i
  join public.locators l on l.id = i.locator_id and l.deleted_at is null
  where i.deleted_at is null
    and i.status = 'in_storage'
    and i.qty > 0
    and upper(coalesce(i.unique_id, '')) = v_unique
  order by i.updated_at desc, i.created_at desc
  limit 1;
  if found then return; end if;

  return query
  with latest as (
    select t.part, t.qty, t.locator
    from public.trx_current t
    where upper(coalesce(t.unique_code, '')) = v_unique
    order by t.occurred_at desc, t.created_at desc
    limit 1
  ), matched as (
    select
      i.id as item_id,
      i.locator_id,
      coalesce(l.code, upper(trim(lt.locator))) as locator_code,
      coalesce(i.item_name, lt.part) as item_name,
      coalesce(i.qty, lt.qty) as qty
    from latest lt
    left join public.locators l
      on l.code = upper(trim(lt.locator)) and l.deleted_at is null
    left join public.items i
      on i.locator_id = l.id
     and i.deleted_at is null
     and i.status = 'in_storage'
     and i.qty > 0
     and upper(i.item_name) = upper(coalesce(lt.part, ''))
    order by i.updated_at desc, i.created_at desc
    limit 1
  )
  select 'trx_current'::text, m.item_id, m.locator_id, m.locator_code, m.item_name, m.qty, v_unique
  from matched m;
  if found then return; end if;

  return query
  with latest as (
    select le.payload
    from public.log_entry le
    where upper(coalesce(le.payload ->> 'unique_code', '')) = v_unique
    order by le.occurred_at desc, le.id desc
    limit 1
  ), matched as (
    select
      i.id as item_id,
      i.locator_id,
      coalesce(l.code, upper(coalesce(lt.payload ->> 'locator', ''))) as locator_code,
      coalesce(i.item_name, lt.payload ->> 'part') as item_name,
      coalesce(i.qty, (lt.payload ->> 'qty')::integer) as qty
    from latest lt
    left join public.locators l
      on l.code = upper(coalesce(lt.payload ->> 'locator', '')) and l.deleted_at is null
    left join public.items i
      on i.locator_id = l.id
     and i.deleted_at is null
     and i.status = 'in_storage'
     and i.qty > 0
     and upper(i.item_name) = upper(coalesce(lt.payload ->> 'part', ''))
    order by i.updated_at desc, i.created_at desc
    limit 1
  )
  select 'log_entry'::text, m.item_id, m.locator_id, m.locator_code, m.item_name, m.qty, v_unique
  from matched m;
end;
$$;

create function public.scan_item(
  p_locator_id uuid,
  p_item_name  text,
  p_qty        integer,
  p_md_date    date default null,
  p_unique     text default null
)
returns public.items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_to_locator public.locators%rowtype;
  v_existing   public.items%rowtype;
  v_result     public.items%rowtype;
  v_used       integer;
  v_unique     text := upper(trim(coalesce(p_unique, '')));
begin
  if not public.is_approved() then
    raise exception 'Access denied: account not approved';
  end if;

  if p_qty is null or p_qty <= 0 then
    raise exception 'Scan quantity must be greater than zero';
  end if;

  select * into v_to_locator
  from public.locators
  where id = p_locator_id and deleted_at is null
  for update;

  if not found then
    raise exception 'Target locator not found or inactive';
  end if;

  if v_unique <> '' then
    perform 1 from public.find_active_item_by_unique(v_unique);
    if found then
      raise exception 'Unique code already scanned';
    end if;
  end if;

  v_used := public.locator_occupancy(p_locator_id);
  if v_used + p_qty > v_to_locator.max_capacity then
    raise exception 'Target locator is at full capacity';
  end if;

  select * into v_existing
  from public.items
  where locator_id = p_locator_id
    and item_name = p_item_name
    and deleted_at is null
    and status = 'in_storage'
  for update;

  if found then
    update public.items
    set qty = v_existing.qty + p_qty,
        updated_at = now()
    where id = v_existing.id
    returning * into v_result;
  else
    insert into public.items (
      locator_id, item_name, qty, unique_id, is_manual, md_date, keterangan
    ) values (
      p_locator_id, p_item_name, p_qty, nullif(v_unique, ''), false, p_md_date, null
    )
    returning * into v_result;
  end if;

  insert into public.log_entry (
    event_type, week_ending, payload, occurred_at, created_by
  ) values (
    'IN',
    public.current_week_ending(),
    jsonb_build_object(
      'part', p_item_name,
      'qty', p_qty,
      'unique_code', nullif(v_unique, ''),
      'locator', v_to_locator.code
    ),
    now(),
    public.current_user_id()
  );

  return v_result;
end;
$$;

create function public.create_manual_item(
  p_locator_id uuid,
  p_item_name  text,
  p_qty        integer,
  p_md_date    date default null
)
returns public.items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_to_locator public.locators%rowtype;
  v_result     public.items%rowtype;
  v_used       integer;
begin
  if not public.is_approved() then
    raise exception 'Access denied: account not approved';
  end if;

  if p_qty is null or p_qty <= 0 then
    raise exception 'Quantity must be greater than zero';
  end if;

  select * into v_to_locator
  from public.locators
  where id = p_locator_id and deleted_at is null
  for update;

  if not found then
    raise exception 'Target locator not found or inactive';
  end if;

  v_used := public.locator_occupancy(p_locator_id);
  if v_used + p_qty > v_to_locator.max_capacity then
    raise exception 'Target locator is at full capacity';
  end if;

  insert into public.items (
    locator_id, item_name, qty, unique_id, is_manual, md_date
  ) values (
    p_locator_id, p_item_name, p_qty, null, true, p_md_date
  )
  returning * into v_result;

  insert into public.log_entry (
    event_type, week_ending, payload, occurred_at, created_by
  ) values (
    'IN',
    public.current_week_ending(),
    jsonb_build_object(
      'part', p_item_name,
      'qty', p_qty,
      'unique_code', null,
      'locator', v_to_locator.code
    ),
    now(),
    public.current_user_id()
  );

  return v_result;
end;
$$;

create function public.relocate_item(
  p_item_id       uuid,
  p_to_locator_id uuid,
  p_qty           integer,
  p_note          text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item          record;
  v_to_locator    record;
  v_dest_item     record;
  v_from_code     text;
  v_move_note     text;
  v_used          integer;
  v_user_nik      text;
  v_user_name     text;
  v_relocation_id uuid;
begin
  if not public.is_approved() then
    raise exception 'Access denied: account not approved';
  end if;

  select p.nik, p.name into v_user_nik, v_user_name
  from public.profiles p where p.id = public.current_user_id();

  select * into v_to_locator
  from public.locators
  where id = p_to_locator_id and deleted_at is null
  for update;

  if not found then
    raise exception 'Target locator not found or inactive';
  end if;

  select * into v_item
  from public.items
  where id = p_item_id and deleted_at is null and status = 'in_storage'
  for update;

  if not found then
    raise exception 'Source item not found or inactive';
  end if;

  if v_item.locator_id = p_to_locator_id then
    raise exception 'Target locator is the same as the source locator';
  end if;

  if p_qty <= 0 or p_qty > v_item.qty then
    raise exception 'Invalid move quantity (available: %)', v_item.qty;
  end if;

  v_used := public.locator_occupancy(p_to_locator_id);
  if v_used + p_qty > v_to_locator.max_capacity then
    raise exception 'Target locator is at full capacity';
  end if;

  select l.code into v_from_code
  from public.locators l
  where l.id = v_item.locator_id;

  v_move_note := 'Moved from ' || coalesce(v_from_code, '-') || ' to ' || v_to_locator.code;

  insert into public.item_relocations (
    item_id, from_locator_id, to_locator_id, item_name, unique_id, qty,
    user_nik, user_name, note
  ) values (
    v_item.id, v_item.locator_id, p_to_locator_id, v_item.item_name, v_item.unique_id,
    p_qty, v_user_nik, v_user_name, coalesce(nullif(trim(p_note), ''), v_move_note)
  )
  returning id into v_relocation_id;

  insert into public.log_entry (
    event_type, ref_relocation_id, week_ending, payload, occurred_at, created_by
  ) values (
    'MOVE',
    v_relocation_id,
    public.current_week_ending(),
    jsonb_build_object(
      'part', v_item.item_name,
      'qty', p_qty,
      'unique_code', v_item.unique_id,
      'locator', v_from_code,
      'to_locator', v_to_locator.code
    ),
    now(),
    public.current_user_id()
  );

  if p_qty = v_item.qty then
    update public.items
    set locator_id = p_to_locator_id,
        keterangan = v_move_note,
        updated_at = now()
    where id = v_item.id;
  else
    update public.items
    set qty = v_item.qty - p_qty,
        updated_at = now()
    where id = v_item.id;

    select * into v_dest_item
    from public.items
    where locator_id = p_to_locator_id
      and item_name = v_item.item_name
      and deleted_at is null
      and status = 'in_storage'
    for update;

    if found then
      update public.items
      set qty = v_dest_item.qty + p_qty,
          keterangan = v_move_note,
          updated_at = now()
      where id = v_dest_item.id;
    else
      insert into public.items (
        locator_id, item_name, qty, unique_id, is_manual, md_date,
        user_nik, user_name, status, keterangan, created_at
      ) values (
        p_to_locator_id, v_item.item_name, p_qty, null, v_item.is_manual, v_item.md_date,
        v_user_nik, v_user_name, 'in_storage', v_move_note, v_item.created_at
      );
    end if;
  end if;
end;
$$;

create function public.create_scan_pending(
  p_locator       text,
  p_part          text,
  p_qty           integer,
  p_unique_code   text,
  p_locator_id    uuid default null,
  p_description   text default null,
  p_mode          text default null,
  p_parse_version text default 'canonical',
  p_label_id      uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_locator       text;
  v_part          text;
  v_unique_code   text;
  v_locator_id    uuid := p_locator_id;
  v_parse_version text;
  v_id            uuid;
begin
  if not public.is_approved() then
    raise exception 'Access denied: account not approved';
  end if;

  v_locator := upper(trim(coalesce(p_locator, '')));
  if v_locator in ('NA', 'N-OUT', '#OUT.', 'OUT.') then
    v_locator := 'OUT';
  end if;
  v_locator := rtrim(ltrim(v_locator, '#'), '.');
  if v_locator = '' then
    raise exception 'Scan locator is required';
  end if;

  v_part := upper(trim(coalesce(p_part, '')));
  if v_part = '' then
    raise exception 'Invalid scanned part';
  end if;

  v_unique_code := trim(coalesce(p_unique_code, ''));
  if v_unique_code = '' then
    raise exception 'Invalid scanned unique code';
  end if;

  if p_qty is null or p_qty <= 0 then
    raise exception 'Scan quantity must be greater than zero';
  end if;

  v_parse_version := case when p_parse_version = 'legacy' then 'legacy' else 'canonical' end;

  insert into public.parts_master (part, description)
  values (v_part, coalesce(nullif(trim(p_description), ''), 'na'))
  on conflict (part) do nothing;

  if v_locator_id is null then
    select id into v_locator_id
    from public.locators
    where code = v_locator and deleted_at is null
    limit 1;
  end if;

  select id into v_id
  from public.scan_pending
  where unique_code = v_unique_code
    and status = 'pending'
    and (created_by = public.current_user_id() or public.is_admin())
  limit 1;

  if v_id is not null then
    update public.scan_pending
       set locator_code = v_locator,
           locator_id = v_locator_id,
           part = v_part,
           description = coalesce(nullif(trim(p_description), ''), 'na'),
           qty = p_qty,
           mode = nullif(trim(coalesce(p_mode, '')), ''),
           parse_version = v_parse_version,
           label_id = p_label_id,
           error = null,
           updated_at = now()
     where id = v_id
       and (created_by = public.current_user_id() or public.is_admin());
    return v_id;
  end if;

  insert into public.scan_pending (
    locator_code, locator_id, part, description, qty, unique_code,
    mode, parse_version, label_id, status, created_by
  )
  values (
    v_locator, v_locator_id, v_part,
    coalesce(nullif(trim(p_description), ''), 'na'), p_qty, v_unique_code,
    nullif(trim(coalesce(p_mode, '')), ''), v_parse_version, p_label_id,
    'pending', public.current_user_id()
  )
  returning id into v_id;

  return v_id;
end;
$$;

create function public.submit_scan(p_pending_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pending           public.scan_pending%rowtype;
  v_trx_id            uuid;
  v_occurred          timestamptz := now();
  v_raw_locator       text;
  v_locator           text;
  v_event_type        text;
  v_source_locator_id uuid;
  v_remaining         integer;
  v_item              record;
  v_user_nik          text;
  v_user_name         text;
begin
  if not public.is_approved() then
    raise exception 'Access denied: account not approved';
  end if;

  select * into v_pending
  from public.scan_pending
  where id = p_pending_id and status = 'pending'
  for update;

  if not found then
    raise exception 'Scan queue entry not found or already processed';
  end if;

  v_raw_locator := upper(trim(coalesce(v_pending.locator_code, '')));

  if upper(coalesce(v_pending.mode, '')) in ('K', 'RETURN') or v_raw_locator = 'RETURN' then
    raise exception 'RETURN flow has been removed';
  end if;

  v_locator := v_raw_locator;
  if v_locator = 'OUT PREPARE' then
    v_locator := 'OUT';
    v_event_type := 'OUT PREPARE';
  elsif v_locator = 'OUT' then
    v_event_type := 'OUT';
  else
    v_event_type := 'IN';
  end if;

  insert into public.trx_current (
    part, qty, unique_code, locator, mode, label_id, occurred_at, created_by
  )
  values (
    v_pending.part, v_pending.qty, v_pending.unique_code, v_locator,
    v_pending.mode, v_pending.label_id, v_occurred, public.current_user_id()
  )
  returning id into v_trx_id;

  if v_event_type in ('OUT', 'OUT PREPARE') then
    select p.nik, p.name into v_user_nik, v_user_name
    from public.profiles p where p.id = public.current_user_id();

    if v_user_nik is null then
      raise exception 'User profile not found';
    end if;

    v_source_locator_id := v_pending.locator_id;
    if v_source_locator_id is null then
      select i.locator_id into v_source_locator_id
      from public.items i
      where i.item_name = v_pending.part
        and i.deleted_at is null
        and i.status = 'in_storage'
        and i.qty > 0
      order by i.md_date asc nulls last, i.created_at asc
      limit 1;
    end if;

    if v_source_locator_id is null then
      raise exception 'Insufficient stock for part % in the source locator', v_pending.part;
    end if;

    v_remaining := v_pending.qty;

    for v_item in
      select i.*
      from public.items i
      where i.locator_id = v_source_locator_id
        and i.item_name = v_pending.part
        and i.deleted_at is null
        and i.status = 'in_storage'
        and i.qty > 0
      order by i.md_date asc nulls last, i.created_at asc
      for update
    loop
      exit when v_remaining <= 0;

      if v_remaining >= v_item.qty then
        update public.items
        set qty = 0,
            status = 'dispatched',
            dispatched_at = now(),
            dispatched_by = v_user_nik,
            dispatch_note = coalesce(v_pending.mode, v_event_type),
            keterangan = 'OUT',
            updated_at = now()
        where id = v_item.id;

        v_remaining := v_remaining - v_item.qty;
      else
        update public.items
        set qty = v_item.qty - v_remaining,
            keterangan = 'OUT',
            updated_at = now()
        where id = v_item.id;

        v_remaining := 0;
      end if;
    end loop;

    if v_remaining > 0 then
      raise exception 'Insufficient stock for part % in the source locator', v_pending.part;
    end if;
  end if;

  insert into public.log_entry (event_type, ref_trx_id, week_ending, payload, occurred_at, created_by)
  values (
    v_event_type,
    v_trx_id,
    public.current_week_ending(),
    jsonb_build_object(
      'part', v_pending.part,
      'qty', v_pending.qty,
      'unique_code', v_pending.unique_code,
      'locator', v_locator
    ),
    v_occurred,
    public.current_user_id()
  );

  update public.scan_pending
     set status = 'committed', error = null, updated_at = now()
   where id = p_pending_id;

  return v_trx_id;
end;
$$;

create function public.submit_out_scan(
  p_part       text,
  p_qty        integer,
  p_unique     text default null,
  p_locator_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_part       text := upper(trim(coalesce(p_part, '')));
  v_unique     text := upper(trim(coalesce(p_unique, '')));
  v_locator_id uuid := p_locator_id;
  v_locator    text;
  v_user_nik   text;
  v_user_name  text;
  v_trx_id     uuid;
  v_occurred   timestamptz := now();
  v_remaining  integer;
  v_item       record;
begin
  if not public.is_approved() then
    raise exception 'Access denied: account not approved';
  end if;

  if v_part = '' then
    raise exception 'Invalid scanned part';
  end if;

  if p_qty is null or p_qty <= 0 then
    raise exception 'Scan quantity must be greater than zero';
  end if;

  if v_unique <> '' and exists (
    select 1
    from public.log_entry le
    where le.event_type = 'OUT'
      and upper(coalesce(le.payload ->> 'unique_code', '')) = v_unique
  ) then
    raise exception 'Unique % has already been scanned OUT', v_unique;
  end if;

  if v_locator_id is null and v_unique <> '' then
    select i.locator_id into v_locator_id
    from public.items i
    where i.deleted_at is null
      and i.status = 'in_storage'
      and i.qty > 0
      and upper(coalesce(i.unique_id, '')) = v_unique
    order by i.updated_at desc, i.created_at desc
    limit 1;

    if v_locator_id is null then
      select l.id into v_locator_id
      from public.trx_current t
      join public.locators l
        on l.code = upper(trim(t.locator))
       and l.deleted_at is null
      where upper(coalesce(t.unique_code, '')) = v_unique
      order by t.occurred_at desc, t.created_at desc
      limit 1;
    end if;

    if v_locator_id is null then
      select l.id into v_locator_id
      from public.log_entry le
      join public.locators l
        on l.code = upper(coalesce(le.payload ->> 'locator', ''))
       and l.deleted_at is null
      where upper(coalesce(le.payload ->> 'unique_code', '')) = v_unique
      order by le.occurred_at desc, le.id desc
      limit 1;
    end if;

    if v_locator_id is null then
      raise exception 'Unique % was not found in the inventory. Cannot be saved.', v_unique;
    end if;
  end if;

  if v_locator_id is null then
    select i.locator_id into v_locator_id
    from public.items i
    where i.deleted_at is null
      and i.status = 'in_storage'
      and i.qty > 0
      and i.item_name = v_part
    order by i.md_date asc nulls last, i.created_at asc
    limit 1;

    if v_locator_id is null then
      raise exception 'Part % was not found in the inventory. Cannot be saved.', v_part;
    end if;
  end if;

  select l.code into v_locator
  from public.locators l
  where l.id = v_locator_id and l.deleted_at is null;

  if v_locator is null then
    raise exception 'Source locator not found or inactive';
  end if;

  select p.nik, p.name into v_user_nik, v_user_name
  from public.profiles p
  where p.id = public.current_user_id();

  if v_user_nik is null then
    raise exception 'User profile not found';
  end if;

  v_remaining := p_qty;

  for v_item in
    select i.*
    from public.items i
    where i.locator_id = v_locator_id
      and i.item_name = v_part
      and i.deleted_at is null
      and i.status = 'in_storage'
      and i.qty > 0
    order by i.md_date asc nulls last, i.created_at asc
    for update
  loop
    exit when v_remaining <= 0;

    if v_remaining >= v_item.qty then
      update public.items
      set qty = 0,
          status = 'dispatched',
          dispatched_at = now(),
          dispatched_by = v_user_nik,
          dispatch_note = 'OUT',
          keterangan = 'OUT',
          updated_at = now()
      where id = v_item.id;

      v_remaining := v_remaining - v_item.qty;
    else
      update public.items
      set qty = v_item.qty - v_remaining,
          keterangan = 'OUT',
          updated_at = now()
      where id = v_item.id;

      v_remaining := 0;
    end if;
  end loop;

  if v_remaining > 0 then
    raise exception 'Insufficient stock for part % in locator % (short by %)',
      v_part, v_locator, v_remaining;
  end if;

  insert into public.trx_current (
    part, qty, unique_code, locator, mode, occurred_at, created_by
  ) values (
    v_part, p_qty, nullif(v_unique, ''), v_locator, 'OUT', v_occurred, public.current_user_id()
  )
  returning id into v_trx_id;

  insert into public.log_entry (
    event_type, ref_trx_id, week_ending, payload, occurred_at, created_by
  ) values (
    'OUT',
    v_trx_id,
    public.current_week_ending(),
    jsonb_build_object(
      'part', v_part,
      'qty', p_qty,
      'unique_code', nullif(v_unique, ''),
      'locator', v_locator
    ),
    v_occurred,
    public.current_user_id()
  );

  return v_trx_id;
end;
$$;

create function public.mark_item_throw(
  p_item_id uuid,
  p_note    text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item      public.items%rowtype;
  v_trx_id    uuid;
  v_user_nik  text;
  v_user_name text;
begin
  if not public.is_admin() then
    raise exception 'Only admins can perform THROW';
  end if;

  select p.nik, p.name into v_user_nik, v_user_name
  from public.profiles p where p.id = public.current_user_id();

  select * into v_item
  from public.items
  where id = p_item_id and deleted_at is null
  for update;

  if not found then
    raise exception 'Item not found';
  end if;

  if upper(coalesce(v_item.keterangan, '')) in ('OUT', 'THROW') then
    raise exception 'Item already has OUT or THROW status';
  end if;

  insert into public.parts_master (part, description)
  values (v_item.item_name, 'na')
  on conflict (part) do nothing;

  update public.items
     set keterangan = 'THROW',
         throw_reason = nullif(trim(coalesce(p_note, '')), ''),
         user_nik = coalesce(v_user_nik, user_nik),
         user_name = coalesce(v_user_name, user_name),
         updated_at = now()
   where id = v_item.id;

  insert into public.trx_current (
    part, qty, unique_code, locator, mode, occurred_at, created_by
  )
  values (
    v_item.item_name, v_item.qty, v_item.unique_id, 'THROW', 'THROW', now(), public.current_user_id()
  )
  returning id into v_trx_id;

  insert into public.log_entry (
    event_type, ref_trx_id, week_ending, payload, occurred_at, created_by
  )
  values (
    'THROW',
    v_trx_id,
    public.current_week_ending(),
    jsonb_build_object(
      'part', v_item.item_name,
      'qty', v_item.qty,
      'unique_code', v_item.unique_id,
      'locator', 'THROW',
      'note', p_note,
      'user_nik', v_user_nik,
      'user_name', v_user_name
    ),
    now(),
    public.current_user_id()
  );

  return v_trx_id;
end;
$$;

create function public.create_print_labels(
  p_station_code text,
  p_items        jsonb
)
returns setof public.labels
language plpgsql
security definer
set search_path = public
as $$
declare
  v_station_code text;
  v_batch_id     uuid := gen_random_uuid();
  v_item         jsonb;
  v_part         text;
  v_print_name   text;
  v_qty          integer;
  v_mode         text;
  v_unique_code  text;
  v_payload      text;
  v_label        public.labels;
begin
  if not public.is_approved() then
    raise exception 'Access denied: account not approved';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Invalid label list';
  end if;

  v_station_code := upper(regexp_replace(coalesce(p_station_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if v_station_code = '' then
    raise exception 'Station code is required';
  end if;
  v_station_code := right(lpad(v_station_code, 6, '0'), 6);

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_part := upper(trim(coalesce(v_item->>'part', '')));
    v_print_name := upper(trim(coalesce(v_item->>'print_name', v_item->>'part', '')));
    v_qty := (v_item->>'qty')::integer;
    v_unique_code := upper(trim(coalesce(v_item->>'unique_code', '')));
    v_payload := upper(trim(coalesce(v_item->>'payload', '')));
    v_mode := case when upper(coalesce(v_item->>'mode', 'Normal')) = 'RE' then 'RE' else 'Normal' end;

    if v_part = '' then
      raise exception 'Part is required';
    end if;
    if not exists (select 1 from public.parts_master pm where pm.part = v_part) then
      raise exception 'Part % does not exist in parts_master', v_part;
    end if;
    if v_qty is null or v_qty <= 0 then
      raise exception 'Label quantity must be greater than zero';
    end if;
    if v_unique_code = '' or v_unique_code ~ '\.' or v_unique_code ~ '[[:space:]]' then
      raise exception 'Label unique code is invalid: %', v_unique_code;
    end if;
    if v_unique_code = v_part or v_unique_code = v_print_name then
      raise exception 'Label unique code must be unique per label, not the part number';
    end if;
    if v_payload <> v_print_name || '.' || v_qty::text || '.' || v_unique_code then
      raise exception 'Invalid label payload: expected PRINT_NAME.QTY.UNIQUE';
    end if;

    insert into public.labels (
      unique_code, part, qty, md_date, print_type, recreated_from, created_by,
      payload, mode, station_code, batch_id, print_status, month_label, from_loc, to_loc
    )
    values (
      v_unique_code, v_part, v_qty, null, 'thermal', null, public.current_user_id(),
      v_payload, v_mode, v_station_code, v_batch_id, 'created',
      nullif(trim(coalesce(v_item->>'month_label', '')), ''),
      nullif(trim(coalesce(v_item->>'from_loc', '')), ''),
      nullif(trim(coalesce(v_item->>'to_loc', '')), '')
    )
    returning * into v_label;

    if v_mode = 'RE' then
      insert into public.log_entry (event_type, week_ending, payload, occurred_at, created_by)
      values (
        'RE',
        public.current_week_ending(),
        jsonb_build_object(
          'part', v_part,
          'qty', v_qty,
          'unique_code', v_unique_code,
          'station_code', v_station_code,
          'batch_id', v_batch_id
        ),
        now(),
        public.current_user_id()
      );
    end if;

    return next v_label;
  end loop;
end;
$$;

create function public.update_print_label_status(
  p_batch_id            uuid,
  p_printer_name        text,
  p_failed_unique_codes text[] default array[]::text[]
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_approved() then
    raise exception 'Akses ditolak: akun belum disetujui';
  end if;

  update public.labels
     set print_status = case
           when unique_code = any(coalesce(p_failed_unique_codes, array[]::text[])) then 'failed'
           else 'sent'
         end,
         error_message = case
           when unique_code = any(coalesce(p_failed_unique_codes, array[]::text[])) then 'Gagal dikirim ke printer'
           else null
         end,
         printed_at = case
           when unique_code = any(coalesce(p_failed_unique_codes, array[]::text[])) then null
           else now()
         end,
         printer_name = p_printer_name
   where batch_id = p_batch_id;
end;
$$;

create function public.get_log_rows(p_from date, p_to date)
returns table (
  id       uuid,
  part     text,
  qty      integer,
  "unique" text,
  locator  text,
  "time"   text,
  status   text,
  week     text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    le.id,
    le.payload ->> 'part',
    coalesce((le.payload ->> 'qty')::integer, 0),
    le.payload ->> 'unique_code',
    le.payload ->> 'locator',
    to_char(le.occurred_at at time zone 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI'),
    le.event_type,
    to_char(le.week_ending, 'YYYY-MM-DD')
  from public.log_entry le
  where public.is_approved()
    and (p_from is null or le.week_ending >= p_from)
    and (p_to is null or le.week_ending <= p_to)
  order by le.occurred_at desc;
$$;

create function public.get_monitoring_events(
  p_from date,
  p_to   date
)
returns table (
  operational_date date,
  shift            smallint,
  event_type       text,
  total_qty        bigint,
  total_events     bigint
)
language sql
stable
security definer
set search_path = public
as $$
  with base as (
    select
      le.event_type,
      le.payload,
      (le.occurred_at at time zone 'Asia/Jakarta') as local_ts
    from public.log_entry le
    where public.is_approved()
      and le.event_type in ('IN', 'MOVE', 'OUT', 'OUT PREPARE', 'RE', 'THROW')
  ),
  normalized as (
    select
      case
        when extract(hour from local_ts) < 7 then local_ts::date - 1
        else local_ts::date
      end as operational_date,
      case
        when extract(hour from local_ts) >= 7 and extract(hour from local_ts) < 15 then 1
        when extract(hour from local_ts) >= 15 and extract(hour from local_ts) < 23 then 2
        else 3
      end::smallint as shift,
      case when event_type = 'OUT PREPARE' then 'OUT' else event_type end as event_type,
      coalesce((payload ->> 'qty')::bigint, 0) as qty
    from base
  )
  select
    n.operational_date,
    n.shift,
    n.event_type,
    sum(n.qty)::bigint as total_qty,
    count(*)::bigint   as total_events
  from normalized n
  where n.operational_date between p_from and p_to
  group by n.operational_date, n.shift, n.event_type
  order by n.operational_date asc, n.shift asc, n.event_type asc;
$$;

-- ============================================================
-- ROW LEVEL SECURITY (with InitPlan optimization from 022)
-- ============================================================

alter table public.profiles         enable row level security;
alter table public.locators         enable row level security;
alter table public.parts_master     enable row level security;
alter table public.items            enable row level security;
alter table public.labels           enable row level security;
alter table public.scan_pending     enable row level security;
alter table public.trx_current      enable row level security;
alter table public.item_relocations enable row level security;
alter table public.log_entry        enable row level security;

create policy profiles_select_own on public.profiles
  for select to authenticated using (id = public.current_user_id());

create policy profiles_select_admin on public.profiles
  for select to authenticated using (public.is_admin());

create policy profiles_update_admin on public.profiles
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy profiles_delete_admin on public.profiles
  for delete to authenticated using (public.is_admin());

create policy locators_approved_read on public.locators
  for select to authenticated using ((select public.is_approved()));

create policy locators_staff_insert on public.locators
  for insert to authenticated
  with check (public.is_approved() and not public.is_admin());

create policy locators_approved_update on public.locators
  for update to authenticated
  using (public.is_approved())
  with check (
    public.is_approved()
    and (
      (not public.is_admin() and deleted_at is null)
      or (public.is_admin() and deleted_at is not null)
    )
  );

create policy parts_master_read on public.parts_master
  for select to authenticated using ((select public.is_approved()));

create policy parts_master_admin_write on public.parts_master
  for all to authenticated
  using (public.is_parts_admin())
  with check (public.is_parts_admin());

create policy items_approved_read on public.items
  for select to authenticated using ((select public.is_approved()));

create policy items_staff_insert on public.items
  for insert to authenticated
  with check (public.is_approved() and not public.is_admin());

create policy items_approved_update on public.items
  for update to authenticated
  using (public.is_approved())
  with check (
    public.is_approved()
    and (not public.is_admin() or deleted_at is not null)
  );

create policy labels_read on public.labels
  for select to authenticated using (public.is_approved());

create policy scan_pending_owner on public.scan_pending
  for all to authenticated
  using (created_by = public.current_user_id() or public.is_admin())
  with check (created_by = public.current_user_id() or public.is_admin());

create policy trx_current_read on public.trx_current
  for select to authenticated using (public.is_approved());

create policy relocations_approved_read on public.item_relocations
  for select to authenticated using (public.is_approved());

create policy log_entry_read on public.log_entry
  for select to authenticated using ((select public.is_approved()));

-- ============================================================
-- GRANTS & LEAST-PRIVILEGE HARDENING
-- ============================================================

grant usage on schema public to anon, authenticated, wms_api;
grant authenticated to wms_api;

-- Internal/security tables: wms_api only
revoke all on public.users, public.auth_sessions, public.login_attempts, public.admin_audit_log
  from public, anon, authenticated;
grant select, insert, update, delete on public.auth_sessions to wms_api;
grant select, insert, update, delete on public.login_attempts to wms_api;
grant select on public.admin_audit_log to wms_api;

-- Operational tables
revoke all on public.profiles, public.locators, public.parts_master, public.items,
  public.labels, public.scan_pending, public.trx_current, public.item_relocations, public.log_entry
  from public, anon;

grant select, update on public.profiles to authenticated;
grant select, insert, update on public.locators to authenticated;
grant select, insert, update, delete on public.parts_master to authenticated;
grant select, insert, update on public.items to authenticated;
grant select on public.labels to authenticated;
grant select on public.scan_pending to authenticated;
grant select on public.trx_current to authenticated;
grant select on public.item_relocations to authenticated;
grant select on public.log_entry to authenticated;

-- Revoke all function executes from public/anon first
revoke all on function public.set_updated_at() from public, anon;
revoke all on function public.stamp_attribution() from public, anon;
revoke all on function public.current_user_id() from public, anon;
revoke all on function public.current_week_ending() from public, anon;
revoke all on function public.is_approved() from public, anon;
revoke all on function public.is_admin() from public, anon;
revoke all on function public.is_super_admin() from public, anon;
revoke all on function public.is_parts_admin() from public, anon;
revoke all on function public.locator_occupancy(uuid) from public, anon;
revoke all on function public.get_item_md_date(text, date) from public, anon;
revoke all on function public.get_item_md_expiry_date(text, date) from public, anon;
revoke all on function public.get_locator_summary() from public, anon;
revoke all on function public.get_inventory_listing() from public, anon;
revoke all on function public.find_active_item_by_unique(text) from public, anon;
revoke all on function public.scan_item(uuid, text, integer, date, text) from public, anon;
revoke all on function public.create_manual_item(uuid, text, integer, date) from public, anon;
revoke all on function public.relocate_item(uuid, uuid, integer, text) from public, anon;
revoke all on function public.create_scan_pending(text, text, integer, text, uuid, text, text, text, uuid) from public, anon;
revoke all on function public.submit_scan(uuid) from public, anon;
revoke all on function public.submit_out_scan(text, integer, text, uuid) from public, anon;
revoke all on function public.mark_item_throw(uuid, text) from public, anon;
revoke all on function public.create_print_labels(text, jsonb) from public, anon;
revoke all on function public.update_print_label_status(uuid, text, text[]) from public, anon;
revoke all on function public.get_log_rows(date, date) from public, anon;
revoke all on function public.get_monitoring_events(date, date) from public, anon;
revoke all on function public.admin_set_user(uuid, boolean, text) from public, anon;
revoke all on function public.admin_set_comp_code(uuid, text) from public, anon;
revoke all on function public.admin_delete_user(uuid) from public, anon;
revoke all on function public.admin_delete_locator(uuid) from public, anon;
revoke all on function public.set_locator_capacity(uuid, integer) from public, anon;

-- API-only helpers
revoke all on function public.api_get_credentials(text) from public, anon, authenticated;
revoke all on function public.api_set_password_hash(uuid, text) from public, anon, authenticated;
revoke all on function public.api_register_user(text, text, text, text) from public, anon, authenticated;
revoke all on function public.api_reset_password(uuid, text) from public, anon, authenticated;
revoke all on function public.api_write_audit_log(uuid, text, uuid, jsonb, text) from public, anon, authenticated;

grant execute on function public.api_get_credentials(text) to wms_api;
grant execute on function public.api_set_password_hash(uuid, text) to wms_api;
grant execute on function public.api_register_user(text, text, text, text) to wms_api;
grant execute on function public.api_reset_password(uuid, text) to wms_api;
grant execute on function public.api_write_audit_log(uuid, text, uuid, jsonb, text) to wms_api;

-- Public auth entrypoints
grant execute on function public.login(text, text) to anon, authenticated;
grant execute on function public.register(text, text, text, text) to anon;

-- Authenticated operational functions
grant execute on function public.set_updated_at() to authenticated;
grant execute on function public.stamp_attribution() to authenticated;
grant execute on function public.current_user_id() to authenticated;
grant execute on function public.current_week_ending() to authenticated;
grant execute on function public.is_approved() to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_super_admin() to authenticated;
grant execute on function public.is_parts_admin() to authenticated;
grant execute on function public.locator_occupancy(uuid) to authenticated;
grant execute on function public.get_item_md_date(text, date) to authenticated;
grant execute on function public.get_item_md_expiry_date(text, date) to authenticated;
grant execute on function public.get_locator_summary() to authenticated;
grant execute on function public.get_inventory_listing() to authenticated;
grant execute on function public.find_active_item_by_unique(text) to authenticated;
grant execute on function public.scan_item(uuid, text, integer, date, text) to authenticated;
grant execute on function public.create_manual_item(uuid, text, integer, date) to authenticated;
grant execute on function public.relocate_item(uuid, uuid, integer, text) to authenticated;
grant execute on function public.create_scan_pending(text, text, integer, text, uuid, text, text, text, uuid) to authenticated;
grant execute on function public.submit_scan(uuid) to authenticated;
grant execute on function public.submit_out_scan(text, integer, text, uuid) to authenticated;
grant execute on function public.mark_item_throw(uuid, text) to authenticated;
grant execute on function public.create_print_labels(text, jsonb) to authenticated;
grant execute on function public.update_print_label_status(uuid, text, text[]) to authenticated;
grant execute on function public.get_log_rows(date, date) to authenticated;
grant execute on function public.get_monitoring_events(date, date) to authenticated;
grant execute on function public.admin_set_user(uuid, boolean, text) to authenticated;
grant execute on function public.admin_set_comp_code(uuid, text) to authenticated;
grant execute on function public.admin_delete_user(uuid) to authenticated;
grant execute on function public.admin_delete_locator(uuid) to authenticated;
grant execute on function public.set_locator_capacity(uuid, integer) to authenticated;

-- ============================================================
-- SEEDS (default BOM parts & accounts)
-- ============================================================

insert into public.parts_master (part, description, qty)
values
  ('HCW15-JA10', 'Housing Compressor JA10', 500),
  ('HFV90-4399T', 'Valve Housing 4399T', 500),
  ('HBV03-RA10', 'Valve Body RA10', 500),
  ('HCN92-4B10', 'Connector Nut 4B10', 500),
  ('HCK68-4B10', 'Collar Kit 4B10', 500),
  ('BRG11024', 'Bearing Set 11024', 500),
  ('HGR09-MA10', 'Gear Ring MA10', 500),
  ('GJL61-RA10', 'Joint Lever RA10', 500),
  ('Bukti', 'Database Connect', 505)
on conflict (part) do nothing;

do '
declare
  v_seed    record;
  v_user_id uuid;
begin
  for v_seed in
    select *
    from (values
      ('superadmin@warehouse.local', 'superadmin123', 'SuperAdmin', 'SUPERADMIN', 'super-admin'),
      ('admin@warehouse.local',      'admin123',      'Admin',      'ADMIN',      'admin'),
      ('user@warehouse.local',       'user123',       'User',       'USER',       'staff')
    ) as t(email, password, name, nik, role)
  loop
    select id into v_user_id from public.users where email = v_seed.email;

    if v_user_id is null then
      insert into public.users (email, password_hash)
      values (lower(v_seed.email), crypt(v_seed.password, gen_salt('bf')))
      returning id into v_user_id;
    else
      update public.users
         set password_hash = crypt(v_seed.password, gen_salt('bf'))
       where id = v_user_id;
    end if;

    delete from public.profiles
    where nik = v_seed.nik and id <> v_user_id;

    insert into public.profiles (id, name, nik, role, approved)
    values (v_user_id, v_seed.name, v_seed.nik, v_seed.role, true)
    on conflict (id) do update
      set name = excluded.name,
          nik = excluded.nik,
          role = excluded.role,
          approved = excluded.approved;
  end loop;
end ';
