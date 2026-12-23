# Data Flow — Database ke Inventory dan Log

Dokumen ini menjelaskan alur pengambilan data dari PostgreSQL sampai tampil di halaman **Inventory** (`/admin/inventory`) dan **Log** (`/admin/log`), termasuk query SQL, RLS, endpoint API, dan transformasi di browser.

Sumber kode utama:

- Frontend: `src/pages/admin/InventoryPage.tsx`, `src/pages/admin/LogOutputPage.tsx`
- API client: `src/lib/api.ts`, `src/lib/http.ts`
- Backend: `server/src/routes/items.ts`, `server/src/db.ts`
- Database: `supabase/migrations/000_main_query.sql`, `supabase/migrations/022_rls_initplan.sql`

---

## 1. Arsitektur umum

```mermaid
flowchart LR
  subgraph B["Browser — Vite SPA"]
    INV["InventoryPage.tsx<br/>/admin/inventory"]
    LOG["LogOutputPage.tsx<br/>/admin/log"]
    APIC["api.ts<br/>getInventoryListing / getInventoryTotals / getInventoryFacets<br/>getLogData / getLogFacets"]
    HTTP["http.ts<br/>fetch + cookie + dedupe in-flight"]
    VIRT["useVirtualRows<br/>DOM hanya merender baris terlihat"]
  end

  subgraph S["Server — Fastify"]
    ROUTE["routes/items.ts<br/>/api/inventory/* & /api/items/log-*"]
    AUTH["preHandler requireOperational<br/>authUser(request) -> userId"]
    WU["withUser(userId)<br/>BEGIN<br/>set_config role=authenticated<br/>set_config app.current_user_id<br/>COMMIT"]
  end

  subgraph D["PostgreSQL — database wms"]
    RLS["RLS SELECT policy<br/>USING ((SELECT public.is_approved()))"]
    TAB[(tables<br/>items, locators, parts_master<br/>log_entry, profiles)]
  end

  INV -->|"loadData / loadTotals / facet popover"| APIC
  LOG -->|"loadData / polling 30s / facet popover"| APIC
  APIC --> HTTP
  HTTP -->|"GET /api/..."| ROUTE
  ROUTE --> AUTH
  AUTH --> WU
  WU --> RLS
  RLS --> TAB
  TAB -->|"rows"| ROUTE
  ROUTE -->|"JSON"| HTTP
  HTTP -->|"data"| APIC
  APIC -->|"rows ter-map"| INV
  APIC -->|"rows ter-map"| LOG
  INV --> VIRT
  LOG --> VIRT
```

### Siklus akses database (berlaku untuk semua endpoint baca di bawah)

```mermaid
sequenceDiagram
  participant B as Browser
  participant F as Fastify
  participant P as pg Pool
  participant D as PostgreSQL

  B->>F: GET /api/... (cookie JWT)
  F->>F: requireOperational + authUser -> userId
  F->>P: pool.connect()
  F->>D: BEGIN
  F->>D: SELECT set_config('role','authenticated',true), set_config('app.current_user_id', userId, true)
  F->>D: SELECT ... FROM public.items / log_entry / ...
  D->>D: RLS policy: USING ((SELECT public.is_approved()))
  D-->>F: rows
  F->>D: COMMIT
  F-->>B: JSON response
```

Catatan RLS:

- `is_approved()` mengecek `profiles.approved = true` untuk `current_user_id()`.
- Sebelum migrasi `022_rls_initplan.sql`, policy memakai `USING (is_approved())` sehingga fungsi terpanggil per baris.
- Setelah `022_rls_initplan.sql`, policy `items_approved_read`, `log_entry_read`, `locators_approved_read`, dan `parts_master_read` memakai `USING ((SELECT public.is_approved()))` agar dievaluasi sekali per query (InitPlan).
- Semua query tetap berjalan sebagai role `authenticated`, bukan superuser/owner.

---

## 2. Flowchart Inventory

