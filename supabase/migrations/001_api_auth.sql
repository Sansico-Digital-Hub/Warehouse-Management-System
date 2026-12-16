-- ============================================================
-- 001_api_auth.sql  (MERGED INTO 000_main_query.sql)
-- Kept for reference only. The fresh-install script is now
-- 000_main_query.sql, which already includes this file.
-- ============================================================

create extension if not exists "pgcrypto";

-- ─── profiles: forced password change ────────────────────────
alter table public.profiles
  add column if not exists must_change_password boolean not null default false;

-- ─── auth_sessions: refresh tokens (hashed) ──────────────────
create table if not exists public.auth_sessions (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null references public.users(id) on delete cascade,
  token_hash  text        not null unique,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  revoked_at  timestamptz,
  user_agent  text,
  ip          inet
);

create index if not exists idx_auth_sessions_user
  on public.auth_sessions (user_id)
  where revoked_at is null;

create index if not exists idx_auth_sessions_expiry
  on public.auth_sessions (expires_at)
  where revoked_at is null;

-- ─── login_attempts: server-side rate limiting ───────────────
create table if not exists public.login_attempts (
  id          uuid        primary key default gen_random_uuid(),
  identifier  text        not null,
  succeeded   boolean     not null default false,
  created_at  timestamptz not null default now()
);

create index if not exists idx_login_attempts_lookup
  on public.login_attempts (identifier, created_at desc);

-- ─── API credential lookup (owner privileges, bypass RLS) ────
create or replace function public.api_get_credentials(p_nik text)
returns table (
  user_id               uuid,
  email                 text,
  password_hash         text,
  name                  text,
  nik                   text,
  role                  text,
  approved              boolean,
  must_change_password  boolean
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

revoke all on function public.api_get_credentials(text) from public, anon, authenticated;

-- ─── API helpers (owner privileges) ──────────────────────────
create or replace function public.api_set_password_hash(p_user_id uuid, p_hash text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.users
     set password_hash = p_hash
   where id = p_user_id;
$$;

create or replace function public.api_register_user(
  p_email          text,
  p_password_hash  text,
  p_name           text,
  p_nik            text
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

create or replace function public.api_reset_password(p_user_id uuid, p_hash text)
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

revoke all on function public.api_set_password_hash(uuid, text) from public, anon, authenticated;
revoke all on function public.api_register_user(text, text, text, text) from public, anon, authenticated;
revoke all on function public.api_reset_password(uuid, text) from public, anon, authenticated;

-- ─── API database role ───────────────────────────────────────
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'wms_api') then
    create role wms_api login;
  else
    alter role wms_api login;
  end if;
end
$$;

grant authenticated to wms_api;
grant usage on schema public to wms_api;

grant select, insert, update, delete on public.auth_sessions to wms_api;
grant select, insert, update, delete on public.login_attempts to wms_api;

grant execute on function public.api_get_credentials(text) to wms_api;
grant execute on function public.api_set_password_hash(uuid, text) to wms_api;
grant execute on function public.api_register_user(text, text, text, text) to wms_api;
grant execute on function public.api_reset_password(uuid, text) to wms_api;

-- Session/internal tables are not exposed to normal users.
revoke all on public.auth_sessions from public, anon, authenticated;
revoke all on public.login_attempts from public, anon, authenticated;

-- ─── Notes ───────────────────────────────────────────────────
-- Set the API role password outside this migration, e.g.:
--   alter role wms_api password '<strong-password>';
-- Store the matching DATABASE_URL only on the API server.
