# Flow (Target setelah plan.md dijalankan)

## 1. Arsitektur Target

```mermaid
flowchart LR
    subgraph Browser
        UI["React Pages"]
        API["API Client (src/lib)"]
        AUTH["AuthContext (JWT)"]
        OUT["Outbox + localStorage"]
        SSE["SSE Client"]
    end

    subgraph Server
        GW["API Service (Fastify)"]
        AUTHZ["Auth + Role + Approved"]
        VAL["Validasi + Idempotency"]
        TX["Atomic Transaction"]
        EVT["SSE Publisher"]
    end

    DB[("PostgreSQL Cloud")]
    POOL["PgBouncer (transaction mode)"]

    UI --> API
    AUTH --> API
    OUT --> API
    API --> GW
    GW --> AUTHZ
    AUTHZ --> VAL
    VAL --> TX
    TX --> POOL
    POOL --> DB
    DB --> EVT
    EVT --> SSE
    SSE --> UI
```

## 2. Login / Signup / Approval

```mermaid
flowchart TD
    A["Buka aplikasi"] --> B["Input Nama, NIK, Password"]
    B --> C{"Aksi?"}
    C -->|Login| D["POST /auth/signin"]
    C -->|Daftar| E["POST /auth/signup"]
    D --> F{"Kredensial valid?"}
    F -->|Tidak| G["Tampilkan error"] --> B
    F -->|Ya| H{"approved = true?"}
    H -->|Tidak| I["Halaman Pending Approval"]
    H -->|Ya| J["Terbitkan Access + Refresh Token"]
    J --> K["Muat profil + role"]
    K --> L["Dashboard sesuai role"]
    E --> M["Buat user: approved = false"]
    M --> I
    I --> N["Admin approve"]
    N --> J
```

## 3. Scan IN (dengan Idempotency + Outbox)

```mermaid
flowchart TD
    A["Scan QR / Barcode"] --> B["parseScan"]
    B --> C{"Format valid?"}
    C -->|Tidak| D["Tampilkan error format"] --> A
    C -->|Ya| E["Buat request_id (sekali)"]
    E --> F["Simpan entry ke Outbox (pending)"]
    F --> G["POST /scans (request_id)"]

    G --> H{"Jaringan / server OK?"}
    H -->|Tidak| I["Tetap di Outbox: retry, request_id sama"]
    I --> G

    H -->|Ya| J["Server: mulai transaksi"]
    J --> K{"request_id sudah diproses?"}
    K -->|Ya| L["Kembalikan hasil lama (tanpa tulis ulang)"]
    K -->|Tidak| M["Lock locator (urut id)"]
    M --> N{"Unique sudah aktif?"}
    N -->|Ya| O["409 Duplikat"]
    N -->|Tidak| P{"Kapasitas cukup? (counter O(1))"}
    P -->|Tidak| Q["409 Locator penuh"]
    P -->|Ya| R["Insert / update item + log_entry"]
    R --> S["Commit + simpan request_id"]
    S --> T["Respons sukses + baris item"]
    L --> T

    T --> U["Merge baris server + rekonsiliasi UI"]
    U --> V["Hapus entry Outbox"]
    O --> W["Error permanen: keluar dari Outbox"]
    Q --> W
    W --> X["Tampilkan pesan ke user"]
```

## 4. Scan OUT (Batch + Guard Unik)

```mermaid
flowchart TD
    A["Scan banyak item OUT"] --> B["parseScan"]
    B --> C{"Valid?"}
    C -->|Tidak| D["Tampilkan error"] --> A
    C -->|Ya| E{"Unique sudah di queue / sudah OUT?"}
    E -->|Ya| F["Tolak sebagai duplikat"] --> A
    E -->|Tidak| G["Tambah ke queue lokal"]
    G --> H{"User submit batch?"}
    H -->|Belum| A
    H -->|Ya| I["POST /outs/batch (request_id per item)"]

    I --> J["Server: satu transaksi per item"]
    J --> K["INSERT out_scan_guard(unique_code) ON CONFLICT DO NOTHING"]
    K --> L{"Conflict?"}
    L -->|Ya| M["Item sudah OUT: kembalikan status, tanpa potong stok"]
    L -->|Tidak| N["Resolve locator sumber"]
    N --> O["Lock baris item (urut md_date, id)"]
    O --> P["Potong qty / set dispatched"]
    P --> Q["Insert trx_current + log_entry OUT"]
    Q --> R["Commit"]

    R --> S["Respons per item: sukses / gagal / duplikat"]
    M --> S
    S --> T{"Semua item punya hasil?"}
    T -->|Ya| U["Update UI + rekonsiliasi"]
    T -->|Transient gagal| V["Simpan ke Outbox: retry request_id sama"] --> I
    T -->|Permanen gagal| W["Tampilkan error, keluarkan dari queue"]
```

## 5. MOVE (Relokasi)