```mermaid
flowchart TD
  A["Buka /admin/inventory"] --> B["InventoryPage mount"]
  B --> L["loadData()"]
  B --> T["loadTotals()"]
  B --> F["Open facet popover kolom"]

  subgraph LIST["Listing"]
    L --> LQ["getInventoryListing({<br/>scope: recent | full,<br/>from, q, filters<br/>})"]
    LQ --> LEP["GET /api/inventory/listing"]
    LEP --> LW["withUser(userId)<br/>requireOperational"]
    LW --> LSQL["SQL CTE:<br/>1. active_uniques<br/>2. first_in<br/>3. listing"]
    LSQL --> LJOIN["items<br/>LEFT JOIN locators ON locators.id = items.locator_id<br/>LEFT JOIN parts_master ON parts_master.part = items.item_name<br/>LEFT JOIN first_in ON unique_code"]
    LJOIN --> LFILTER["WHERE deleted_at IS NULL<br/>AND upper(coalesce(keterangan,'')) NOT IN ('OUT','THROW')"]
    LFILTER --> LDATE{"scope=recent<br/>dan tanpa q/filter?"}
    LDATE -->|"Ya"| LDATEREC["created_at >= from<br/>atau now() - interval '1 month'"]
    LDATE -->|"Tidak (full / ada q / filter)"| LDATEFULL["Tanpa batas tanggal"]
    LDATEREC --> LOUT
    LDATEFULL --> LOUT
    LOUT["SELECT id, locator, part, description,<br/>qty, keterangan, unique_code, md_date, is_manual, created_at<br/>ORDER BY created_at ASC — TANPA LIMIT"]
    LOUT --> LMAP["api.ts getInventoryListing:<br/>map field null -> default<br/>md = getMdToken(part, unique_code, md_date)<br/>time = formatExportTime(created_at)"]
    LMAP --> LUI["InventoryPage rows<br/>useVirtualRows render"]
  end

  subgraph TOTAL["Totals"]
    T --> TQ["getInventoryTotals()"]
    TQ --> TEP["GET /api/inventory/listing-totals"]
    TEP --> TW["withUser(userId)"]
    TW --> TS["SELECT count(*) AS total_items,<br/>coalesce(sum(qty),0) AS total_qty<br/>FROM items<br/>WHERE deleted_at IS NULL<br/>AND keterangan NOT IN ('OUT','THROW')"]
    TS --> TUI["Kartu total_items & total_qty"]
  end

  subgraph FACET["Facet popover"]
    F --> FQ["getInventoryFacets(column)<br/>column: locator | part | description | qty | time"]
    FQ --> FEP["GET /api/inventory/listing-facets?column=..."]
    FEP --> FW["withUser(userId)"]
    FW --> FS["CTE yang sama dengan listing<br/>SELECT DISTINCT ekspresi kolom AS value<br/>FROM listing ORDER BY value"]
    FS --> FUI["string[] nilai facet<br/>(di-cache di state facetValues)"]
  end
```

### Detail SQL Inventory

**`inventoryBaseCte`** (`server/src/routes/items.ts:179-216`)

1. `active_uniques`

   ```sql
   select distinct upper(trim(i.unique_id)) as unique_code
   from public.items i
   where i.deleted_at is null
     and upper(coalesce(i.keterangan, '')) not in ('OUT', 'THROW')
     and nullif(trim(coalesce(i.unique_id, '')), '') is not null
   ```
2. `first_in` — mengambil waktu masuk paling awal dari log `IN`

   ```sql
   select upper(trim(coalesce(le.payload ->> 'unique_code', ''))) as unique_code,
          min(le.occurred_at) as occurred_at
   from public.log_entry le
   join active_uniques au on au.unique_code = upper(trim(coalesce(le.payload ->> 'unique_code', '')))
   where le.event_type = 'IN'
   group by upper(trim(coalesce(le.payload ->> 'unique_code', '')))
   ```
3. `listing` — menggabungkan item aktif dengan locator, deskripsi parts_master, dan `first_in`

   ```sql
   select
     i.id,
     l.code as locator,
     i.item_name as part,
     coalesce(nullif(trim(pm.description), ''), 'na') as description,
     i.qty,
     i.keterangan,
     i.unique_id as unique_code,
     i.md_date,
     i.is_manual,
     coalesce(fi.occurred_at, i.created_at) as created_at
   from public.items i
   left join public.locators l on l.id = i.locator_id
   left join public.parts_master pm on pm.part = i.item_name
   left join first_in fi on fi.unique_code = upper(trim(i.unique_id))
   where i.deleted_at is null
     and upper(coalesce(i.keterangan, '')) not in ('OUT', 'THROW')
   ```
4. Query akhir listing (`items.ts:726-740`)

   ```sql
   select id, locator, part, description, qty, keterangan,
          unique_code, md_date, is_manual, created_at
   from listing
   [where ...]
   order by created_at asc
   ```

