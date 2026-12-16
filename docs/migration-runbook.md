# Panduan Migrasi Supabase -> PostgreSQL 16 + Fastify API (M4 & M5)

## 1. Persiapan & Backup (M0)

1. Pastikan `.env`, `.env.admin`, `server/.env`, dan `users.json` tidak ikut di-commit:
   ```bash
   git rm --cached .env .env.admin users.json
   ```
2. Rotasi password/JWT secret dan ambil backup penuh dari Supabase melalui koneksi **langsung port 5432** (bukan pooler 6543):
   ```bash
   pg_dump "postgresql://postgres:<PASSWORD>@db.<REF>.supabase.co:5432/postgres" \
     --format=custom --no-owner --no-privileges \
     --file="backup_supabase_$(date +%F).dump"
   ```

## 2. Inisialisasi Schema Target PostgreSQL 16 (M1 & M6)

Jalankan satu file pada database target (`wms`):
1. `supabase/migrations/000_main_query.sql` (sudah mencakup auth API, hardening, dan akses Update Data)
2. Set password role `wms_api`:
   ```sql
   alter role wms_api with login password '<STRONG_WMS_API_PASSWORD>';
   ```

## 3. Migrasi Data & Verifikasi Parity (M4)

```bash
export SOURCE_DATABASE_URL="postgresql://postgres:<PASS>@db.<REF>.supabase.co:5432/postgres"
export TARGET_DATABASE_URL="postgresql://postgres:<PASS>@127.0.0.1:5432/wms"

# Jalankan migrasi data (auth.users -> public.users + 15 tabel public) + verifikasi otomatis
node scripts/migrate-supabase-to-pg.mjs --migrate

# Atau verifikasi jumlah baris & FK saja
node scripts/migrate-supabase-to-pg.mjs --verify
```

Catatan hash password:
- Hash `$2a$`/`$2b$` (bcrypt dari `auth.users`) disimpan apa adanya ke `public.users.password_hash`.
- Saat user login pertama kali di Fastify API, password diverifikasi dengan bcrypt lalu otomatis di-rehash ke **Argon2** (`server/src/auth/routes/auth.ts`).

## 4. Deploy & Cutover dengan Docker Compose (M5)

1. Siapkan environment file produksi di server:
   - `server/.env` (lihat `server/.env.example`) dengan `NODE_ENV=production`, `COOKIE_SECURE=true`, `AUTH_JWT_SECRET` acak panjang, dan `DATABASE_URL` memakai role `wms_api`.
   - `POSTGRES_PASSWORD` untuk service `db` di `docker-compose.yml`.
2. Build & jalankan stack:
   ```bash
   docker compose up -d --build
   ```
3. Cek health endpoint:
   ```bash
   curl -fsS http://127.0.0.1/api/health
   ```
4. Cutover produksi:
   - Maintenance window singkat -> freeze penulisan ke Supabase -> jalankan ulang `node scripts/migrate-supabase-to-pg.mjs --migrate` -> arahkan DNS ke server baru.
   - Simpan snapshot DB dan biarkan Supabase read-only selama masa observasi rollback.

## 5. Rollback

Jika terjadi kendala kritikal pasca cutover:
1. Arahkan kembali DNS ke build frontend lama yang mengarah ke Supabase (atau restore snapshot PostgreSQL target).
2. Jangan hapus project Supabase sampai masa observasi rollback dinyatakan aman.