```mermaid
flowchart TD
    A["Buka locator tujuan"] --> B["Scan item"]
    B --> C["Cari item aktif by unique"]
    C --> D{"Item ditemukan?"}
    D -->|Tidak| E["Error: stok tidak ada"] --> B
    D -->|Ya| F{"Sama dengan locator tujuan?"}
    F -->|Ya| G["Tolak: sudah di locator ini"] --> B
    F -->|Tidak| H["POST /moves (request_id)"]
    H --> I["Server: lock locator (urut id asc)"]
    I --> J["Lock item sumber"]
    J --> K{"Kapasitas tujuan cukup?"}
    K -->|Tidak| L["409 Locator penuh"] --> B
    K -->|Ya| M{"Pindah sebagian atau seluruh?"}
    M -->|Seluruh| N["Update locator_id item"]
    M -->|Sebagian| O["Kurangi sumber + upsert item tujuan"]
    N --> P["Insert item_relocations + log_entry MOVE"]
    O --> P
    P --> Q["Commit + rekonsiliasi UI"]
```

## 6. THROW

```mermaid
flowchart TD
    A["Admin pilih item / lot"] --> B["POST /throws (request_id)"]
    B --> C["Server: lock baris item / lot"]
    C --> D{"Status sudah OUT / THROW?"}
    D -->|Ya| E["Tolak: sudah keluar"] --> A
    D -->|Tidak| F["Validasi qty + part master"]
    F --> G["Update status / qty"]
    G --> H["Insert trx_current + log_entry THROW"]
    H --> I["Commit + rekonsiliasi"]
```

## 7. PRINT Label

```mermaid
flowchart TD
    A["Admin buat daftar label"] --> B["Generate unique + payload PART.QTY.UNIQUE"]
    B --> C["POST /labels/batch (request_id)"]
    C --> D["Server: validasi part, qty, payload"]
    D --> E{"Valid?"}
    E -->|Tidak| F["Tolak batch + pesan error"] --> A
    E -->|Ya| G["Insert labels batch (unique_code PK)"]
    G --> H{"Mode = RE?"}
    H -->|Ya| I["Insert log_entry RE"]
    H -->|Tidak| J["Lewati"]
    I --> K["Commit + return batch"]
    J --> K
    K --> L["Kirim ke Print Agent"]
    L --> M["Update print_status (sukses / gagal per label)"]
```

## 8. Siklus Outbox / Idempotency

```mermaid
flowchart TD
    A["Entry dibuat (request_id)"] --> B["Status: pending"]
    B --> C{"Ada lock retry?"}
    C -->|Ya| B
    C -->|Tidak| D["Set lock + status: sending"]
    D --> E["Kirim request"]
    E --> F{"Hasil?"}
    F -->|Sukses / duplikat ack| G["Status: acked, hapus entry"]
    F -->|Transient: timeout / 5xx / network| H["Status: pending, lepas lock"] --> B
    F -->|Permanen: 4xx / validasi / kapasitas| I["Status: failed, tampilkan error"]
    G --> J["Rekonsiliasi data dari server"]
    I --> J
```

## 9. Backend Atomic Transaction (template)

```mermaid
flowchart TD
    A["Request masuk"] --> B["Autentikasi + cek approved + role"]
    B --> C{"Lolos?"}
    C -->|Tidak| D["401 / 403"]
    C -->|Ya| E["BEGIN"]
    E --> F{"request_id sudah ada?"}
    F -->|Ya| G["Rollback + return hasil lama"]
    F -->|Tidak| H["Lock resource (urutan tetap: locator id asc, item id asc)"]
    H --> I["Validasi bisnis: duplikat, kapasitas, stok"]
    I --> J{"Valid?"}
    J -->|Tidak| K["Rollback + error terpetakan (409/422)"]
    J -->|Ya| L["Mutasi data"]
    L --> M["Insert log_entry"]
    M --> N["Simpan request_id + COMMIT"]
    N --> O["Publish event SSE"]
    O --> P["Return hasil"]
```

## 10. Display Data / Realtime

```mermaid
flowchart TD
    A["Data berubah di DB"] --> B["Publish event (items / log_entry)"]
    B --> C["SSE ke client terkait"]
    C --> D["Debounce / throttle (invalidation saja)"]
    D --> E["Fetch halaman ber-paginasi"]
    E --> F["Render tabel / dashboard"]
    F --> G{"Perlu data lebih?"}
    G -->|Ya| H["Muat halaman berikutnya"] --> E
    G -->|Tidak| F
    A -.-> I["Fallback polling ter-throttle"]
    I --> D
```

## 11. End-to-End Transaksi

```mermaid
flowchart LR
    A["User pilih aksi: IN / OUT / MOVE / THROW / PRINT"] --> B{"Tipe"}
    B -->|IN| C["Scan -> Outbox -> /scans"]
    B -->|OUT| D["Scan -> Queue -> /outs/batch"]
    B -->|MOVE| E["Scan di tujuan -> /moves"]
    B -->|THROW| F["Pilih item -> /throws"]
    B -->|PRINT| G["Buat label -> /labels/batch"]
    C --> H["API: auth + idempotency + transaksi atomik"]
    D --> H
    E --> H
    F --> H
    G --> H
    H --> I[("Postgres")]
    I --> J["Publish SSE"]
    J --> K["UI rekonsiliasi + tampilkan data"]
    H --> L["Hasil per item: sukses / gagal / duplikat"]
    L --> K
```
