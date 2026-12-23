-- ============================================================
-- Rollback B1: kembalikan policy SELECT ke evaluasi per baris
-- Target: PostgreSQL (jalankan sebagai owner tabel: postgres)
-- ============================================================

begin;

alter policy items_approved_read on public.items
  using (public.is_approved());

alter policy log_entry_read on public.log_entry
  using (public.is_approved());

alter policy locators_approved_read on public.locators
  using (public.is_approved());

alter policy parts_master_read on public.parts_master
  using (public.is_approved());

commit;
