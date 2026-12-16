# Security Review & Plan

> Dokumen audit keamanan terpisah dari `plan.md`. Fokus: kondisi keamanan saat ini,
> keputusan pemilik produk, status remediasi, dan hal yang wajib disesuaikan
> sebelum aplikasi benar-benar dijalankan di produksi.
>
> Tanggal review awal: 2026-12-11
> Terakhir diselaraskan dengan kode: 2026-12-16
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
| `xlsx` | **Tidak** di-upgrade (`xlsx@0.18.5` dipertahankan untuk fitur) | Risiko CVE dimitigasi dengan membatasi ukuran/tipe file upload (belum diimplementasikan) |
| Password policy | Tetap minimal **6** karakter | Risiko diterima; diimbangi rate limit server + Argon2 |
| Deploy | Cutover ke **PostgreSQL + Fastify + Nginx/Docker**, lepas Supabase/Vercel | `vercel.json` masih ada, hapus setelah cutover. `scripts/migrate-supabase-to-pg.mjs` hanya untuk migrasi sekali jalan |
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
- **`users.json` dan `scripts/users.json` masih ter-track** dan berisi nama/NIK/role
  (tidak ada password, tetapi tetap data pribadi). `.gitignore` tidak otomatis
  meng-untrack file yang sudah tercatat.
- **Tindakan:** rotasi semua kredensial yang pernah masuk history; `git rm --cached
  users.json scripts/users.json`, lalu sediakan template kosong (mis.
  `scripts/users.example.json`) sesuai `scripts/create-users.mjs`; purge history bila
  repo dibagikan.

**[x] S2. Tulis tabel langsung oleh user approved (sudah digabung)**
- Isi hardening yang dulu `002_api_hardening.sql` sudah menyatu ke
  `supabase/migrations/000_main_query.sql` (bagian `SOURCE: 002_api_hardening.sql (merged)`).
- Grant `INSERT/UPDATE/DELETE` langsung dari role `authenticated` dicabut untuk tabel
  ledger/arsip/label/pending; akses tulis yang tersisa hanya yang dipakai route API
  (`items`, `locators`, `parts_master`, `profiles`) dan tetap dijaga RLS + middleware role.
- **Syarat:** file `000_main_query.sql` harus benar-benar dijalankan di DB target.
  File `001`–`003` sudah dihapus karena isinya sudah digabung.

### TINGGI

**[ ] S3. Eskalasi role `admin` → `super-admin` (MASIH TERBUKA)**
- `public.admin_set_user` (`000_main_query.sql:3902-3955`) memakai `public.is_admin()`
  yang bernilai `true` untuk `admin` **dan** `super-admin` (`:3867-3878`).
  Fungsi mengizinkan `role = 'super-admin'` (`:3922`); satu-satunya guard adalah
  "tidak boleh menghapus super-admin terakhir" (`:3933-3940`).
- `PATCH /api/profiles/:id` (`server/src/routes/admin.ts:31-54`) memakai `requireAdmin`
  (`admin` + `super-admin`) lalu meneruskan `role` dari body.
- `admin_delete_user` (`000_main_query.sql:3961-4012`) juga bisa dipanggil `admin`
  dan hanya melarang penghapusan super-admin terakhir.
- **Dampak:** `admin` biasa bisa menaikkan akun lain menjadi `super-admin`, atau
  menghapus super-admin bila jumlahnya lebih dari satu.
- Helper `public.is_super_admin()` sudah tersedia (`:3881-3892`) tetapi belum dipakai
  untuk operasi sensitif ini.
- **Perbaikan:** gunakan `is_super_admin()` saat target/role adalah `super-admin`,
  dan batasi `PATCH /api/profiles/:id` untuk perubahan role `super-admin` hanya oleh
  `super-admin`; tambahkan test regresi.

### SEDANG

**[ ] S4. `xlsx@0.18.5` CVE + validasi file upload**
- Dipakai di `src/lib/barcodeExcel.ts` dan `src/lib/exportExcel.ts`.
- `handleFile` di `src/pages/admin/UpdateDataPage.tsx:306-337` langsung memanggil
  `parseBarcodeWorkbook(file)` **tanpa** cek ukuran maupun tipe file. Atribut
  `accept=".xlsx,.xls,.csv"` (`:378-379`) hanya filter UI, bukan validasi keamanan.
- **Perbaikan:** batasi ukuran (mis. 5 MB) dan ekstensi/MIME sebelum parsing.

**[x] S5. `dangerouslySetInnerHTML` untuk QR SVG (RISIKO RENDAH)**
- Ada di `src/components/CrispQRCode.tsx:71` dan
  `src/components/PrintableThermalLabel.tsx:185`. Konten berasal dari library `qrcode`
  (bukan input HTML bebas), jadi risikonya rendah.

**[i] S6. `VITE_PRINT_AGENT_TOKEN` (INFO)**
- Ada di `src/lib/printAgent.ts`; nilai apa pun di bundle browser bukan secret sejati.
  Jika dipakai, agent wajib bind ke `127.0.0.1`. Alur cetak utama memakai `window.print()`.

