# Data Flow & Dokumentasi Teknis — Pivot Item Recomendation

Dokumen ini menjelaskan arsitektur, sumber tabel database, cara pengambilan data, dan alur data (data flow) untuk fitur **Pivot Item Recomendation** pada halaman Admin (`/admin/pivot`).

Sumber kode utama:

- Frontend UI: `src/pages/admin/PivotPage.tsx`
- Routing & Sidebar: `src/App.tsx`, `src/components/AdminLayout.tsx`
- API Client: `src/lib/api.ts`, `src/lib/http.ts`
- Backend API: `server/src/routes/items.ts`, `server/src/db.ts`
- Database & RLS: `supabase/migrations/000_main_query.sql`, `supabase/migrations/021_inventory_entry_time.sql`, `supabase/migrations/022_rls_initplan.sql`
- Referensi pola akses data: `supabase/data-flow.md`

---

## 1. Tujuan & Ringkasan Fitur

Halaman **Pivot** (`/admin/pivot`) membantu tim admin menentukan prioritas pengambilan barang secara **FIFO (First-In, First-Out)** berdasarkan part number:

- **Tampilan awal:** menampilkan tipografi **"Lokator Recomendation"** + **"input part number"** di atas 1 search bar (tanpa placeholder) di tengah layar.
- **Saat mencari part number:** search bar bergeser ke atas, tombol **Reset** di header aktif, lalu layar terbagi dua:
  - **Kiri (Tabel FIFO, tidak full page, semua kolom rata kiri):** `LOCATOR` (dengan badge `FIFO #1` pada baris terlama), `QUANTITY`, dan `WAKTU MASUK` (format tanggal, bulan, tahun saja).
  - **Kanan (Item Recommendations):** daftar part number aktif yang cocok dengan input (prioritas awalan/prefix yang sama di paling atas), lengkap dengan jumlah lokator dan total stok, sehingga pengguna cukup klik varian part yang diinginkan.
- **Eksklusi:** item berstatus `OUT`, `THROW`, terhapus (`deleted_at IS NOT NULL`), atau `qty <= 0` tidak dihitung maupun ditampilkan.

---

## 2. Tabel Database yang Digunakan

Fitur ini membaca langsung dari database PostgreSQL (`wms`) dengan skema yang sama seperti halaman **Inventory** (`supabase/data-flow.md`), menggunakan 4 tabel:

| Tabel | Peran di Fitur Pivot | Kolom yang Dipakai |
| --- | --- | --- |
| `public.items` | Sumber utama stok aktif inventory | `locator_id`, `item_name`, `qty`, `unique_id`, `keterangan`, `created_at`, `deleted_at` |
| `public.locators` | Mengambil kode lokasi rak/lokator | `id`, `code` |
| `public.log_entry` | Mengambil waktu masuk pertama kali ke warehouse | `event_type` (`'IN'`), `payload ->> 'unique_code'`, `occurred_at` |
| `public.parts_master` | Mengambil deskripsi part untuk panel rekomendasi kanan | `part`, `description` |

### Syarat Filter Inventory Aktif

Semua query Pivot memakai filter yang konsisten dengan Inventory:

```sql
i.deleted_at is null
and upper(coalesce(i.keterangan, '')) not in ('OUT', 'THROW')
and i.qty > 0
```

### RLS & Akses Database

Mengikuti pola di `supabase/data-flow.md`:

- Kedua endpoint dilindungi middleware `preHandler: requireOperational`.
- Query dijalankan melalui `withUser(user.id, ...)` (`server/src/db.ts`) dalam transaksi yang mengeksekusi:
  ```sql
  select set_config('role', 'authenticated', true),
         set_config('app.current_user_id', $1, true)
  ```
- Policy RLS `SELECT` (`022_rls_initplan.sql`) mengevaluasi `USING ((SELECT public.is_approved()))` sekali per query (InitPlan).

---

## 3. Cara Pengambilan Data & Query SQL

Halaman Pivot **tidak** memanggil `/api/inventory/listing` (yang memproses seluruh stok aktif terlebih dahulu), melainkan memakai dua endpoint khusus yang menyaring `item_name` sejak CTE pertama agar eksekusi tetap cepat pada data besar.

### 3.1 Tabel Kiri — `GET /api/inventory/pivot`

Parameter query:

- `part` (wajib, non-empty string)
- `exact` (opsional: `'true' | 'false'`)
  - Saat user mengetik bebas di search bar (`exact` tidak diset / `false`): mencocokkan substring `strpos(lower(i.item_name), $1) > 0`.
  - Saat user mengklik item dari panel **Item Recommendations** di kanan (`exact=true`): mencocokkan persis `lower(trim(i.item_name)) = $1`.

Alur CTE SQL (`server/src/routes/items.ts:790-842`):

