# Security Review & Plan

> Dokumen audit keamanan terpisah dari `plan.md`. Fokus: kondisi keamanan saat ini,
> keputusan pemilik produk, status remediasi, dan hal yang wajib disesuaikan
> sebelum aplikasi benar-benar dijalankan di produksi.
>
> Tanggal review awal: 2026-12-11
> Terakhir diselaraskan dengan kode: 2026-12-30
>
> Legenda status: `[x]` selesai · `[~]` sebagian/termitigasi · `[ ]` terbuka

---

## 1. Ringkasan Kondisi Saat Ini

- **Stack aktif:** Frontend React (`src/`) → **Fastify API (`server/`)** → **PostgreSQL**.
  Tidak ada lagi runtime Supabase di frontend (paket `@supabase/supabase-js` sudah tidak ada
  di `package.json`). Sisa nama "Supabase" hanya ada di dokumen historis dan
  `src/lib/database.types.ts` (komentar tipe), bukan koneksi runtime.
- **Autentikasi:** JWT akses 15 menit + refresh token 7 hari, keduanya di cookie `HttpOnly`
  + `SameSite=Strict` (`Secure` saat production), lihat `server/src/auth/cookies.ts:6-11`.
  Refresh token dirotasi dan disimpan sebagai hash SHA-256 di `auth_sessions`
  (`server/src/auth/session.ts`).
- **Otorisasi:** Role matrix ditegakkan di Fastify (`server/src/auth/middleware.ts:57-70`)
  dan di RPC whitelist (`server/src/routes/rpc.ts:19-100`).
- **Akses DB:** Query terparameterisasi (`pg`) dengan wrapper transaksi per request
  `set local role authenticated` + `set_config('app.current_user_id', ...)`
  (`server/src/db.ts:27-40`). API memakai role DB least-privilege `wms_api`.
- **SQL Injection: risiko rendah.** Tidak ada dynamic SQL dari input user; RPC hanya
  memanggil fungsi yang ada di whitelist.
- **CSRF:** Hook `Origin` di Fastify (`server/src/index.ts:40-50`) menolak request mutasi
  lintas origin; diuji di `server/src/routes/routes.test.ts:223-259`. Di development,
  `vite.config.ts` memakai proxy dengan `changeOrigin: false` agar header `Host` tetap
  sama dengan `Origin` (tanpa ini, pengecekan CSRF menolak request browser di dev).
- **Security header:** `server/src/index.ts:52-57` dan `nginx.conf:11-14` (termasuk CSP).
- **Yang sudah terverifikasi berjalan:** `/api/health` 200, login/refresh cookie,
  role matrix test, dan penolakan `Origin` asing.

---

## 2. Keputusan Pemilik Produk (Tercatat)

| Topik | Keputusan | Catatan keamanan |
|---|---|---|
| `.env` / secret | `.env`, `.env.admin`, `server/.env` **tidak lagi ter-track** di index Git | **Tetap wajib** rotasi key lama + purge history (lihat S1) |
| `xlsx` | **Tidak** di-upgrade (`xlsx@0.18.5` dipertahankan untuk fitur) | Risiko CVE dimitigasi dengan validasi ukuran/ekstensi/MIME sebelum parsing (`src/lib/excelValidation.ts`) |
| Password policy | Tetap minimal **6** karakter | Risiko diterima; diimbangi Argon2 (catatan: lockout login dihapus di commit `1958c6d`, lihat S7) |
| Deploy | Cutover ke **PostgreSQL + Fastify + Nginx/Docker**, lepas Supabase/Vercel | `vercel.json` sudah dihapus. `scripts/migrate-supabase-to-pg.mjs` hanya untuk migrasi sekali jalan |
| Super-admin | Satu user non-developer yang mengelola user tanpa akses DB/backend | Reset password via API + `force-logout` + audit log tanpa plaintext |
| Default seed | Akun seed (`SUPERADMIN`/`ADMIN`/`USER`) hanya untuk instalasi awal | **Wajib** diganti sebelum go-live; jangan jalankan ulang seed di produksi |

---

## 3. Status Temuan

### KRITIS

**[~] S1. Secret lama & data user di Git**
- **Index saat ini:** `.env`, `.env.admin`, `server/.env` sudah tidak ter-track
  (`git ls-files` hanya memuat `*.example`). `.gitignore` sudah mencakup semuanya.
- **Riwayat Git masih menyimpan secret lama:** `.env` muncul di 6 commit dan `.env.admin`
  di 4 commit (termasuk commit kredensial Supabase `9e8f38b`), lalu dihapus di `aed704f`.
  Siapa pun yang punya akses ke history bisa membaca kredensial lama.