**[x] S7. Password policy & lockout login (TERMITIGASI)**
- Hashing **Argon2** (`@node-rs/argon2`) + migrasi otomatis hash bcrypt legacy saat login
  (`server/src/auth/passwords.ts`, `server/src/routes/auth.ts:185-193`).
- Rate limit login server-side per `nik|ip`: maks `LOGIN_MAX_FAILURES` (default 10) gagal
  per `LOGIN_WINDOW_MINUTES` (default 15) (`server/src/routes/auth.ts:108-129,157-163`).
- Pesan error login generik: `Invalid NIK or password.` (`:168`, `:173`).
- Password minimal tetap 6 karakter (keputusan produk).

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
   - Terapkan perbaikan S3 sebelum memberi akses `admin` ke user sungguhan.
4. **Exposure jaringan**
   - API listen `0.0.0.0:8787` (`server/src/index.ts:106`) dan `trustProxy: true`
     (`:35`). Rate limit login berbasis `request.ip`; jika API bisa diakses langsung,
     `X-Forwarded-For` bisa dipalsukan untuk mengakali limit.
   - Pastikan API hanya bisa diakses lewat nginx/jaringan internal, atau set
     `trustProxy` ke alamat proxy yang tepercaya.
5. **Upload Excel (S4)**
   - Tambahkan batas ukuran dan validasi tipe file sebelum `xlsx` mem-parsing.
6. **Git & data**
   - Rotasi kredensial lama yang pernah ada di history; purge history bila repo dibagikan.
   - `git rm --cached users.json scripts/users.json` (sisakan template kosong, mis.
     `scripts/users.example.json`).
7. **Cutover**
   - Terapkan `000_main_query.sql` sekali di DB kosong; migrasikan data bila perlu
     (`scripts/migrate-supabase-to-pg.mjs`, hanya sekali).
   - Hapus `vercel.json` setelah nginx/Docker aktif.
   - Jika print agent (`127.0.0.1:7482`) dipakai di produksi, sesuaikan CSP
     `connect-src` di `nginx.conf` agar tidak memblokir agent.

---

## 5. Sisa Rencana Remediasi

### P0 — Sebelum go-live
1. Rotasi `AUTH_JWT_SECRET`, password `postgres`/`wms_api`, dan akun seed default.
2. Set konfigurasi production (`NODE_ENV`, `COOKIE_SECURE`, `DATABASE_URL`, origin).
3. Purge/rotasi secret di Git history; untrack `users.json`.
4. Pastikan API tidak terekspos publik dan `trustProxy` aman.
5. Jalankan `000_main_query.sql` sekali; jangan ulang seed di produksi.

### P1 — Authorization & Transaksi
6. Tutup S3 (`is_super_admin()` + `requireRole('super-admin')` untuk perubahan role
   sensitif) dan tambah test.
7. Terapkan idempotency (`p_request_id`) dan guard unik atomik `OUT` sesuai `plan.md` Fase 1.

### P2 — Hardening
8. Validasi ukuran/tipe file Excel (S4).
9. Hapus `vercel.json`; sesuaikan CSP bila memakai print agent.
10. Pertimbangkan rate limit untuk `/api/auth/signup` dan endpoint publik lain.
11. Opsional: image nginx non-root, pemindaian dependency (`xlsx`, `npm audit`).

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
- Rate limit: kirim login salah berulang hingga muncul `429 RATE_LIMITED`.
- Dev proxy: request dari browser ke Vite harus sampai ke API (bukan `403 Origin tidak diizinkan`).

---

## 7. Checklist

- [x] `.env` / `.env.admin` / `server/.env` tidak ter-track di index Git
- [ ] Secret lama di history dirotasi + history dipurge (S1)
- [ ] `users.json` / `scripts/users.json` tidak lagi menyimpan data user nyata (S1)
- [x] `000_main_query.sql` memuat hardening grant tabel ledger/arsip/label/pending (S2)
- [ ] Role `super-admin` hanya bisa diberikan/diubah oleh `super-admin` (S3)
- [x] Role matrix `admin-pc` / `staff` / `admin` / `super-admin` ditegakkan di Fastify
- [x] Super-admin reset password, force logout, dan audit log tanpa plaintext
- [x] Cookie `HttpOnly` + `SameSite=Strict`, refresh token dirotasi & di-hash
- [x] Argon2 + migrasi bcrypt legacy + rate limit login server-side
- [x] CSP + security header + proteksi CSRF `Origin` (API & nginx)
- [x] Query terparameterisasi, Zod validation, RPC whitelist, role DB least-privilege
- [ ] Batas ukuran & tipe file Excel sebelum parsing `xlsx` (S4)
- [ ] Kredensial dev/default diganti dan konfigurasi production diterapkan
- [ ] `vercel.json` dihapus setelah cutover
