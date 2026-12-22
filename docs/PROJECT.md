# Project Specification & Progress Log: "Warehouse Management System" (Printec)

A mobile-first warehouse scanning web application for rugged Android handhelds (Zebra TC26, etc. with hardware keyboard-wedge barcode scanners) and smartphone cameras.

---

## 1. Tech Stack & Environment

- **Frontend**: Vite 5 + React 18 + TypeScript + Tailwind CSS (proper PostCSS build) + React Router v6
- **Database & Auth**: Supabase (PostgreSQL with Row Level Security, RPC for aggregated summaries, one auth user per staff member via name + NIK + shared password)
- **Scanning**:
  - Hardware keyboard-wedge barcode scanner (Enter-terminated, debounce-protected)
  - Camera scanning via `html5-qrcode` with viewfinder lifecycle preservation
  - Web Audio API synthesizer for instant warehouse acoustic feedback (success chime, duplicate double buzz, error tone)
- **QR Generation & Presentation**:
  - Full-screen high-contrast Vector SVG QR viewer with crisp edge rendering (`shape-rendering: crispEdges`)
  - Screen Wake Lock API (`navigator.wakeLock`) to keep display active during handheld cross-scanning
- **Export**: `xlsx` (SheetJS) with multi-locator global export
- **Testing**: `vitest` (85 unit tests covering macro-parity scan directives and staging flow, locator normalization, QR roundtrip, Excel-format label unique, and MD/manual classification)
- **Deployment Target**: Vercel (static single-page app via `vercel.json`)

---

## 2. Directory Structure