- **`users.json` dan `scripts/users.json` sudah di-untrack** dari Git index
  (file lokal tetap ada di disk, `scripts/users.json` ditambahkan ke `.gitignore`), dan
  template kosong tanpa data pribadi tersedia di `scripts/users.example.json`
  (dirujuk oleh `scripts/create-users.mjs`).
- **Tindakan tersisa (manual):** rotasi semua kredensial yang pernah masuk history;
  purge history bila repo dibagikan.

**[x] S2. Tulis tabel langsung oleh user approved (sudah digabung)**
- Isi hardening yang dulu `002_api_hardening.sql` sudah menyatu ke
  `database/migrations/000_main_query.sql`.
- Grant `INSERT/UPDATE/DELETE` langsung dari role `authenticated` dicabut untuk tabel
  ledger/arsip/label/pending; akses tulis yang tersisa hanya yang dipakai route API
  (`items`, `locators`, `parts_master`, `profiles`) dan tetap dijaga RLS + middleware role.
- **Syarat:** pastikan `database/migrations/000_main_query.sql` (install baru) atau
  `database/migrations/security_patch.sql` (DB aktif) benar-benar dijalankan di DB target.
  File `001`–`003` sudah dihapus karena isinya sudah digabung.

### TINGGI

**[x] S3. Eskalasi role `admin` → `super-admin` (TERTUTUP)**
- **DB (`database/migrations/000_main_query.sql` & `database/migrations/security_patch.sql`):**
  `public.admin_set_user` menolak perubahan jika `role = 'super-admin'` atau target
  ber-role `super-admin` tanpa `public.is_super_admin()`. `public.admin_delete_user`
  menolak penghapusan akun `super-admin` tanpa `public.is_super_admin()`.
- **REST API (`server/src/routes/admin.ts`):** `PATCH /api/profiles/:id` dan
  `DELETE /api/profiles/:id` memeriksa role pemanggil dan target sebelum memanggil RPC.
- **RPC (`server/src/routes/rpc.ts`):** guard defense-in-depth serupa untuk
  `POST /api/rpc/admin_set_user` dan `POST /api/rpc/admin_delete_user`.
- **UI (`src/pages/admin/ManageUsersPage.tsx`):** baris `super-admin` dikunci dan
  opsi `super-admin` dinonaktifkan bagi `admin` biasa.
- **Tes:** diuji di `server/src/routes/routes.test.ts`.

### SEDANG

**[x] S4. `xlsx@0.18.5` CVE + validasi file upload (TERMITIGASI)**
- Dipakai di `src/lib/barcodeExcel.ts`, `src/lib/exportExcel.ts`, dan
  `src/lib/validationEngine.ts`.
- Validator terpusat `src/lib/excelValidation.ts` (`validateExcelFile`) membatasi file
  kosong, ukuran maksimal (`5 MB` untuk import barcode di `parseBarcodeWorkbook`,
  `20 MB` untuk workbook validasi di `ValidationPage.tsx`), ekstensi, serta MIME type
  sebelum `file.arrayBuffer()` / parsing `xlsx`.
- **Tes:** diuji di `src/__tests__/excelValidation.test.ts`.

**[x] S5. `dangerouslySetInnerHTML` untuk QR SVG (RISIKO RENDAH)**
- Ada di `src/components/CrispQRCode.tsx:71` dan
  `src/components/PrintableThermalLabel.tsx:185`. Konten berasal dari library `qrcode`
  (bukan input HTML bebas), jadi risikonya rendah.

**[i] S6. `VITE_PRINT_AGENT_TOKEN` (INFO)**
- Ada di `src/lib/printAgent.ts`; nilai apa pun di bundle browser bukan secret sejati.
  Jika dipakai, agent wajib bind ke `127.0.0.1`. Alur cetak utama memakai `window.print()`.

**[~] S7. Password policy & lockout login (SEBAGIAN — PERLU KONFIRMASI)**
- Hashing **Argon2** (`@node-rs/argon2`) + migrasi otomatis hash bcrypt legacy saat login
  (`server/src/auth/passwords.ts`, `server/src/routes/auth.ts`).
- Pesan error login generik: `Invalid NIK or password.`.
- Password minimal tetap 6 karakter (keputusan produk).
- **Catatan regresi:** rate limit / lockout login (`login_attempts` di server dan
  lockout client-side di `LoginPage.tsx`) **telah dihapus di commit `1958c6d`**.
  Tabel `public.login_attempts` masih ada di skema DB, namun tidak lagi dipakai oleh
  `POST /api/auth/login`. Konfirmasi pemilik produk diperlukan apakah lockout login
  ingin diaktifkan kembali sebelum go-live.
