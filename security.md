# Security Review & Plan

> Dokumen audit keamanan terpisah dari `plan.md`. Fokus: kondisi keamanan saat ini,
> keputusan pemilik produk, dan status remediasi.
> Tanggal review awal: 2026-12-11
> Terakhir diselaraskan dengan kode: 2026-12-12

---

## 1. Ringkasan Kondisi Saat Ini

- **Arsitektur aktif di kode:** Frontend React (`src/`) sudah dilepas dari `@supabase/supabase-js` dan terhubung ke **Fastify API (`server/`) + PostgreSQL 16** menggunakan cookie `HttpOnly` + `SameSite=Strict`, query terparameterisasi (`pg`), wrapper transaksi per request (`set local role authenticated` + `app.current_user_id`), dan RLS aktif.
- **SQL Injection: risiko rendah.** Query di API (`server/src/routes/*.ts`) terparameterisasi dan fungsi SQL tidak memakai dynamic SQL (`EXECUTE format`).
- **Yang sudah ditangani:**
  - Sesi `HttpOnly` cookie + refresh token rotasi (`auth_sessions`) menggantikan `localStorage`.
  - Rate limiting login server-side (`login_attempts`).
  - Hashing **Argon2** (dengan migrasi otomatis hash bcrypt legacy saat login).
  - Role matrix backend (`admin-pc` dibatasi hanya ke label/print-log/read parts-master; endpoint admin & operasional dipisah).
  - Security headers + proteksi CSRF berbasis header `Origin` di Fastify (`server/src/index.ts`) dan CSP di `nginx.conf`.
  - Super-admin reset password (`must_change_password`), `force-logout`, dan audit log (`002_api_hardening.sql`).
  - Pembatasan grant tulis langsung tabel ledger/arsip/label/pending di `002_api_hardening.sql`.
- **Risiko terbuka yang masih perlu dituntaskan:**
  1. File secret lama (`.env`, `.env.admin`, `users.json`) masih ter-track di Git sampai `git rm --cached` + rotasi dijalankan.
  2. Eskalasi role `admin` → `super-admin` di `admin_set_user` (`000_main_query.sql`) dan `PATCH /api/profiles/:id` belum dikunci khusus `super-admin`.
  3. Validasi ukuran file unggahan Excel (`xlsx@0.18.5`) dan idempotency/guard transaksi (`plan.md` Fase 1–2) belum selesai.

---

## 2. Keputusan Pemilik Produk (Tercatat)

| Topik | Keputusan | Catatan keamanan |
|---|---|---|
| `.env` / secret | Diamankan saat cutover ke PostgreSQL sendiri | `.gitignore` sudah diaktifkan; tinggal `git rm --cached` + rotasi |
| `xlsx` | **Tidak** di-upgrade (`xlsx@0.18.5` dipertahankan untuk fitur) | Risiko CVE dimitigasi dengan membatasi asal/ukuran file upload |
| Password policy | Tetap minimal **6** karakter | Risiko diterima; diimbangi rate limit server (`login_attempts`) + Argon2 |
| Deploy | Setelah cutover ke PostgreSQL sendiri, **lepas** Supabase/Vercel | Stack container siap di `Dockerfile`, `server/Dockerfile`, `nginx.conf`, `docker-compose.yml` |
| Super-admin | Satu user non-developer yang mengelola seluruh data tanpa akses DB/backend | Dikelola via API reset password + `force-logout` + audit log (tanpa plaintext) |

---

## 3. Status Temuan (S1 – S10)

### KRITIS

**S1. Secret lama masih ter-track di Git (BELUM TUNTAS)**
- `.gitignore` kini sudah mengaktifkan ignore untuk `.env`, `.env.local`, `.env.admin`, `server/.env`, dan `users.json`.
- **Namun**, `git ls-files` masih melacak `.env`, `.env.admin`, dan `users.json` dari commit sebelumnya.
- **Tindakan wajib saat cutover:** jalankan `git rm --cached .env .env.admin users.json`, rotasi seluruh key/password Supabase & warehouse, dan purge history git bila diperlukan.