```
├── .env.example              # Template for public frontend environment variables
├── .env.admin.example        # Template for admin script credentials (never committed)
├── .gitignore                # Excludes node_modules, dist, .env, .env.admin, access-qr.png
├── vercel.json               # SPA routing rewrite rule
├── vite.config.ts            # Vite configuration with manual code splitting chunks
├── tailwind.config.js        # Design tokens: Inter, JetBrains Mono, Material Symbols, Printec colors
├── package.json              # Project scripts and dependencies
├── README.md                 # Setup, credentials, rotation guide, Vercel instructions
├── PROJECT.md                # Comprehensive architecture & progress document
├── docs/                     # Planning, flowcharts, use cases & analysis documents
├── supabase/
│   └── migrations/
│       ├── 000_main_query.sql           # Fresh install PostgreSQL biasa (001–020 + auth API + seed akun)
│       ├── 000_main_query_supabase.sql  # Fresh install Supabase (001–020 + seed akun)
│       └── dataDummy.sql                # Data demo opsional: 10 locator, item, log
├── scripts/
│   ├── create-users.mjs      # Local admin script: provisions auth users from users.json
│   └── users.json            # Example user list (name, NIK, role)
└── src/
    ├── __tests__/
    │   ├── macroParity.test.ts # Excel macro scan/directive/QR payload parity tests
    │   ├── parser.test.ts    # Barcode/scan parsing, legacy parser & locator normalization tests
    │   ├── scanFlow.test.ts  # Locator guard, NA handling, RETURN mode and OUT PREPARE staging tests
    │   ├── qrRoundtrip.test.ts # Roundtrip encoding & decoding validation tests
    │   └── md.test.ts        # MD parsing, expiry & manual classification tests
    ├── components/
    │       ├── AddLocatorModal.tsx # Bottom sheet modal for adding new shelf locators
    │       ├── AddManualItemModal.tsx # Bottom sheet for items without a unique_id (part number, MD, qty)
    │       ├── AdminLayout.tsx   # Persistent admin sidebar shared by all /admin routes
    │       ├── CrispQRCode.tsx   # High-contrast vector SVG QR renderer with crispEdges & quiet zone
    │       ├── LinearBarcode.tsx # CODE128 viewer for compatibility cross-scanning
    │       ├── PrintecLogo.tsx   # Printec visual brand logo
    │       ├── ProfileDrawer.tsx # Shared left profile drawer + provider + ProfileButton
    │       ├── ProtectedRoute.tsx # Route guard: auth + approved + adminOnly / staffOnly
    │       └── QrSvg.tsx        # SVG QR fallback renderer
    ├── contexts/
    │   └── AuthContext.tsx   # React context: session, profiles row, refreshProfile, signIn, signOut
    ├── hooks/
    │   ├── useOnlineStatus.ts # Real-time online/offline network indicator
    │   └── useToday.ts        # Date state that refreshes at midnight for MD expiry
    ├── lib/
    │   ├── auth.ts           # NIK/name normalization and NIK-derived email only
    │   ├── api.ts            # Centralized typed data-access layer (all Supabase calls)
    │   ├── audio.ts          # Synthesized Web Audio API cues (success, duplicate, error)
    │   ├── database.types.ts # TypeScript database schema types
    │   ├── exportExcel.ts    # SheetJS Excel exporter (.xlsx with formatted date)
    │   ├── parser.ts         # Item scan string regex parser & locator code normalizer
    │   ├── scanFlow.ts       # Macro scan-session reducer for locator guard, NA and RETURN mode
    │   ├── md.ts             # Shared MD/expiry helpers and exact expired label
    │   └── supabase.ts       # Supabase client initializer
    ├── pages/                  # Grouped by role / concern
    │   ├── admin/
    │   │   ├── AdminPage.tsx        # /admin Split-screen admin workspace (collapsible sidebar, Grid & Master-Detail Table)
    │   │   ├── BuatLabelPage.tsx    # /admin/labels thermal/A4 label preview and RE metadata form
    │   │   ├── DaftarMdPage.tsx     # /admin/md material description list
    │   │   ├── InventoryPage.tsx    # /admin/inventory lot search and atomic THROW confirmation
    │   │   ├── LogOutputPage.tsx    # /admin/log weekly log/output filter, Excel export and archive
    │   │   ├── ManageLocatorsPage.tsx # /admin/locators locator CRUD
    │   │   └── ManageUsersPage.tsx  # /admin/users approval / role management
    │   ├── user/
    │   │   ├── DashboardPage.tsx    # Main staff dashboard: IN/MOVE/OUT, OUT scanner, profile
    │   │   ├── HomePage.tsx         # Locator list, live search, Add Locator FAB and ?mode=in|move handoff
    │   │   ├── LocatorPage.tsx      # Item scanner (scan_item RPC insert/MOVE), pending queue, soft delete (staff only)
    │   │   └── QRPage.tsx           # Handheld full-screen vector QR viewer with wake lock
    │   ├── auth/
    │   │   ├── LoginPage.tsx        # /login name + NIK + password form, rate limit lockout
    │   │   ├── SignUpPage.tsx       # /signup self-registration with own password
    │   │   └── PendingApprovalPage.tsx # Full-screen gate for unapproved accounts
    │   ├── dev/
    │   │   ├── QrTestPage.tsx       # Standalone QR generator testing tool
    │   │   └── PrintTestPage.tsx    # Standalone thermal print testing tool
    │   └── system/
    │       └── ConfigNoticePage.tsx # Fallback guide when Supabase credentials are missing
    ├── App.tsx               # Route definitions
    ├── index.css             # Tailwind base styles and animations
    └── main.tsx              # React DOM entry point
```

---

## 3. Data Model & Supabase Setup

Defined in `supabase/migrations/000_main_query_supabase.sql` for Supabase and `supabase/migrations/000_main_query.sql` for plain PostgreSQL; both cover the former 001–020 chain and seed the default accounts. The plain PostgreSQL file also merges the API auth/session, audit-hardening, and Update Data access migrations.

**Deployment prerequisite**: run one consolidated main query once on an empty database. `dataDummy.sql` is optional demo data and should not be used in production.

1. **`locators` table**:
   - `id`: `uuid` PK default `gen_random_uuid()`
   - `code`: `text not null` (uppercase, trimmed)
   - `description`: `text`
   - `created_at`, `updated_at`, `deleted_at`: `timestamptz`
   - Partial unique index: `uq_locators_code_active` on `code` WHERE `deleted_at IS NULL`