### Filter & pencarian Inventory

| Input UI               | Parameter HTTP                   | Diterapkan pada                                                                                                                    |
| ---------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `scope` recent/full  | `scope`                        | recent + tanpa search/filter → batasi `created_at`; full / ada search/filter → tanpa batas tanggal                             |
| Rentang tanggal recent | `from`                         | `created_at >= $from` pada CTE `listing`                                                                                       |
| Global search          | `q`                            | `lower(coalesce(...)) like '%q%'` pada `locator`, `part`, `description`, `unique_code`, `time_text`, `md_date::text` |
| Filter kolom           | `filter_<column>` (JSON array) | `expression = any($n::text[])` pada `locator`, `part`, `description`, `qty::text`, `time_text`                         |

### Sumber data Inventory per kolom

| Kolom UI        | Asal database                                              | Transformasi                                      |
| --------------- | ---------------------------------------------------------- | ------------------------------------------------- |
| `locator`     | `locators.code`                                          | fallback `''`                                   |
| `part`        | `items.item_name`                                        | fallback `''`                                   |
| `description` | `parts_master.description`                               | `coalesce(nullif(trim(description), ''), 'na')` |
| `qty`         | `items.qty`                                              | fallback `0`                                    |
| `keterangan`  | `items.keterangan`                                       | fallback `''`                                   |
| `unique_code` | `items.unique_id`                                        | fallback `''`                                   |
| `md`          | `items.md_date` + token MD dari `part`/`unique_code` | `getMdToken(...)` di `api.ts`                 |
| `is_manual`   | `items.is_manual`                                        | langsung                                          |
| `time`        | `coalesce(first_in.occurred_at, items.created_at)`       | `formatExportTime(created_at)` di `api.ts`    |

---

## 3. Flowchart Log

```mermaid
flowchart TD
  A["Buka /admin/log"] --> B["LogOutputPage mount"]
  B --> STATE["State awal:<br/>showFull=false<br/>from = hari ini - 14 hari<br/>to = hari ini<br/>search debounce 300ms"]
  STATE --> LD["loadData()"]
  B --> POLL["setInterval 30s + visibilitychange<br/>hanya jalan saat tab visible"]
  POLL --> LD

  LD --> DR{"useDateRange?<br/>!showFull && (rangeCustom || !hasActiveFilter)"}
  DR -->|"Ya"| QRY["getLogData({<br/>from: rangeStart(from),<br/>to: rangeEnd(to),<br/>markDeletedUsers: isAdmin || isSuperAdmin,<br/>q, filters<br/>})"]
  DR -->|"Tidak (showFull / filter aktif)"| QRYF["getLogData({<br/>from: undefined, to: undefined,<br/>markDeletedUsers, q, filters<br/>})"]

  QRY --> EP["GET /api/items/log-raw"]
  QRYF --> EP
  EP --> AUTH["withUser(userId)<br/>requireOperational"]
  AUTH --> COND["Bangun kondisi SQL:<br/>deleted_at IS NULL<br/>AND (<br/>  created_at dalam from/to<br/>  OR (keterangan ILIKE 'THROW'<br/>      AND updated_at dalam from/to)<br/>)<br/>+ q like '%...%'<br/>+ filter = any($n::text[])"]

  COND --> TX1["withUser transaksi #1"]
  TX1 --> STD["Query standard:<br/>SELECT items.*,<br/>json_build_object('code', locators.code) AS locators<br/>FROM items LEFT JOIN locators<br/>WHERE kondisi<br/>ORDER BY items.created_at DESC"]
  TX1 --> THROW["Query throwLogs:<br/>SELECT payload, created_by, occurred_at<br/>FROM log_entry<br/>WHERE event_type='THROW'<br/>AND occurred_at dalam from/to<br/>ORDER BY occurred_at DESC"]

  AUTH --> PROF{"markDeletedUsers = true?"}
  PROF -->|"Ya"| TX2["withUser transaksi #2:<br/>SELECT id, nik, name FROM profiles"]
  PROF -->|"Tidak"| NOPROF["profiles = null"]

  STD --> RESP["Response JSON:<br/>{ standard, throws: [], throwLogs, profiles }"]
  THROW --> RESP
  TX2 --> RESP
  NOPROF --> RESP

  RESP --> MERGE["getLogData di api.ts:<br/>1. gabung standard + throws, dedupe by id<br/>2. sort descending berdasarkan eventTime<br/>3. eventTime = updated_at jika THROW, else created_at"]
  MERGE --> ACTOR["Buat peta aktor THROW:<br/>log_entry.payload.unique_code / part<br/>-> nik, user_name, created_by<br/>lengkapi dari profiles by id"]
  ACTOR --> MAP["mapExportRow(row, today):<br/>Time = formatExportTime(eventTime)<br/>Notes kosong -> 'IN'; THROW -> 'THROW: alasan'<br/>baris THROW: NIK/User Name dari peta aktor<br/>jika markDeletedUsers & NIK tidak ada di profiles:<br/>Status = 'Non-Active'"]
  MAP --> UI["LogOutputPage rows<br/>useVirtualRows render"]

  B --> FC["Open facet popover kolom"]
  FC --> FQ["getLogFacets(column)"]
  FQ --> FEP["GET /api/items/log-facets?column=..."]
  FEP --> FW["withUser(userId)"]
  FW --> FSQL["SELECT DISTINCT logFilterColumns[column] AS value<br/>FROM items i<br/>LEFT JOIN locators l ON l.id = i.locator_id<br/>WHERE i.deleted_at IS NULL<br/>ORDER BY value"]
  FSQL --> FUI["string[] nilai facet<br/>(cache di state facetValues)"]
```

