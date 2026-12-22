# Dokumentasi Database WMS (`database.md`)

Dokumentasi lengkap skema database **Warehouse Management System (WMS)** berdasarkan file tunggal **`supabase/migrations/000_main_query.sql`**, yang merupakan gabungan hasil akhir dari migrasi `000` sampai `023` pada **PostgreSQL 16** murni (tanpa Supabase), setelah penyederhanaan dengan menghapus **6 tabel yang tidak dipakai UI/duplikat** (`inventory_lot`, `throw_allocation`, `out_prepare`, `log_archive`, `output_archive`, `outbound_transactions`).

> **Catatan Reset:** Bagian atas `000_main_query.sql` berisi perintah `DROP TABLE IF EXISTS ... CASCADE` dan `DROP FUNCTION IF EXISTS ...` agar setiap eksekusi ulang langsung mereset seluruh tabel, fungsi, dan data dari nol secara bersih.

---

## Daftar Isi

1. [Ringkasan 13 Tabel Aktif](#1-ringkasan-13-tabel-aktif)
2. [Diagram Relasi Utama (ERD)](#2-diagram-relasi-utama-erd)
3. [Role Database & Keamanan Akses](#3-role-database--keamanan-akses)
4. [Detail Lengkap Setiap Tabel & Kolom](#4-detail-lengkap-setiap-tabel--kolom)
   - [A. Autentikasi, Akun, Session & Audit](#a-autentikasi-akun-session--audit)
     - [1. `public.users`](#1-publicusers)
     - [2. `public.profiles`](#2-publicprofiles)
     - [3. `public.auth_sessions`](#3-publicauth_sessions)
     - [4. `public.login_attempts`](#4-publiclogin_attempts)
     - [5. `public.admin_audit_log`](#5-publicadmin_audit_log)
   - [B. Master Data & Stok Utama](#b-master-data--stok-utama)
     - [6. `public.locators`](#6-publiclocators)
     - [7. `public.parts_master`](#7-publicparts_master)
     - [8. `public.items`](#8-publicitems)
   - [C. Label QR & Antrean Scan](#c-label-qr--antrean-scan)
     - [9. `public.labels`](#9-publiclabels)
     - [10. `public.scan_pending`](#10-publicscan_pending)
   - [D. Transaksi, Relokasi & Event Log](#d-transaksi-relokasi--event-log)
     - [11. `public.trx_current`](#11-publictrx_current)
     - [12. `public.item_relocations`](#12-publicitem_relocations)
     - [13. `public.log_entry`](#13-publiclog_entry)
5. [Trigger & Fungsi Otomatis](#5-trigger--fungsi-otomatis)
6. [Fungsi / RPC Database](#6-fungsi--rpc-database)
7. [Kebijakan RLS (Row Level Security)](#7-kebijakan-rls-row-level-security)
8. [Tabel & RPC Lama yang Sudah Dihapus](#8-tabel--rpc-lama-yang-sudah-dihapus)
9. [Alur Data Utama & Pemakaian Kolom Penting](#9-alur-data-utama--pemakaian-kolom-penting)

---

## 1. Ringkasan 13 Tabel Aktif

| No | Tabel | Kolom | Kelompok | Peran |
| ---: | :--- | ---: | :--- | :--- |
| 1 | `public.users` | 4 | Auth | Kredensial login (`email`, `password_hash`). |
| 2 | `public.profiles` | 8 | Auth | Profil user, NIK, role (5 level), `approved`, `must_change_password`, `comp_code`. |
| 3 | `public.auth_sessions` | 8 | Auth | Refresh token ter-hash untuk session API standalone. |
| 4 | `public.login_attempts` | 4 | Auth | Catatan percobaan login untuk rate limiting server. |
| 5 | `public.admin_audit_log` | 7 | Audit | Jejak audit aksi keamanan admin. |
| 6 | `public.locators` | 7 | Master | Daftar rak/lokasi gudang dan `max_capacity`. |
| 7 | `public.parts_master` | 13 | Master | BOM / master data part (deskripsi, qty default, `needs_md`, dll.). |
| 8 | `public.items` | 18 | Stok | **Tabel stok operasional utama** (Inventory, Pivot, Inspection, Log, Scanner). |
| 9 | `public.labels` | 20 | Label | Histori pembuatan & status cetak label QR thermal / A4. |
| 10 | `public.scan_pending` | 15 | Staging | Antrean staging sebelum scan di-*commit* oleh `submit_scan()`. |
| 11 | `public.trx_current` | 11 | Ledger | Ledger transaksi berjalan (`IN`, `OUT`, `OUT PREPARE`, `THROW`). |
| 12 | `public.item_relocations` | 15 | Ledger | Log perpindahan barang antar lokator (`MOVE`). |
| 13 | `public.log_entry` | 9 | Log | **Event log terpusat** (`IN`, `MOVE`, `OUT`, `OUT PREPARE`, `RE`, `THROW`, `ARCHIVE`). |

---

## 2. Diagram Relasi Utama (ERD)

```mermaid
erDiagram
    users ||--|| profiles : "id -> id"
    users ||--o{ auth_sessions : "user_id"
    users ||--o{ admin_audit_log : "actor_id"

    locators ||--o{ items : "locator_id"
    locators ||--o{ scan_pending : "locator_id"
    locators ||--o{ item_relocations : "from_locator_id / to_locator_id"

    parts_master ||--o{ labels : "part"
    parts_master ||--o{ scan_pending : "part"
    parts_master ||--o{ trx_current : "part"

    labels ||--o{ labels : "recreated_from"
    labels ||--o{ scan_pending : "label_id"
    labels ||--o{ trx_current : "label_id"

    items ||--o{ item_relocations : "item_id"

    trx_current ||--o{ item_relocations : "trx_id"
    trx_current ||--o{ log_entry : "ref_trx_id"
    item_relocations ||--o{ log_entry : "ref_relocation_id"

    profiles ||--o{ labels : "created_by"
    profiles ||--o{ scan_pending : "created_by"
    profiles ||--o{ trx_current : "created_by"
    profiles ||--o{ item_relocations : "created_by"
    profiles ||--o{ log_entry : "created_by"
```

> **Kenapa tetap memakai `id` UUID walaupun ada kolom `UNIQUE`?**
> - `users.email`, `profiles.nik`, dan `locators.code` dapat berubah/di-soft-delete, sehingga FK ke UUID tetap stabil.
> - `labels.unique_code` dan `auth_sessions.token_hash` berupa string panjang (20–64 byte); memakai UUID (16 byte) menjaga ukuran index FK lebih kecil dan cepat.

---

## 3. Role Database & Keamanan Akses

| Role PostgreSQL | Login | Fungsi |
| :--- | :---: | :--- |
| `anon` | `NOLOGIN` | Tidak punya akses tabel; hanya boleh memanggil `login()` dan `register()`. |
| `authenticated` | `NOLOGIN` | Role untuk request terautentikasi; dikontrol oleh RLS & grant minimal. |
| `wms_api` | `LOGIN` | Role koneksi backend Node.js (`DATABASE_URL`). Mewarisi `authenticated`, ditambah akses ke `auth_sessions`, `login_attempts`, `admin_audit_log` (SELECT), dan fungsi helper `api_*`. |

Identitas user per transaksi diteruskan lewat session setting:

```sql
set_config('app.current_user_id', '<uuid>', true);
```

Setelah menjalankan `000_main_query.sql`, set password role API sekali:

```sql
alter role wms_api with login password 'ganti-dengan-password-kuat';
```

**Akun seed default** (login memakai NIK + password):

| NIK | Email | Password default | Role | Approved |
| :--- | :--- | :--- | :--- | :---: |
| `SUPERADMIN` | `superadmin@warehouse.local` | `superadmin123` | `super-admin` | `true` |
| `ADMIN` | `admin@warehouse.local` | `admin123` | `admin` | `true` |
| `USER` | `user@warehouse.local` | `user123` | `staff` | `true` |

---

## 4. Detail Lengkap Setiap Tabel & Kolom

### A. Autentikasi, Akun, Session & Audit

#### 1. `public.users`
Menyimpan kredensial dasar untuk login (pengganti `auth.users` Supabase).

| Kolom | Tipe | Null | Default | Key / Constraint | Keterangan |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `uuid` | NOT NULL | `gen_random_uuid()` | `PK` | ID unik akun pengguna. |
| `email` | `text` | NOT NULL | — | `UNIQUE` | Email internal akun (lowercase & trimmed). |
| `password_hash` | `text` | NOT NULL | — | — | Hash password bcrypt (`pgcrypto` / Node API). |
| `created_at` | `timestamptz` | NOT NULL | `now()` | — | Waktu pembuatan akun. |

#### 2. `public.profiles`
Profil operasional pengguna (relasi 1:1 ke `public.users`).

| Kolom | Tipe | Null | Default | Key / Constraint | Keterangan |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `uuid` | NOT NULL | — | `PK`, `FK → users.id (ON DELETE CASCADE)` | Sama dengan `users.id`. |
| `name` | `text` | NOT NULL | — | — | Nama lengkap pengguna. |
| `nik` | `text` | NOT NULL | — | `UNIQUE` | NIK pengguna; dipakai sebagai identifier login. |
| `role` | `text` | NOT NULL | `'staff'` | `CHECK (role IN ('staff', 'admin', 'user-desktop', 'admin-pc', 'super-admin'))` | Role aplikasi (5 tingkat akses). |
| `approved` | `boolean` | NOT NULL | `false` | — | `true` jika akun disetujui untuk mengakses sistem. |
| `must_change_password` | `boolean` | NOT NULL | `false` | — | `true` setelah reset password oleh admin; memaksa user ganti password. |
| `comp_code` | `text` | NULL | `NULL` | — | Kode komputer/stasiun 6 karakter uppercase (khusus `super-admin`, `admin`, `admin-pc`) untuk formula unique label QR. |
| `created_at` | `timestamptz` | NOT NULL | `now()` | — | Waktu pembuatan profil. |

#### 3. `public.auth_sessions`
Menyimpan refresh token dalam bentuk hash untuk session API standalone.

| Kolom | Tipe | Null | Default | Key / Constraint | Keterangan |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `uuid` | NOT NULL | `gen_random_uuid()` | `PK` | ID unik session. |
| `user_id` | `uuid` | NOT NULL | — | `FK → users.id (ON DELETE CASCADE)` | Pemilik session. |
| `token_hash` | `text` | NOT NULL | — | `UNIQUE` | Hash SHA-256 refresh token. |
| `created_at` | `timestamptz` | NOT NULL | `now()` | — | Waktu session dibuat. |
| `expires_at` | `timestamptz` | NOT NULL | — | — | Batas waktu berlaku refresh token. |
| `revoked_at` | `timestamptz` | NULL | `NULL` | — | Terisi saat logout / force logout / rotasi; `NULL` = aktif. |
| `user_agent` | `text` | NULL | `NULL` | — | User-Agent klien saat login. |
| `ip` | `inet` | NULL | `NULL` | — | Alamat IP klien saat login. |

#### 4. `public.login_attempts`
Mencatat percobaan login untuk rate limiting sisi server.

| Kolom | Tipe | Null | Default | Key / Constraint | Keterangan |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `uuid` | NOT NULL | `gen_random_uuid()` | `PK` | ID unik log percobaan login. |
| `identifier` | `text` | NOT NULL | — | — | NIK atau identifier/IP yang dicoba login. |
| `succeeded` | `boolean` | NOT NULL | `false` | — | Status berhasil/gagal login. |
| `created_at` | `timestamptz` | NOT NULL | `now()` | — | Waktu percobaan login. |

#### 5. `public.admin_audit_log`
Log audit tindakan keamanan admin (`reset_password`, `admin_set_comp_code`, `force_logout`, dll.).

| Kolom | Tipe | Null | Default | Key / Constraint | Keterangan |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `uuid` | NOT NULL | `gen_random_uuid()` | `PK` | ID unik entri audit. |
| `actor_id` | `uuid` | NOT NULL | — | `FK → users.id (ON DELETE CASCADE)` | Admin pelaku aksi. |
| `action` | `text` | NOT NULL | — | — | Nama aksi audit. |
| `target_id` | `uuid` | NULL | `NULL` | — | ID target aksi (opsional). |
| `metadata` | `jsonb` | NOT NULL | `'{}'::jsonb` | — | Detail tambahan JSON. |
| `ip` | `inet` | NULL | `NULL` | — | Alamat IP pemanggil. |
| `created_at` | `timestamptz` | NOT NULL | `now()` | — | Waktu aksi dilakukan. |

---

### B. Master Data & Stok Utama

#### 6. `public.locators`
Daftar rak atau lokasi penyimpanan gudang (menggunakan soft delete).

| Kolom | Tipe | Null | Default | Key / Constraint | Keterangan |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `uuid` | NOT NULL | `gen_random_uuid()` | `PK` | ID unik lokator. |
| `code` | `text` | NOT NULL | — | `uq_locators_code_active` (aktif) | Kode lokator unik di antara baris dengan `deleted_at IS NULL`. |
| `description` | `text` | NULL | `NULL` | — | Deskripsi lokator. |
| `max_capacity` | `integer` | NOT NULL | `10000` | — | Kapasitas maksimum total `qty` item `in_storage` di lokator ini. |
| `created_at` | `timestamptz` | NOT NULL | `now()` | — | Waktu dibuat. |
| `updated_at` | `timestamptz` | NOT NULL | `now()` | — | Diperbarui otomatis oleh trigger `locators_updated_at`. |
| `deleted_at` | `timestamptz` | NULL | `NULL` | — | `NULL` = aktif; non-null = soft-deleted. |

#### 7. `public.parts_master`
Master data part / BOM.

| Kolom | Tipe | Null | Default | Key / Constraint | Keterangan |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `part` | `text` | NOT NULL | — | `PK` | Kode part (uppercase). |
| `description` | `text` | NULL | `NULL` | — | Deskripsi part (`'na'` jika belum diisi). |
| `color` | `text` | NULL | `NULL` | — | Warna part/label dari BOM. |
| `qty` | `integer` | NOT NULL | `500` | `CHECK (qty >= 0)` | Qty default per box/label. |
| `from_loc` | `text` | NULL | `NULL` | — | Lokasi/proses asal dari BOM. |
| `to_loc` | `text` | NULL | `NULL` | — | Lokasi/proses tujuan dari BOM. |
| `packing` | `text` | NULL | `NULL` | — | Jenis kemasan (packing). |
| `workcentre` | `text` | NULL | `NULL` | — | Workcentre produksi. |
| `countpoint` | `boolean` | NOT NULL | `false` | — | Flag titik hitung produksi. |
| `include` | `boolean` | NOT NULL | `false` | — | Flag penyertaan pada daftar BOM aktif. |
| `needs_md` | `boolean` | NOT NULL | `false` | — | Flag apakah part wajib tracking kode bulan produksi (`MMYY` / MD). |
| `created_at` | `timestamptz` | NOT NULL | `now()` | — | Waktu ditambahkan. |
| `updated_at` | `timestamptz` | NOT NULL | `now()` | — | Diperbarui otomatis oleh trigger `parts_master_updated_at`. |

#### 8. `public.items`
Tabel stok operasional utama yang dipakai Inventory, Pivot, Inspection, Log, Scanner, dan Monitoring.

| Kolom | Tipe | Null | Default | Key / Constraint | Keterangan |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `uuid` | NOT NULL | `gen_random_uuid()` | `PK` | ID unik baris stok. |
| `locator_id` | `uuid` | NOT NULL | — | `FK → locators.id (ON DELETE CASCADE)` | Lokator tempat stok disimpan. |
| `item_name` | `text` | NOT NULL | — | — | Nama part (dapat memuat suffix `MMYY` di akhir, mis. `JJN62-4B10 1026`). |
| `qty` | `integer` | NOT NULL | — | `CHECK (qty >= 0)` | Jumlah pcs saat ini. |
| `unique_id` | `text` | NULL | `NULL` | `CHECK (NOT is_manual OR unique_id IS NULL)` | Kode unik label QR (wajib `NULL` bila `is_manual = true`). |
| `is_manual` | `boolean` | NOT NULL | `false` | — | `true` untuk input manual tanpa scan QR. |
| `md_date` | `date` | NULL | `NULL` | — | Tanggal MD eksplisit (prioritas di atas parsing suffix `MMYY`). |
| `user_nik` | `text` | NULL | `NULL` | — | NIK user yang memasukkan/terakhir memproses baris. |
| `user_name` | `text` | NULL | `NULL` | — | Nama user yang memasukkan/terakhir memproses baris. |
| `status` | `text` | NOT NULL | `'in_storage'` | `CHECK (status IN ('in_storage', 'dispatched', 'transferred'))` | Status penyimpanan stok. |
| `dispatched_at` | `timestamptz` | NULL | `NULL` | — | Waktu saat di-dispatch habis (`OUT`). |
| `dispatched_by` | `text` | NULL | `NULL` | — | NIK petugas saat `OUT`. |
| `dispatch_note` | `text` | NULL | `NULL` | — | Catatan `OUT` / `OUT PREPARE`. |
| `keterangan` | `text` | NULL | `NULL` | — | Status terakhir: `NULL` (IN awal), `'Moved from X to Y'`, `'OUT'`, `'THROW'`. |
| `throw_reason` | `text` | NULL | `NULL` | — | Alasan `THROW` (ditampilkan di Log sebagai `THROW: <reason>`). |
| `created_at` | `timestamptz` | NOT NULL | `now()` | — | Waktu masuk baris (dipertahankan saat partial move `relocate_item`). |
| `updated_at` | `timestamptz` | NOT NULL | `now()` | — | Diperbarui otomatis oleh trigger `items_updated_at`. |
| `deleted_at` | `timestamptz` | NULL | `NULL` | — | `NULL` = aktif; non-null = soft-deleted. |

---

### C. Label QR & Antrean Scan

#### 9. `public.labels`
Histori pembuatan & status cetak label QR thermal / A4.

| Kolom | Tipe | Null | Default | Key / Constraint | Keterangan |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `uuid` | NOT NULL | `gen_random_uuid()` | `PK` | ID unik label. |
| `unique_code` | `text` | NOT NULL | — | `UNIQUE` | Kode unik per label fisik. |
| `part` | `text` | NOT NULL | — | `FK → parts_master.part (ON DELETE RESTRICT)` | Part dasar di master data. |
| `qty` | `integer` | NOT NULL | — | `CHECK (qty > 0)` | Jumlah pcs pada label. |
| `md_date` | `date` | NULL | `NULL` | — | Tanggal MD (opsional). |
| `print_type` | `text` | NOT NULL | `'thermal'` | `CHECK (print_type IN ('thermal', 'a4'))` | Jenis cetak label. |
| `recreated_from` | `uuid` | NULL | `NULL` | `FK → labels.id (ON DELETE SET NULL)` | Referensi label asal jika dibuat ulang. |
| `created_by` | `uuid` | NULL | `NULL` | `FK → profiles.id (ON DELETE SET NULL)` | User pembuat label. |
| `payload` | `text` | NULL | `NULL` | — | Teks QR kanonik berformat `PRINT_NAME.QTY.UNIQUE`. |
| `mode` | `text` | NOT NULL | `'Normal'` | `CHECK (mode IN ('Normal', 'RE'))` | Mode cetak (`RE` dicatat juga ke `log_entry`). |
| `station_code` | `text` | NULL | `NULL` | — | Kode 6 karakter stasiun pencetak (diisi dari `profiles.comp_code`). |
| `batch_id` | `uuid` | NULL | `NULL` | — | ID batch pencetakan. |
| `print_status` | `text` | NOT NULL | `'created'` | `CHECK (print_status IN ('created', 'sent', 'failed', 'cancelled'))` | Status pengiriman ke printer. |
| `error_message` | `text` | NULL | `NULL` | — | Pesan error bila gagal cetak. |
| `printed_at` | `timestamptz` | NULL | `NULL` | — | Waktu berhasil dikirim ke printer. |
| `printer_name` | `text` | NULL | `NULL` | — | Nama printer pemroses batch. |
| `month_label` | `text` | NULL | `NULL` | — | Label bulan / MD yang tercetak di stiker. |
| `from_loc` | `text` | NULL | `NULL` | — | Info lokasi asal yang tercetak di stiker. |
| `to_loc` | `text` | NULL | `NULL` | — | Info lokasi tujuan yang tercetak di stiker. |
| `created_at` | `timestamptz` | NOT NULL | `now()` | — | Waktu pembuatan record. |

#### 10. `public.scan_pending`
Antrean staging sebelum hasil scan di-*commit* oleh `submit_scan()`.

| Kolom | Tipe | Null | Default | Key / Constraint | Keterangan |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `uuid` | NOT NULL | `gen_random_uuid()` | `PK` | ID antrean. |
| `locator_code` | `text` | NULL | `NULL` | — | Kode lokator hasil normalisasi (`OUT`, `OUT PREPARE`, atau kode rak). |
| `locator_id` | `uuid` | NULL | `NULL` | `FK → locators.id (ON DELETE SET NULL)` | ID lokator jika ada di `locators`. |
| `part` | `text` | NULL | `NULL` | `FK → parts_master.part (ON DELETE SET NULL)` | Kode part uppercase. |
| `description` | `text` | NULL | `NULL` | — | Deskripsi part. |
| `qty` | `integer` | NOT NULL | — | `CHECK (qty > 0)` | Jumlah pcs yang di-scan. |
| `unique_code` | `text` | NOT NULL | — | `uq_scan_pending_pending_unique` (pending) | Kode unik label hasil scan. |
| `mode` | `text` | NULL | `NULL` | — | Mode scan opsional. |
| `parse_version` | `text` | NOT NULL | `'canonical'` | `CHECK (parse_version IN ('canonical', 'legacy'))` | Versi parser QR/barcode. |
| `label_id` | `uuid` | NULL | `NULL` | `FK → labels.id (ON DELETE SET NULL)` | Referensi label jika dikenali. |
| `status` | `text` | NOT NULL | `'pending'` | `CHECK (status IN ('pending', 'committed', 'failed'))` | Status antrean. |
| `error` | `text` | NULL | `NULL` | — | Pesan error jika gagal. |
| `created_by` | `uuid` | NULL | `NULL` | `FK → profiles.id (ON DELETE SET NULL)` | User pemilik antrean. |
| `created_at` | `timestamptz` | NOT NULL | `now()` | — | Waktu masuk antrean. |
| `updated_at` | `timestamptz` | NOT NULL | `now()` | — | Diperbarui otomatis oleh trigger `scan_pending_updated_at`. |

---

### D. Transaksi, Relokasi & Event Log

#### 11. `public.trx_current`
Ledger transaksi berjalan (`IN`, `OUT`, `OUT PREPARE`, `THROW`).

| Kolom | Tipe | Null | Default | Key / Constraint | Keterangan |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `uuid` | NOT NULL | `gen_random_uuid()` | `PK` | ID unik transaksi. |
| `part` | `text` | NULL | `NULL` | `FK → parts_master.part (ON DELETE SET NULL)` | Kode part. |
| `qty` | `integer` | NOT NULL | — | `CHECK (qty > 0)` | Jumlah pcs transaksi. |
| `unique_code` | `text` | NULL | `NULL` | — | Kode unik label. |
| `locator` | `text` | NOT NULL | — | — | Kode lokator fisik atau pseudo-status (`OUT`, `THROW`). |
| `mode` | `text` | NULL | `NULL` | — | Mode/jenis transaksi. |
| `label_id` | `uuid` | NULL | `NULL` | `FK → labels.id (ON DELETE SET NULL)` | Referensi label jika ada. |
| `occurred_at` | `timestamptz` | NOT NULL | `now()` | — | Waktu terjadinya transaksi. |
| `created_by` | `uuid` | NULL | `NULL` | `FK → profiles.id (ON DELETE SET NULL)` | User pelaku transaksi. |
| `created_at` | `timestamptz` | NOT NULL | `now()` | — | Waktu baris direkam. |
| `archived_at` | `timestamptz` | NULL | `NULL` | — | Penanda waktu arsip (opsional). |

#### 12. `public.item_relocations`
Log perpindahan barang antar lokator (`MOVE`), ditulis oleh `relocate_item()`.

| Kolom | Tipe | Null | Default | Key / Constraint | Keterangan |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `uuid` | NOT NULL | `gen_random_uuid()` | `PK` | ID unik relokasi. |
| `item_id` | `uuid` | NOT NULL | — | `FK → items.id (ON DELETE CASCADE)` | Referensi `items` asal. |
| `from_locator_id` | `uuid` | NOT NULL | — | `FK → locators.id (ON DELETE CASCADE)` | Lokator asal. |
| `to_locator_id` | `uuid` | NOT NULL | — | `FK → locators.id (ON DELETE CASCADE)` | Lokator tujuan. |
| `item_name` | `text` | NOT NULL | — | — | Nama part. |
| `unique_id` | `text` | NULL | `NULL` | — | Kode unik item. |
| `qty` | `integer` | NOT NULL | — | `CHECK (qty > 0)` | Jumlah pcs dipindahkan. |
| `user_nik` | `text` | NOT NULL | — | — | NIK petugas pemindah. |
| `user_name` | `text` | NOT NULL | — | — | Nama petugas pemindah. |
| `note` | `text` | NULL | `NULL` | — | Catatan pindah. |
| `trx_id` | `uuid` | NULL | `NULL` | `FK → trx_current.id (ON DELETE SET NULL)` | Tautan opsional ke `trx_current`. |
| `part` | `text` | NULL | `NULL` | — | Kode part (opsional). |
| `unique_code` | `text` | NULL | `NULL` | — | Salinan kode unik (opsional). |
| `created_by` | `uuid` | NULL | `NULL` | `FK → profiles.id (ON DELETE SET NULL)` | ID profil pelaku. |
| `created_at` | `timestamptz` | NOT NULL | `now()` | — | Waktu perpindahan. |

#### 13. `public.log_entry`
Event log terpusat untuk semua aktivitas (`IN`, `MOVE`, `OUT`, `OUT PREPARE`, `RE`, `THROW`, `ARCHIVE`) dan sumber waktu masuk pertama (`IN`) di Inventory/Pivot/Inspection.

| Kolom | Tipe | Null | Default | Key / Constraint | Keterangan |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `id` | `uuid` | NOT NULL | `gen_random_uuid()` | `PK` | ID unik event. |
| `event_type` | `text` | NOT NULL | — | `CHECK (event_type IN ('IN', 'MOVE', 'OUT', 'OUT PREPARE', 'RE', 'THROW', 'ARCHIVE'))` | Jenis kejadian. |
| `ref_trx_id` | `uuid` | NULL | `NULL` | `FK → trx_current.id (ON DELETE SET NULL)` | Referensi `trx_current`. |
| `ref_relocation_id` | `uuid` | NULL | `NULL` | `FK → item_relocations.id (ON DELETE SET NULL)` | Referensi `item_relocations` (`MOVE`). |
| `week_ending` | `date` | NOT NULL | — | — | Tanggal *week ending* (Sabtu minggu berjalan). |
| `payload` | `jsonb` | NOT NULL | `'{}'::jsonb` | — | Detail JSON (`part`, `qty`, `unique_code`, `locator`, `to_locator`, `note`, dll.). |
| `occurred_at` | `timestamptz` | NOT NULL | `now()` | — | Waktu aktual terjadinya event. |
| `created_by` | `uuid` | NULL | `NULL` | `FK → profiles.id (ON DELETE SET NULL)` | ID profil pelaku. |
| `archived_at` | `timestamptz` | NULL | `NULL` | — | Penanda waktu arsip (opsional). |

---

## 5. Trigger & Fungsi Otomatis

| Trigger | Tabel | Timing | Fungsi | Tujuan |
| :--- | :--- | :--- | :--- | :--- |
| `locators_updated_at` | `locators` | `BEFORE UPDATE` | `set_updated_at()` | Mengisi `updated_at = now()`. |
| `items_updated_at` | `items` | `BEFORE UPDATE` | `set_updated_at()` | Mengisi `updated_at = now()`. |
| `parts_master_updated_at` | `parts_master` | `BEFORE UPDATE` | `set_updated_at()` | Mengisi `updated_at = now()`. |
| `scan_pending_updated_at` | `scan_pending` | `BEFORE UPDATE` | `set_updated_at()` | Mengisi `updated_at = now()`. |
| `items_capacity` | `items` | `BEFORE INSERT OR UPDATE` | `enforce_item_capacity()` | Menolak stok `in_storage` yang melebihi `locators.max_capacity`. |
| `items_attribution` | `items` | `BEFORE INSERT` | `set_item_attribution()` | Mengisi `user_nik` & `user_name` dari `profiles`. |
| `profiles_guard_update` | `profiles` | `BEFORE UPDATE` | `guard_profile_update()` | Mencegah user mengubah `role`, `approved`, atau `nik` dirinya sendiri. |
| `scan_pending_attribution` | `scan_pending` | `BEFORE INSERT` | `stamp_attribution()` | Mengisi `created_by`. |
| `relocation_attribution` | `item_relocations` | `BEFORE INSERT` | `stamp_attribution()` | Mengisi `user_nik`, `user_name`, `created_by`. |

---

## 6. Fungsi / RPC Database

- **Auth & API (`wms_api` / `anon`):** `current_user_id()`, `login()`, `register()`, `is_approved()`, `is_admin()`, `is_super_admin()`, `is_parts_admin()`, `api_get_credentials()`, `api_set_password_hash()`, `api_register_user()`, `api_reset_password()`, `api_write_audit_log()`.
- **Helper MD & Kapasitas:** `locator_occupancy()`, `current_week_ending()`, `get_item_md_date()`, `get_item_md_expiry_date()`.
- **Admin:** `admin_set_user()`, `admin_set_comp_code()`, `admin_delete_user()`, `admin_delete_locator()`, `set_locator_capacity()`.
- **Operasional & Pelaporan:** `get_locator_summary()`, `get_inventory_listing()`, `find_active_item_by_unique()`, `scan_item()`, `create_manual_item()`, `relocate_item()`, `create_scan_pending()`, `submit_scan()`, `submit_out_scan()`, `mark_item_throw()`, `create_print_labels()`, `update_print_label_status()`, `get_log_rows()`, `get_monitoring_events()`.

---

## 7. Kebijakan RLS (Row Level Security)

- `users`, `auth_sessions`, `login_attempts`, `admin_audit_log`: akses langsung dicabut dari `public`/`anon`/`authenticated`; hanya melalui `wms_api` / fungsi `SECURITY DEFINER`.
- `locators`, `parts_master`, `items`, `log_entry`: memakai `(select public.is_approved())` (`InitPlan` dari migrasi `022`) untuk `SELECT`.
- `labels`, `scan_pending`, `trx_current`, `item_relocations`, `log_entry`: write langsung dicabut dari `authenticated`; seluruh mutasi melalui RPC tervalidasi.

---

## 8. Tabel & RPC Lama yang Sudah Dihapus

Untuk menjaga skema tetap ramping dan tanpa duplikasi, komponen yang tidak pernah dipakai UI/alur aktif sudah dihapus dari `000_main_query.sql`, backend, dan tipe TypeScript:

- **Tabel dihapus (6):** `inventory_lot`, `throw_allocation`, `out_prepare`, `log_archive`, `output_archive`, `outbound_transactions`.
- **RPC dihapus (5):** `throw_lot()`, `get_inventory_lots()`, `archive_week()`, `dispatch_item()`, `record_label()`.

---

## 9. Alur Data Utama & Pemakaian Kolom Penting

1. **Stok aktif (`Inventory`, `Pivot`, `Inspection`)** berasal dari `public.items` (`deleted_at IS NULL` dan `upper(coalesce(keterangan, '')) NOT IN ('OUT', 'THROW')`).
2. **`time_at`** diambil dari `min(log_entry.occurred_at)` untuk event `IN` yang cocok dengan `unique_id`, fallback ke `items.created_at`.
3. **Alert MD / Non-MD** dihitung di `src/lib/md.ts`: item ber-MD hanya mengikuti status MD (kuning 2 bulan sebelum expired, merah saat expired), item non-MD mengikuti umur sejak masuk (kuning >= 2 bulan, merah >= 3 bulan).
4. **THROW** dari `Inventory` maupun `Inspection` memanggil `mark_item_throw(id, reason)`, mengubah `items.keterangan = 'THROW'` + `throw_reason`, lalu menulis ke `trx_current` dan `log_entry`.
5. **Cetak Label QR** mengambil `profiles.comp_code` lalu menyimpannya sebagai `labels.station_code` lewat `create_print_labels()`.