- **Rate limit signup:** `POST /api/auth/signup` kini dibatasi per-IP in-memory
  (`SIGNUP_WINDOW_MINUTES` default 15, `SIGNUP_MAX_ATTEMPTS` default 10).

**[x] S8. Sesi tidak lagi di `localStorage`**
- Token akses & refresh hanya di cookie `HttpOnly` + `SameSite=Strict`
  (`server/src/auth/cookies.ts`). `Secure` mengikuti `COOKIE_SECURE`
  (default `true` saat `NODE_ENV=production`, `server/src/config.ts:38`).

**[x] S9. Security header, CSP & CSRF**
- Fastify: `nosniff`, `DENY`, `Referrer-Policy`, `Permissions-Policy`, dan validasi
  `Origin` pada `POST/PATCH/PUT/DELETE` (`server/src/index.ts:40-57`).
- Nginx: CSP + header untuk frontend statis (`nginx.conf:11-14`).
- Dev: proxy Vite memakai `changeOrigin: false` (`vite.config.ts:14`) agar pengecekan
  `Host` vs `Origin` konsisten. Produksi memakai `Host`/`X-Forwarded-Host` dari nginx.
- Diuji di `server/src/routes/routes.test.ts:223-259`.

**[x] S10. Realtime subscription publik**
- `postgres_changes` sudah dihapus; halaman admin/log memakai polling saat tab aktif.

### RENDAH / BUKAN ISU

- **[x] Role matrix di server:** `admin-pc` hanya bisa `/api/labels/*` dan
  `/api/barcode-data*` (baca/tulis, termasuk upsert parts_master); `GET /api/parts-master`
  terbuka untuk semua user approved, sedangkan endpoint operasional/admin ditolak
  (diuji di `server/src/routes/routes.test.ts:139-221`).
- **[x] Error handling:** `mapPgError` (`server/src/errors.ts`) tidak membocorkan detail
  internal; pesan `P0001` dari PL/pgSQL sengaja diteruskan sebagai pesan validasi.
- **[i] Docker:** `db` dan `api` tidak mem-publish port ke host; hanya `web` (80).
  `server/Dockerfile` berjalan sebagai `USER node`.

---

## 4. Penyesuaian Wajib Sebelum Go-Live

Bagian ini adalah hal yang **harus diubah** sebelum aplikasi benar-benar dijalankan.
Kondisi sekarang masih konfigurasi development.

1. **Kredensial & secret**
   - Ganti `AUTH_JWT_SECRET` dengan string acak panjang (≥32 byte), bukan nilai dev.
   - Ganti password DB `postgres` dan role `wms_api` dengan password kuat; perbarui
     `DATABASE_URL`. Jangan memakai kredensial yang tertulis di dokumen/chat.
   - Set `NODE_ENV=production` dan `COOKIE_SECURE=true` di `server/.env`.
   - Kosongkan/isi eksplisit `CORS_ALLOWED_ORIGINS` bila frontend dan API beda origin;
     jika same-origin di belakang nginx, biarkan kosong (cek `Host`/`X-Forwarded-Host`).
2. **Akun default**
   - Seed di `000_main_query.sql:4037-4039` membuat `SUPERADMIN`/`ADMIN`/`USER` dengan
     password default dan **idempotent** (menjalankan ulang file akan me-reset password).
     Ganti password akun default sebelum go-live dan **jangan** jalankan ulang blok seed
     di database produksi.
   - Hapus/nonaktifkan akun yang tidak dipakai.
3. **Role escalation (S3)**
   - Perubahan kode dan patch SQL sudah siap; jalankan `database/migrations/security_patch.sql`
     pada database aktif sebelum memberi akses `admin` ke user sungguhan.
4. **Exposure jaringan**
   - API listen `0.0.0.0:8787` (`server/src/index.ts`). `trustProxy` sekarang memakai
     `config.trustProxy` (default `'loopback, linklocal, uniquelocal'`, dapat diatur lewat
     `TRUST_PROXY` di `server/.env`) sehingga hanya proxy lokal/jaringan privat (nginx/Docker)
     yang dipercaya untuk `X-Forwarded-For`.
   - Tetap pastikan API hanya bisa diakses lewat nginx/jaringan internal.
5. **Upload Excel (S4)**
   - Sudah dimitigasi dengan `src/lib/excelValidation.ts` (batas ukuran, ekstensi, MIME).
6. **Git & data**
   - `users.json` dan `scripts/users.json` sudah di-untrack; template ada di
     `scripts/users.example.json`.
   - Rotasi kredensial lama yang pernah ada di history; purge history bila repo dibagikan.