### Detail SQL Log

**Endpoint `GET /api/items/log-raw`** (`server/src/routes/items.ts:361-460`)

1. Kondisi utama:

   ```sql
   i.deleted_at is null
   and (
     (
       ($1::timestamptz is null or i.created_at >= $1)
       and ($2::timestamptz is null or i.created_at <= $2)
     )
     or (
       i.keterangan ilike 'THROW'
       and ($1::timestamptz is null or i.updated_at >= $1)
       and ($2::timestamptz is null or i.updated_at <= $2)
     )
   )
   ```

   `$1 = from`, `$2 = to`. Jika `from`/`to` null, batas tanggal tidak diterapkan.
2. Search `q`:

   ```sql
   lower(coalesce(i.item_name, '')) like $q
   or lower(coalesce(i.unique_id, '')) like $q
   or lower(coalesce(l.code, '')) like $q
   or lower(coalesce(i.user_name, '')) like $q
   or lower(logStatusSql()) like $q
   or lower(logNotesSql()) like $q
   or lower(timeDisplaySql(logTimeExpr)) like $q
   ```

   dengan `$q = '%' || lower(q) || '%'`.
3. Filter kolom (`logFilterColumns`, `items.ts:257-268`) memakai `= any($n::text[])`:
   `part`, `qty::text`, `unique_id`, `locator.code`, `timeDisplaySql(logTimeExpr)`, `logNotesSql()`, `logMdSql()`, `logStatusSql()`, `user_nik`, `user_name`.
4. Query standard:

   ```sql
   select i.*, json_build_object('code', l.code) as locators
   from public.items i
   left join public.locators l on l.id = i.locator_id
   where <kondisi>
   order by i.created_at desc
   ```
5. Query `throwLogs`:

   ```sql
   select payload, created_by, occurred_at
   from public.log_entry
   where event_type = 'THROW'
     and ($1::timestamptz is null or occurred_at >= $1)
     and ($2::timestamptz is null or occurred_at <= $2)
   order by occurred_at desc
   ```
6. Query `profiles` (hanya jika `markDeletedUsers=true`):

   ```sql
   select id, nik, name from public.profiles
   ```
7. Response: `{ standard, throws: [], throwLogs, profiles }`.

**Endpoint `GET /api/items/log-facets`** (`items.ts:462-476`)

```sql
select distinct <logFilterColumns[column]> as value
from public.items i
left join public.locators l on l.id = i.locator_id
where i.deleted_at is null
order by value
```

**Catatan penting tentang sumber baris Log:**

- Baris utama halaman Log berasal dari **`items`** (kondisi item saat ini), bukan dari `log_entry`.
- `log_entry` dipakai untuk:
  1. `throwLogs` (`event_type = 'THROW'`) guna melengkapi aktor/NIK/nama pada baris THROW.
  2. Pencarian aktor jika data user sudah dihapus dari `profiles`.
- `get_log_rows()` / `/api/logs/rows` bukan endpoint yang dipakai halaman `/admin/log`.

### Sumber data Log per kolom (setelah `mapExportRow`)