2. **`items` table**:
   - `id`: `uuid` PK default `gen_random_uuid()`
   - `locator_id`: `uuid not null references locators(id) on delete cascade`
   - `item_name`: `text not null`
   - `qty`: `integer not null check (qty >= 0)`
   - `unique_id`: `text` nullable (globally unique when present; manual items use `NULL`)
   - `is_manual`: `boolean not null default false` (constraint: manual items cannot have `unique_id`)
   - `md_date`: `date` (explicit manual MD or parsed MMDD; fallback parsing for legacy rows)
   - `created_at`, `updated_at`, `deleted_at`: `timestamptz`
   - `user_nik`, `user_name`: `text` (stamped by trigger from `profiles`, never from client)
   - Partial unique index: `uq_items_unique_id_active` on `unique_id` WHERE `deleted_at IS NULL AND unique_id IS NOT NULL`
   - Indexes: `idx_items_locator_id` on `locator_id`, `idx_items_md_date` on `md_date`

 3. **`profiles` table** (`000_main_query_supabase.sql`):
   - `id`: `uuid` PK/FK to `auth.users` (one row per auth user, created by trigger)
   - `nik`, `name`: `text not null` mirrored from signup metadata for display
   - `approved`: `boolean not null default false`
   - `role`: `text not null default 'staff' check (role in ('staff','admin'))`
   - RLS: users can read only their own row; writes only through `admin_set_user` / bootstrap SQL

4. **`get_locator_summary()` RPC**:
   - Computes server-side aggregates per active locator: `item_count`, `total_qty`, `last_item_name`, `last_updated`, plus dynamic `expired_count` / `manual_count`.

5. **Row Level Security (RLS)**:
   - Enabled on `locators`, `items`, `profiles`, and all parity tables.
   - `profiles` RLS is explicitly enabled by the consolidated query; `raw_password` and the admin credential-display UI are not part of the current schema.
   - `locators` / `items`: only `authenticated` users whose own `profiles.approved = true` can select or insert; admins can delete locators only via `admin_delete_locator`.
   - Deletion is soft delete (`deleted_at = now()`), allowing 5-second undo; `admin_delete_locator` also soft-deletes that locator's active items.
   - New parity functions are `security definer`, guarded by `is_approved()` / `is_admin()`, granted only to `authenticated`, and revoked from `anon`.

 6. **Access-control RPCs** (`000_main_query_supabase.sql`):
   - `admin_set_user(user_id, approved, role)`: blocks self-edit and demoting the last admin; raises Indonesian error messages.
   - `admin_delete_locator(locator_id)`: admin-only soft delete of locator + its active items.
   - `set_item_attribution()` trigger: overwrites `user_nik` / `user_name` from `profiles` and blocks admin inserts.

 7. **Excel-parity objects** (`000_main_query_supabase.sql`):
   - `parts_master` replaces `BOM.accdb`; `inventory_lot`, `trx_current`, `out_prepare`, `scan_pending`, `labels`, `throw_allocation`, `log_entry`, `log_archive`, and `output_archive` replace the Access dump/worksheet state.
   - Atomic RPCs: `submit_scan`, `return_by_unique`, `throw_lot`, `archive_week`, `record_label`, `get_inventory_lots`, and `get_log_rows`.
   - `week_ending` and `archived_at` replace dynamic `Log_YYMMDD` / `Output_YYMMDD` tables and the `Time = 1` sentinel.
   - `formatExportTime()` renders `Asia/Jakarta` while preserving the legacy `hh:mm:ss AM | dd-Mon-yy` shape.

---

## 4. Multi-User Login & Sign-Up Flow (`/masuk`, `/daftar`)

- **Account Model**: One Supabase Auth user per staff member. Users never enter an email; the app derives a hidden internal email `<NIK>@<VITE_AUTH_EMAIL_DOMAIN>` for Supabase Auth (no inbox needed when Confirm email is OFF). `user_metadata` mirrors name/NIK for display; authority lives in `public.profiles` (`nik`, `name`, `approved`, `role`).
- **Form**: Staff enter **Nama**, **NIK (ID)**, **Password**.
- **Validation**: `signInWithPassword` is called with the NIK-derived email; loaded `profiles.name` / `.nik` must match form values, otherwise session is signed out.
- **Approval Gate**: `profiles.approved` defaults to `false`. Unapproved users see only `PendingApprovalPage`. Approved admin grants access at `/admin/pengguna`.
- **Admin Gate**: `profiles.role = 'admin' AND approved = true` is required to access `/admin` and `/admin/pengguna`. Admins are directed to `/admin` upon login.

---

## 5. Admin Database Architecture (`/admin`)

The Admin Database page implements a two-state layout based on the updated design specification:

### 5.1 Left Persistent Sidebar Navigation (`w-64`)
- **Branding**: Scanner icon container with "Warehouse Management System" and "Printec Locator System" subtitle.
- **Nav Links**:
   - `Admin Database`: Primary view toggle. Resets selected locator and displays the 3-column Grid View.
   - `Data Table`: `/admin/table-data`, 10-column filterable table matching Excel export.
   - `Inventory`: `/admin/inventory`, stock search and THROW confirmation.
   - `Log & Output`: `/admin/log-output`, weekly log/output filter, Excel export and archive.
   - `Buat Label`: `/admin/buat-label`, label preview and RE metadata form; print output intentionally deferred.
   - `Daftar MD`: Opens the read-only expired-items list with an active counter badge.
   - `Kelola Pengguna`: Navigates to `/admin/pengguna` for staff approval & role delegation.
- **Bottom Profile Trigger & Drawer**:
  - Displays user avatar, name, and `NIK • ADMIN`.
  - Clicking toggles an anchored popup card showing initials, Name, NIK, `ADMIN` & `Disetujui` pills, and a red `Keluar` button (triggers confirmation modal).

### 5.2 Header & 5 Metrics Cards
- Sticky top header with global search bar and `Unduh Excel (.xlsx)` button.
- **Excel Export**: Exports **all items across all locators** globally via `exportToExcel()`.
- **5 Metric Cards**:
  1. `Total Lokator`: Count of active warehouse locators.
  2. `Total Jenis Item`: Aggregate item variety count.
  3. `Total Kuantitas`: Total accumulated stock units (pcs).
   4. `MD (Expired)`: Count of items whose `md_date <= today` (live via `useToday`), replacing the former admin cutoff.
   5. `Input Manual`: Count of items created without a `unique_id` (`is_manual`) or tagged with legacy vacum prefixes.

### 5.3 State 1: Grid View (`activeLocatorId === null`)
- 3-column responsive card grid representing all locators.
- Each card shows:
  - Folder icon, locator code, rack description.
  - Direct delete button with confirmation modal.
  - Status badges: red `Item sudah Expired (X)` badge or `Aman (0 MD)` (green badge), plus `Y manual` badge; expired cards use a red background.
  - Item count, total quantity (pcs), and `Buka >` button.
- Clicking any card selects that locator and transitions immediately to State 2.

### 5.4 State 2: Split Master-Detail View (`activeLocatorId !== null`)
- **Left Column (4 columns)**: Locator list with quick search/filter and "Tampilan Grid" button to return to State 1. Selected locator is highlighted in solid dark navy (`#1E3A8A`) with white text.
- **Right Column (8 columns)**: Detailed item table strictly displaying items in the selected locator:
   - Header with locator code, count badge, expired badge (`Item sudah Expired`, red), and action buttons (`Hapus (N)` bulk delete, `Hapus Lokator`, close `X`).
   - Table columns: Select Checkbox, Lokator, Nama Item & Tgl (with MD date and `Manual` badge), ID Unik (mono or `—` for manual), Kuantitas (pcs badge), Waktu Scan (HH:mm WIB), Aksi (Hapus). Expired rows use a red background.
  - Multi-select support with bulk delete confirmation modal.
  - Table footer displaying filtered count and total pcs.

---

## 6. Material Expired Date (MD) System

- **No Admin Cutoff**: MD is no longer configured by admin. Expiry is evaluated per item against **today's date** and recalculates automatically at midnight via `useToday`.
- **MD Date Sources**:
  - Scanned items: embedded `MMDD` suffix in the item name (e.g., `JJN62-4B10 1103` $\rightarrow$ November 3rd), stored in `items.md_date` at insert time with legacy fallback parsing.
  - Manual items: explicit `MD` date from the manual-entry form; `unique_id` is `NULL` and `is_manual = true`.
- **Expired Rule**: `md_date <= today` $\rightarrow$ red background plus the exact label **"Item sudah Expired"**. Items without any MD date remain **Aman**.
- **Coverage**: Applied on staff locator rows, Home locator cards, full-screen QR labels (manual items show a "Tanpa QR Scan" placeholder), and the admin grid/detail tables.
- **Admin MD View**: The former `Insert MD` modal is now **Daftar MD**, a read-only collapsible list of all currently expired items with locator code and MD date.

---

## 7. Handheld Full-Screen QR Viewer (`/lokator/:id/qr`)

Replaced legacy print/PDF preview and the old selection-grid/50-item-limit flow with a continuous full-page cross-scanner viewer:

- One item per page for **all active items** in the locator, rendered as a maximum square vector SVG (`CrispQRCode.tsx`).
- Pure black modules on pure white background, `shape-rendering="crispEdges"`, with $\ge 4$-module quiet zone.
- Each page shows item name, qty, MD date, `Manual` badge, and a red `Item sudah Expired` label with red background when expired.
- Manual items (`is_manual`) show a bordered **"Tanpa QR Scan"** placeholder instead of a scannable QR payload.
- Swipe gestures (swipe left for next, swipe right for previous) plus hardware keyboard navigation (`ArrowRight`, `ArrowLeft`, `Enter`).
- Screen Wake Lock API (`navigator.wakeLock`) keeps the handheld display awake while viewing.
- `touch-action: pan-y` and `overscroll-behavior: contain` prevent accidental page refresh/back swipe.

---

## 8. Item Scan Parsing Rules

- **Macro ticket format**: `{part}.{qty}.{unique}` where `part` is the segment before the first dot, `qty` is the next numeric segment, and `unique` is all remaining segments joined with dots.
  - Example: `BCP36-9991.100.180417.0001` → part `BCP36-9991`, qty `100`, unique `180417.0001`.
  - If the segment after the first dot is not numeric, `parseScan()` falls back to the next numeric segment so legacy dotted item names still parse.
  - `parseScanLegacy()` preserves the old right-to-left rule for existing data and is tagged `parse_version: 'legacy'`.
- **Directives** (`parseDirective`): `#A-01-02` and `A-01-02` → locator `A-01-02`; `#OUT.`, `N-OUT`, `NA`, `NA->OUT` and `NA -> OUT` → locator `OUT`; all `OUT PREPARE` variants → locator `OUT PREPARE`; `KURASAN-IN` → mode `K` / locator `RETURN`.
- **Input cleanup**: trims whitespace and strips `\r\n\0` appended by hardware scanners.
- **Invalid format** triggers error chime and displays `"Format scan tidak dikenali"`.
- **MD Extraction**:
  - Trailing `MMDD` in `item_name` (e.g. `JJN62-4B10 1103`) is converted to `items.md_date` at insert time.
  - Legacy rows without `md_date` are parsed on read with a safe fallback; unparseable names remain non-expired.
  - Manual items bypass scan parsing: MD comes from the form date input and `unique_id` stays `NULL`.

---

## 9. Offline Pending Queue & Data Resiliency

When scanning or adding a manual item inside a locator folder (`/lokator/:id`):
- If network drops or the server is unreachable, entries are **never dropped**.
- Saved to `localStorage` under `locator_pending_v2_${locatorId}` as a discriminated union:
  - `kind: 'scan'` → `{ scan: ParsedScan, mdDate, locatorId, tempId, timestamp }`
  - `kind: 'manual'` → `{ itemName, qty, mdDate, locatorId, tempId, timestamp }` (no `unique_id`)
- Legacy `locator_pending_${locatorId}` data is migrated on load into `kind: 'scan'` entries.
- Retry is locator-scoped and replays through `createItem` / `createManualItem` with the correct `locatorId`, not the route parameter.
- Displayed in a visible `"X item menunggu kirim"` banner with a `"Kirim Sekarang"` retry button.

---

## 10. Delivery Phases Status

| Phase | Description | Status |
|---|---|---|
| **Phase 1** | Scaffold, Tailwind tokens, routing, Supabase client, migration SQL | ✅ Completed |
| **Phase 2** | `/masuk` login flow + route protection | ✅ Completed |
| **Phase 3** | Home (Daftar Lokator) + Add Locator bottom sheet + Excel export | ✅ Completed |
| **Phase 4** | Locator Folder (scan bar, parser tests, duplicates, edit qty, soft delete/undo, pending queue) | ✅ Completed |
| **Phase 5** | Handheld Full-Page Vector QR Viewer (wake lock, crispEdges, 50-item limit) | ✅ Completed |
| **Phase 6** | Build verification, security audit, Vercel readiness | ✅ Completed |
| **Phase 7** | Multi-user name + NIK login, admin gate, per-user scan attribution | ✅ Completed |
| **Phase 8** | Admin Workspace Redesign: Persistent sidebar, Grid to Split Master-Detail Table, Global Excel Export | ✅ Completed |
| **Phase 9** | Staff Manual Item Entry, Nullable `unique_id`, Daily MD Expiry Across All Pages, QR Manual Placeholder, Simplified Locator Form | ✅ Completed |
| **Phase 10** | Excel-parity scan directives, `scan_pending` staging/submit, additive DB model/atomic RPCs, Inventory/THROW, Log/Output, Buat Label, profile RLS and `raw_password` removal | ✅ Completed in code (DB migrations applied manually by user; print output intentionally deferred) |