**S2. Tulis tabel langsung oleh user approved (TERMITIGASI SEBAGIAN DI `002_api_hardening.sql`)**
- [002_api_hardening.sql](supabase/migrations/002_api_hardening.sql) mencabut hak `INSERT`, `UPDATE`, `DELETE` langsung dari role `authenticated` pada tabel `users`, `outbound_transactions`, `item_relocations`, `trx_current`, `out_prepare`, `throw_allocation`, `log_entry`, `log_archive`, `output_archive`, `labels`, `inventory_lot`, dan `scan_pending` (serta `DELETE` pada `items`/`locators` dan `INSERT/DELETE` pada `profiles`).
- Akses tulis yang masih dipertahankan (karena dipakai route API di `server/src/routes/`) hanya `items` (`UPDATE` qty/soft-delete), `locators` (`INSERT/UPDATE`), `parts_master` (`INSERT/UPDATE/DELETE`), dan `profiles` (`UPDATE` `must_change_password`), yang tetap dijaga RLS dan middleware role API.
- **Catatan:** Isi `002_api_hardening.sql` sudah digabung ke `000_main_query.sql`; jalankan file utama itu di PostgreSQL target (otomatis terpasang pada inisialisasi `docker-compose.yml`).

### TINGGI

**S3. Eskalasi role `admin` → `super-admin` (MASIH TERBUKA)**
- `public.admin_set_user` (`supabase/migrations/000_main_query.sql:3862-3915`) masih mengecek `public.is_admin()` (yang bernilai `true` untuk `admin` biasa) dan mengizinkan penetapan `'super-admin'`.
- Route `PATCH /api/profiles/:id` (`server/src/routes/admin.ts`) juga masih memakai `requireAdmin` (`admin` dan `super-admin`).
- **Dampak:** `admin` biasa masih bisa menaikkan akun lain menjadi `super-admin` atau mengubah akun `super-admin`.

### SEDANG

- **S4. `xlsx@0.18.5` CVE (MASIH TERBUKA — DITERIMA):** Dipakai di `src/lib/barcodeExcel.ts` dan `src/lib/exportExcel.ts`. File input unggahan di `UpdateDataPage.tsx` perlu dibatasi ukuran & validasi ekstensinya.
- **S5. `dangerouslySetInnerHTML` untuk QR SVG (RISIKO RENDAH):** Ada di `src/components/CrispQRCode.tsx` dan `src/components/PrintableThermalLabel.tsx` (`qrSvgMarkup`), keduanya merender output SVG dari library `qrcode` (bukan HTML input bebas).
- **S6. `VITE_PRINT_AGENT_TOKEN` (INFO):** Masih ada di `src/lib/printAgent.ts` (jika dipakai, tetap bukan secret karena terbawa ke bundle browser; agent wajib bind `127.0.0.1`). Alur cetak utama saat ini memakai `window.print()`.
- **S7. Password minimal 6 karakter & lockout login (TERMITIGASI):**
  - Hashing memakai **Argon2** (`@node-rs/argon2`) + upgrade otomatis hash bcrypt legacy saat login (`server/src/auth/passwords.ts`, `server/src/routes/auth.ts`).
  - Rate limit login server-side aktif di `server/src/routes/auth.ts` (`public.login_attempts`, default maks 10 gagal per 15 menit per `nik|ip`), melengkapi lockout UI di `LoginPage.tsx`.