1. **`matched_items`** — Menyaring `public.items` yang masih aktif (`deleted_at IS NULL`, bukan `OUT`/`THROW`, `qty > 0`) dan cocok dengan `part` yang dicari.
2. **`matched_uniques`** — Mengambil daftar `unique_code` unik khusus dari `matched_items` saja (bukan seluruh tabel `items`).
3. **`first_in`** — Mencari `min(le.occurred_at)` dari `public.log_entry` untuk `event_type = 'IN'` berdasarkan `matched_uniques` menggunakan partial index `idx_log_entry_in_unique`.
4. **Agregasi & Urutan FIFO Akhir:**
   ```sql
   select
     coalesce(l.code, '-') as locator,
     sum(mi.qty)::int as qty,
     min(coalesce(fi.occurred_at, mi.created_at)) as first_in_at
   from matched_items mi
   left join public.locators l on l.id = mi.locator_id
   left join first_in fi on fi.unique_code = upper(trim(mi.unique_id))
   group by l.id, l.code
   order by min(coalesce(fi.occurred_at, mi.created_at)) asc, l.code asc
   ```
   - `coalesce(fi.occurred_at, mi.created_at)` memastikan waktu masuk diambil dari transaksi `IN` paling awal di warehouse (dan jatuh ke `items.created_at` untuk item manual atau item tanpa `unique_id`), termasuk mempertahankan waktu masuk asli setelah relokasi (`MOVE`).
   - `ORDER BY ... ASC` menempatkan lokator dengan waktu masuk **paling lama di paling atas** dan **paling baru di paling bawah**.

### 3.2 Panel Kanan — `GET /api/inventory/pivot-suggestions`

Parameter query:

- `q` (wajib, non-empty string)

Query SQL (`server/src/routes/items.ts:844-872`):

```sql
select
  i.item_name as part,
  coalesce(nullif(trim(pm.description), ''), 'na') as description,
  sum(i.qty)::int as total_qty,
  count(distinct i.locator_id)::int as locator_count
from public.items i
left join public.parts_master pm on pm.part = i.item_name
where i.deleted_at is null
  and upper(coalesce(i.keterangan, '')) not in ('OUT', 'THROW')
  and i.qty > 0
  and strpos(lower(i.item_name), $1) > 0
group by i.item_name, pm.description
order by
  (lower(i.item_name) like $2 escape '\') desc,
  i.item_name asc
limit 50
```

- `$1` = query huruf kecil (contoh: `'jkg'`), `$2` = pola prefix escaped (contoh: `'jkg%'`).
- Klausa `(lower(i.item_name) like $2 escape '\') desc` memastikan part yang **diawali** oleh kata kunci muncul di paling atas (misal mengetik `jkg` langsung memunculkan seluruh part berawalan `JKG...`), dibatasi maksimal 50 part agar tetap ringan.

---

## 4. Data Flow Lengkap

### 4.1 Flowchart UI & Pengambilan Data

```mermaid
flowchart TD
  A["Buka /admin/pivot"] --> B["State awal (hasSearched = false)<br/>Tampil judul: Lokator Recomendation / input part number<br/>+ 1 search bar tanpa placeholder"]
  B --> C{"User mengetik part number<br/>(debounce 250ms) atau tekan Enter?"}
  C -->|"Kosong"| B
  C -->|"Terisi (mis. 'jkg')"| D["hasSearched = true<br/>Search bar geser ke atas"]

  D --> E["runSearch(part, exact=false)"]
  E --> F["Paralel API Call"]
  F --> G["GET /api/inventory/pivot?part=jkg<br/>-> getInventoryPivot()"]
  F --> H["GET /api/inventory/pivot-suggestions?q=jkg<br/>-> getInventoryPivotSuggestions()"]

  G --> G1["SQL CTE: matched_items -> matched_uniques -> first_in<br/>Filter aktif (non-OUT, non-THROW, qty > 0)<br/>Group by locator, Order by first_in_at ASC"]
  G1 --> G2["Browser formatPivotDate()<br/>-> DD MMM YYYY (Asia/Jakarta)"]
  G2 --> G3["Tabel Kiri (3 kolom rata kiri)<br/>LOCATOR | QUANTITY | WAKTU MASUK<br/>Baris #1 diberi badge FIFO #1"]

  H --> H1["SQL Group by item_name<br/>Prioritas prefix like 'jkg%' DESC, limit 50"]
  H1 --> H2["Panel Kanan: Item Recommendations<br/>Part + Deskripsi + Jumlah Locator & Total Qty"]

  H2 -->|"User klik salah satu part<br/>(mis. 'JKG-01')"| I["Input search bar diisi 'JKG-01'<br/>Panggil GET /api/inventory/pivot?part=JKG-01&exact=true<br/>Panel kanan tetap menjaga list rekomendasi"]
  I --> G1

  D -->|"User klik Reset di header"| R["Clear input, rows, suggestions<br/>Kembali ke state awal & fokus ke search bar"]
  R --> B
```