---

## 11. Acceptance Checklist Verification

- [x] **Route Protection**: Opening `/` without an active session redirects to `/masuk`. Unauthenticated anon requests to tables return no rows due to RLS.
- [x] **Login Validation**: `/masuk` accepts name + NIK + password; metadata mismatch is rejected.
- [x] **Duplicate Detection**: Scanning an existing `unique_id` displays duplicate alert with locator info.
- [x] **QR Roundtrip Fidelity**: Unit tests in `src/__tests__/qrRoundtrip.test.ts` confirm QR payloads decode back to exact scan strings.
- [x] **Admin Excel Export**: SheetJS exports `.xlsx` across all locators with 10 columns: `Part`, `Qty`, `Unique`, `Locator`, `Time`, `Keterangan`, `MD`, `Status`, `NIK`, `Nama User` (`Status` is `Expired` or `Aman`; `/admin/table-data` mirrors the exact same dataset with per-column filters). Excel controls are not shown on staff Home/Locator pages.
- [x] **Manual Item Entry**: Staff can add part number + optional MD + qty without a unique ID; offline entries survive queue replay.
- [x] **Admin Split View**: Switching between 3-column locator grid and 12-column master-detail item table functions seamlessly.
- [x] **MD Expiration Tracking**: `md_date <= today` flags items red with `Item sudah Expired` on locator, home, QR, and admin views; items without dates remain aman.
- [x] **Continuous Hardware Scanning**: Inputs remain auto-focused with Enter submission.
- [x] **No Secrets in Bundle**: No service_role keys or secrets bundled in client distribution.
- [x] **Macro Parser Parity**: `parseDirective()` handles `#`, `OUT`, `OUT PREPARE`, `KURASAN-IN`, `NA->OUT`, and dotted `Unique`; legacy dotted item names remain available through `parseScanLegacy()`.
- [x] **Profile Security**: `profiles` RLS is enabled by the consolidated query; `raw_password`, its trigger write, and credential-display UI are absent.
- [x] **Excel-Parity Admin Screens**: `/admin/inventory`, `/admin/log-output`, `/admin/buat-label`, and the restyled `/admin/table-data` are routed and navigable from the persistent sidebar.
- [x] **Macro Scan/Submit Flow**: tickets require a scanned locator, `NA`/`N-OUT` normalize to `OUT`, `KURASAN-IN` routes the next ticket to `returnByUnique`, and submitted queue items go through `createPendingScan` → `submitPendingScan`.
- [x] **OUT PREPARE Staging**: OUT PREPARE tickets are staged with locator `OUT PREPARE`; `submit_scan` writes `out_prepare` and `trx_current` with one shared timestamp.
- [x] **Thermal Label Output**: `BuatLabelPage` builds Excel-format `Unique`, queue, RE lineage via `labels.recreated_from`, and sends PNG labels to `tools/thermal-print-agent`; A4 is intentionally out of scope.

---

## 12. How to Run & Deploy

### Run Locally
```bash
npm install
npm test          # 85 passing unit tests
npm run build     # Production build to dist/
npm run preview   # Preview built app locally
```

> Jalankan `supabase/migrations/000_main_query_supabase.sql` sekali pada project Supabase yang masih kosong; file ini sudah mencakup 001–020 dan seed akun default. Untuk PostgreSQL biasa cukup jalankan `000_main_query.sql` sekali — file itu sudah mencakup 001–020 plus auth API, hardening, dan akses Update Data. `dataDummy.sql` hanya untuk demo.