- **S8. Sesi di `localStorage` (SELESAI):** Tidak lagi memakai `localStorage` Supabase. Akses token JWT (`wms_at`) dan refresh token (`wms_rt`) disimpan di cookie `HttpOnly` + `SameSite=Strict` (`Secure` di production) di `server/src/auth/cookies.ts`.
- **S9. Security header, CSP & CSRF (SELESAI UNTUK STACK API + NGINX):**
  - Fastify (`server/src/index.ts`) menyetel `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, dan memvalidasi header `Origin` pada method mutasi (`POST/PATCH/PUT/DELETE`).
  - `nginx.conf` menambahkan `Content-Security-Policy` serta security headers untuk frontend statis. (`vercel.json` masih ada hanya selama masa transisi sebelum cutover).
- **S10. Realtime subscription publik (SELESAI):** `postgres_changes` dihapus; `AdminPage.tsx` dan `LogOutputPage.tsx` memakai polling 10 detik saat tab aktif.

### RENDAH / BUKAN ISU

- **Otorisasi role matrix di server (SELESAI):** `server/src/auth/middleware.ts`, `routes/*.ts`, dan `rpc.ts` menegakkan pembatasan role di server — `admin-pc` dibatasi hanya pada `/api/labels/*`, `/api/parts-master` (`GET`), dan RPC label (diuji di `server/src/routes/routes.test.ts`).
- Pesan error login tetap generik (`Invalid name, NIK, or password.`), dan pesan error yang dulu menyebut "Supabase" di `src/lib/auth.ts` sudah dibersihkan.

---

## 4. Kebijakan Super-Admin & Password

> **Status: DIIMPLEMENTASIKAN (tanpa plaintext).**

1. **Reset password oleh super-admin:** `POST /api/admin/users/:id/reset-password` (`server/src/routes/auth.ts`) memanggil `api_reset_password` dengan hash Argon2 dan menyetel `profiles.must_change_password = true`.
2. **Force logout:** `POST /api/admin/users/:id/force-logout` (`server/src/routes/admin.ts`) mencabut seluruh `auth_sessions` aktif milik user tersebut.
3. **Audit log:** Aksi `reset_password`, `create_user`, `admin_set_user`, `admin_delete_user`, `admin_delete_locator`, dan `force_logout` dicatat ke `public.admin_audit_log` via `public.api_write_audit_log` (`002_api_hardening.sql`, `server/src/auth/audit.ts`).

---

## 5. Sisa Rencana Remediasi

### P0 — Saat Cutover (Wajib sebelum go-live)
1. Jalankan `git rm --cached .env .env.admin users.json` dan bersihkan history bila repo pernah/akan dibagikan.
2. Rotasi seluruh kredensial Supabase, password `wms_api`, `AUTH_JWT_SECRET`, dan password akun warehouse default.
3. Jalankan `000_main_query.sql` (sudah mencakup auth API dan hardening), lalu `scripts/migrate-supabase-to-pg.mjs --migrate` pada PostgreSQL produksi.

### P1 — Authorization & Transaksi
4. Batasi penetapan/perubahan role `super-admin` di `admin_set_user` (`000_main_query.sql`) dan `PATCH /api/profiles/:id` agar hanya bisa dilakukan oleh `super-admin` (tutup S3).
5. Terapkan idempotency (`p_request_id`) dan guard unik atomik `OUT` sesuai `plan.md` Fase 1.

### P2 — Frontend Hardening
6. Tambahkan validasi ukuran file maksimal (mis. 5 MB) & tipe file Excel sebelum parsing `xlsx` di `UpdateDataPage.tsx`.
7. Setelah cutover Nginx/Docker selesai, hapus `vercel.json`.

---

## 6. Checklist

- [ ] Secret lama dihapus dari Git index (`git rm --cached`) & dirotasi saat cutover (P0)
- [x] `002_api_hardening.sql`: grant tulis langsung tabel ledger/arsip/label/pending dicabut (P1) *(perlu apply ke DB target)*
- [x] Super-admin reset password (`must_change_password`), force logout, & audit log tanpa plaintext (P1/P3)
- [ ] Role `super-admin` hanya bisa diberikan/diubah oleh `super-admin` (P1 — S3)
- [x] Role matrix `admin-pc` / `staff` / `admin` / `super-admin` ditegakkan di Fastify API (P3)
- [x] CSP (`nginx.conf`) + security header + proteksi CSRF `Origin` (`server/src/index.ts`) (P2/P3)
- [ ] Validasi ukuran file Excel pada upload `xlsx` (P2)
- [x] API: parameterized query, Zod validation, server-side rate limit (`login_attempts`), Argon2, cookie `HttpOnly` + `SameSite=Strict`, role `wms_api` least-privilege (P3)
