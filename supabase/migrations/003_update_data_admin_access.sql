-- ============================================================
-- 003_update_data_admin_access.sql  (MERGED INTO 000_main_query.sql)
-- Kept for reference only. The fresh-install script is now
-- 000_main_query.sql, which already includes this file.
-- ============================================================

create or replace function public.is_parts_admin()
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

revoke all on function public.is_parts_admin() from anon, public;
grant execute on function public.is_parts_admin() to authenticated;

drop policy if exists parts_master_admin_write on public.parts_master;
create policy parts_master_admin_write on public.parts_master
  for all to authenticated
  using (public.is_parts_admin())
  with check (public.is_parts_admin());