### 4.2 Sequence Diagram

```mermaid
sequenceDiagram
  actor U as Admin
  participant UI as PivotPage.tsx
  participant API as api.ts / http.ts
  participant S as Fastify (items.ts)
  participant DB as PostgreSQL (wms)

  U->>UI: Ketik "jkg" di search bar
  UI->>UI: Debounce 250ms / Submit, set hasSearched=true
  par Ambil daftar lokator FIFO
    UI->>API: getInventoryPivot("jkg", { exact: false })
    API->>S: GET /api/inventory/pivot?part=jkg
    S->>DB: withUser -> matched_items + first_in (log_entry IN)
    DB-->>S: rows (locator, qty, first_in_at) urut ASC
    S-->>API: JSON rows
    API-->>UI: formatPivotDate() -> tanggal bulan tahun
  and Ambil rekomendasi part
    UI->>API: getInventoryPivotSuggestions("jkg")
    API->>S: GET /api/inventory/pivot-suggestions?q=jkg
    S->>DB: withUser -> group by item_name, prefix match dulu
    DB-->>S: rows (part, description, total_qty, locator_count)
    S-->>API: JSON suggestions
    API-->>UI: daftar rekomendasi di panel kanan
  end

  U->>UI: Klik salah satu item (mis. "JKG-01") di panel kanan
  UI->>UI: Isi search bar dengan "JKG-01"
  UI->>API: getInventoryPivot("JKG-01", { exact: true })
  API->>S: GET /api/inventory/pivot?part=JKG-01&exact=true
  S->>DB: withUser -> exact match lower(trim(item_name))
  DB-->>S: rows FIFO khusus "JKG-01"
  S-->>API: JSON rows
  API-->>UI: Update tabel kiri (daftar kanan tetap ada)
```

---

## 5. Transformasi di Browser & Komponen UI

### Transformasi Data (`src/lib/api.ts`)

- `getInventoryPivot(part, options)` memetakan setiap baris dari backend menjadi:
  - `locator`: fallback `'-'`
  - `qty`: `Number(row.qty ?? 0)`
  - `first_in_at`: timestamp ISO asli dari DB
  - `first_in_display`: hasil `formatPivotDate(row.first_in_at)` menggunakan `Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric' })` (hanya **tanggal, bulan, tahun**, contoh: `10 Nov 2026`).
- `getInventoryPivotSuggestions(q)` memetakan `part`, `description`, `total_qty`, dan `locator_count`.
- Seluruh request `GET` melalui `http.get` (`src/lib/http.ts`) otomatis melakukan deduplikasi *in-flight* jika URL + query identik.

### Guard & Performa UI (`src/pages/admin/PivotPage.tsx`)

- **Race condition guard:** `requestSeqRef` (tabel lokator) dan `suggestionSeqRef` (panel rekomendasi) memastikan respons dari request lama yang datang terlambat tidak menimpa hasil ketikan terbaru.
- **Virtualisasi tabel:** memakai `useVirtualRows` (`rowHeight: 40`, `overscan: 12`) agar tetap ringan jika suatu part tersebar di banyak lokator.
- **Satu elemen `<input>` persisten:** posisi search bar bergerak dari tengah ke atas melalui transisi CSS (`transition-[padding]` & `transition-[max-width]`) tanpa unmount `<input>`, sehingga kursor dan fokus tidak terputus saat pengguna mengetik.

---

## 6. Peta File & Simbol

| Lapisan | File | Simbol / Route | Peran |
| --- | --- | --- | --- |
| Route App | `src/App.tsx` | `/admin/pivot` (`PivotPage`) | Mendaftarkan halaman di area admin (`adminOnly`) |
| Navigasi | `src/components/AdminLayout.tsx` | `ADMIN_NAV_ITEMS`, `SUPER_ADMIN_NAV_ITEMS` | Menu **Pivot** setelah Monitoring Page, sebelum Inventory |
| UI Page | `src/pages/admin/PivotPage.tsx` | `PivotPage` | UI awal, transisi search bar, tabel FIFO kiri, panel rekomendasi kanan |
| API Client | `src/lib/api.ts` | `getInventoryPivot`, `getInventoryPivotSuggestions` | Fetch JSON & format tanggal `DD MMM YYYY` |
| Backend API | `server/src/routes/items.ts` | `/api/inventory/pivot`, `/api/inventory/pivot-suggestions` | Query CTE FIFO & query rekomendasi part aktif |
| Test Route | `server/src/routes/routes.test.ts` | `returns FIFO-ordered pivot recommendations...` | Verifikasi validasi, filter `OUT`/`THROW`, `exact`, dan suggestions |