### Deploy to Vercel
1. Push code to GitHub repository.
2. Link repository in Vercel.
3. Add Environment Variables in Vercel Dashboard:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_AUTH_EMAIL_DOMAIN` (hanya untuk email internal Supabase Auth dari NIK; tidak diminta ke user)
4. Deploy! `vercel.json` already contains SPA fallback rewrite rule.

---

## 13. Excel-to-Web Component Mapping

Mapping for `docs/Makro PROJECT.md:1246` (21 components from `docs/Makro PROJECT.md:125-149`). Status describes whether a component has a mapped web counterpart, not whether every macro scenario has an end-to-end test.

| # | Excel component | Web counterpart | Status |
|---:|---|---|---|
| 1 | `Microsoft Excel Objects/ThisWorkbook.cls` | Supabase Auth + `ProtectedRoute` + approval gate + RLS; Access refresh and whitelist are intentionally not ported | Implemented |
| 2 | `Microsoft Excel Objects/Scan.cls` | `src/lib/parser.ts`, `src/lib/scanFlow.ts`, `DashboardPage` via `createPendingScan`/`submitPendingScan`, `scan_pending` and `submit_scan` RPC; `LocatorPage` still uses `createItem` | Partial |
| 3 | `Microsoft Excel Objects/Inv.cls` | `InventoryPage`, `getInventoryRows`, `throwLot`, `inventory_lot` and `throw_lot` RPC | Implemented |
| 4 | `Microsoft Excel Objects/Log.cls` | `LogOutputPage`, `getLogRows`, `archiveWeek`, `log_entry`, `log_archive`, `output_archive` | Implemented |
| 5 | `Microsoft Excel Objects/Imprint.cls` | `BuatLabelPage` form/queue, `recordLabelPrint` legacy API, `create_print_labels` RPC and print agent | Implemented |
| 6 | `Microsoft Excel Objects/Database.cls` | `parts_master`, `getPartsMaster`, label form lookup; daily Access refresh intentionally not ported | Partial |
| 7 | `Microsoft Excel Objects/Sheet2.cls` | Empty template sheet with no behavior to port | Not relevant |
| 8 | `Modules/QRCode.bas` | `CrispQRCode`, `QrSvg`, `LinearBarcode`, `QRPage`; Excel shape-rendering internals not ported | Partial |
| 9 | `Modules/Query.bas` | Parameterized Supabase data layer and transactional RPCs replace ADODB `Run_SQL` | Implemented |
| 10 | `Modules/Variables.bas` | React Router, `AdminLayout`, `useOnlineStatus`, per-request errors; `LogPath` not needed | Implemented |
| 11 | `Microsoft Excel Objects/Paper.cls` | `PrintableThermalLabel` preview/print sheet with 58×40 mm starting layout | Implemented |
| 12 | `Modules/Printing.bas` | `BuatLabelPage` print queue, `create_print_labels`, `log_entry` RE, and `tools/thermal-print-agent` | Implemented |
| 13 | `Microsoft Excel Objects/raw.cls` | `LocatorPage` localStorage queue + `scan_pending` staging; no UI caller for `submitPendingScan` yet | Partial |
| 14 | `Forms/DatePicker.frm` | Orphan VBA form; date needs covered by native inputs in `LogOutputPage` and `AddManualItemModal` | Not relevant |
| 15 | `Modules/Main.bas` | Split across `DashboardPage`, `LocatorPage`, `InventoryPage`, `LogOutputPage`, API/RPCs; Dashboard now uses the full `submit_scan` UI path, staff IN/MOVE remains on legacy `createItem` | Partial |
| 16 | `Modules/Module1.bas` | Dead experiment macros with no caller | Not relevant |
| 17 | `Microsoft Excel Objects/PaperA4.cls` | A4 12-up intentionally not ported; the workflow is unused | Not relevant |
| 18 | `Modules/Module2.bas` | VBA source export utility; `exportExcel` exports application data, not VBA source | Not relevant |
| 19 | `Forms/DatePicker.frx` | Binary UserForm design blob | Not relevant |
| 20 | `_INDEX.txt` | VBA export artifact | Not relevant |
| 21 | `_PROCEDURES.txt` | VBA export artifact | Not relevant |

Unverified parity gaps: legacy Excel runtime QR decoding, physical thermal calibration from a real printout, and a database integration test for `submit_scan`. Label `Unique` allocation is covered by `src/__tests__/labelUnique.test.ts`; scenarios 8-11 are covered by `src/__tests__/scanFlow.test.ts` plus the Dashboard `createPendingScan`/`submitPendingScan` path; see `docs/Makro PROJECT.md:1247` and `docs/Makro PROJECT.md:1254`.