| Kolom UI      | Asal database                                                       | Transformasi                                                              |
| ------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `Time`      | `items.updated_at` (jika THROW) atau `items.created_at`         | `formatExportTime` di `api.ts`                                        |
| `Part`      | `items.item_name`                                                 | `mapExportRow`                                                          |
| `Qty`       | `items.qty`                                                       | `mapExportRow`                                                          |
| `Unique`    | `items.unique_id`                                                 | `mapExportRow`                                                          |
| `Locator`   | `locators.code` (via `locators` JSON)                           | `mapExportRow`                                                          |
| `Notes`     | `items.keterangan` + `items.throw_reason`                       | kosong → `IN`; `THROW` → `THROW: alasan`                          |
| `MD`        | token MD `items.item_name` / `items.md_date`                    | `mapExportRow`                                                          |
| `Status`    | `items.md_date`/MD + `profiles` (jika admin)                    | `Expired`/`Active`; `Non-Active` jika NIK tidak ada di `profiles` |
| `NIK`       | `items.user_nik`; fallback aktor `log_entry.payload.user_nik`   | override untuk baris THROW                                                |
| `User Name` | `items.user_name`; fallback aktor dari `throwLogs`/`profiles` | override untuk baris THROW                                                |

---

## 4. Peta komponen & fungsi

| Lapisan          | Komponen / fungsi                                                       | File                                                                     | Peran                                                                                |
| ---------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| UI Inventory     | `InventoryPage`                                                       | `src/pages/admin/InventoryPage.tsx`                                    | memanggil listing, totals, facets; debounce 300ms; tabel virtual                     |
| UI Log           | `LogOutputPage`                                                       | `src/pages/admin/LogOutputPage.tsx`                                    | memanggil log-raw + facets; polling 30s; filter client `Non-Active`; tabel virtual |
| Client Inventory | `getInventoryListing`, `getInventoryTotals`, `getInventoryFacets` | `src/lib/api.ts:570-616`                                               | memanggil endpoint, mapping baris dan facet                                          |
| Client Log       | `getLogData`, `getLogFacets`                                        | `src/lib/api.ts:349-485`                                               | memanggil log-raw, merge/sort/mapping `ExportRow`                                  |
| HTTP             | `http.get`                                                            | `src/lib/http.ts`                                                      | request JSON dengan cookie, dedupe in-flight                                         |
| API Inventory    | route `/api/inventory/listing`                                        | `server/src/routes/items.ts:668-745`                                   | CTE `inventoryBaseCte` + filter + order                                            |
| API Totals       | route `/api/inventory/listing-totals`                                 | `server/src/routes/items.ts:747-764`                                   | `count(*)` dan `sum(qty)` item aktif                                             |
| API Facets       | route `/api/inventory/listing-facets`                                 | `server/src/routes/items.ts:766-779`                                   | distinct nilai kolom dari CTE listing                                                |
| API Log          | route `/api/items/log-raw`                                            | `server/src/routes/items.ts:361-460`                                   | query items+locators, log THROW, profiles                                            |
| API Log facets   | route `/api/items/log-facets`                                         | `server/src/routes/items.ts:462-476`                                   | distinct nilai kolom log                                                             |
| Auth/RLS         | `withUser`                                                            | `server/src/db.ts:27-48`                                               | transaksi + set role `authenticated` + `app.current_user_id`                     |
| RLS helper       | `is_approved`, policy SELECT                                          | `supabase/migrations/000_main_query.sql:319`, `022_rls_initplan.sql` | membatasi baris berdasarkan profil approved                                          |

---

## 5. Catatan performa & perilaku saat ini

- Tidak ada pagination/LIMIT di kedua endpoint; seluruh baris dikirim ke browser lalu tabel memakai virtualisasi DOM (`useVirtualRows`).
- `Inventory` selalu memuat listing + totals secara paralel saat mount; facet diambil saat popover dibuka dan di-cache per kolom.
- `Log` memuat ulang data tiap 30 detik saat tab terlihat.
- Pencarian/filter berjalan di server kecuali filter `Non-Active` yang diproses di client setelah `markDeletedUsers` mengaktifkan pengambilan `profiles`.
- Sebelum migrasi `022_rls_initplan.sql`, `is_approved()` dievaluasi per baris oleh RLS. Setelah migrasi, policy SELECT pada 4 tabel utama memakai scalar subquery agar planner dapat mengevaluasinya sekali per query.