7. **Cutover**
   - Terapkan `database/migrations/000_main_query.sql` sekali di DB kosong (atau
     `database/migrations/security_patch.sql` pada DB aktif); migrasikan data bila perlu
     (`scripts/migrate-supabase-to-pg.mjs`, hanya sekali).
   - `vercel.json` sudah tidak ada di repo.
   - Jika print agent (`127.0.0.1:7482`) dipakai di produksi, sesuaikan CSP
     `connect-src` di `nginx.conf` agar tidak memblokir agent.

---

## 5. Sisa Rencana Remediasi

### P0 — Sebelum go-live (tindakan manual/operasional)
1. Rotasi `AUTH_JWT_SECRET`, password `postgres`/`wms_api`, dan akun seed default.
2. Set konfigurasi production (`NODE_ENV`, `COOKIE_SECURE`, `DATABASE_URL`, `TRUST_PROXY`, origin).
3. Purge/rotasi secret di Git history.
4. Pastikan API tidak terekspos publik (hanya di balik nginx/jaringan internal).
5. Jalankan `database/migrations/000_main_query.sql` sekali di DB kosong (atau `database/migrations/security_patch.sql` di DB aktif); jangan ulang seed di produksi.
6. Konfirmasi apakah rate limit/lockout `POST /api/auth/login` (dihapus di commit `1958c6d`) perlu diaktifkan kembali.

### P1 — Authorization & Transaksi
7. `[x]` Tutup S3 (`is_super_admin()` + guard REST/RPC/UI untuk perubahan role & hapus `super-admin`) dan tambah test.
8. `[x]` Guard unik atomik `OUT` di `submit_out_scan` (`pg_advisory_xact_lock` + index `idx_log_entry_out_unique`); catatan: idempotency `p_request_id` masih belum diterapkan.

### P2 — Hardening
9. `[x]` Validasi ukuran/ekstensi/MIME file Excel (S4).
10. `[x]` `vercel.json` sudah dihapus; sesuaikan CSP `connect-src` bila memakai print agent.
11. `[x]` Rate limit in-memory per-IP untuk `/api/auth/signup`.
12. Opsional: image nginx non-root, pemindaian dependency (`xlsx`, `npm audit`).

---

## 6. Cara Verifikasi Cepat

```powershell
# API + DB
curl.exe -s http://127.0.0.1:8787/api/health

# Role matrix + CSRF (butuh DB test sesuai server/vitest.config.ts)
cd server
npm test
npm run typecheck

# Build frontend (dari root project)
cd ..
npm run build
```

- CSRF: `POST /api/locators` dengan `Origin: https://evil.example.com` harus `403 CSRF_FORBIDDEN`;
  dengan origin sama harus lolos ke handler.
- Rate limit signup: kirim `POST /api/auth/signup` melebihi `SIGNUP_MAX_ATTEMPTS` hingga muncul `429 RATE_LIMITED`.
- Rate limit login: saat ini nonaktif sejak commit `1958c6d` (perlu diaktifkan ulang bila diwajibkan sebelum go-live).
- Dev proxy: request dari browser ke Vite harus sampai ke API (bukan `403 Origin tidak diizinkan`).

---

## 7. Checklist

- [x] `.env` / `.env.admin` / `server/.env` tidak ter-track di index Git
- [ ] Secret lama di history dirotasi + history dipurge (S1, manual)
- [x] `users.json` / `scripts/users.json` di-untrack dari Git + template `scripts/users.example.json` (S1)
- [x] `database/migrations/000_main_query.sql` memuat hardening grant tabel ledger/arsip/label/pending (S2)
- [x] Role `super-admin` hanya bisa diberikan/diubah/dihapus oleh `super-admin` (S3)
- [x] `database/migrations/security_patch.sql` tersedia untuk patch DB aktif (S3 + lock `OUT`)
- [x] Role matrix `admin-pc` / `staff` / `admin` / `super-admin` ditegakkan di Fastify
- [x] Super-admin reset password, force logout, dan audit log tanpa plaintext
- [x] Cookie `HttpOnly` + `SameSite=Strict`, refresh token dirotasi & di-hash
- [~] Argon2 + migrasi bcrypt legacy aktif; lockout login perlu konfirmasi (dihapus di commit `1958c6d`) (S7)
- [x] Rate limit per-IP untuk `/api/auth/signup` dan `trustProxy` diperketat
- [x] CSP + security header + proteksi CSRF `Origin` (API & nginx)
- [x] Query terparameterisasi, Zod validation, RPC whitelist, role DB least-privilege
- [x] Batas ukuran, ekstensi & MIME file Excel sebelum parsing `xlsx` (S4)
- [ ] Kredensial dev/default diganti dan konfigurasi production diterapkan (manual)
- [x] `vercel.json` sudah tidak ada di repo
