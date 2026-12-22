# Print Thermal Label

Dokumen ini menjelaskan konsep cetak label thermal 80 mm di WMS, termasuk parameter input, isi label, payload QR, dan formula unique yang mengikuti perilaku Excel/VBA lama.

## 1. Tujuan

- Mencetak label thermal per copy dengan satu QR dan satu unique code.
- Menjaga kompatibilitas payload QR dengan scanner: `PART.QTY.UNIQUE`.
- Menyamakan format unique dengan perilaku lama di Excel/VBA.
- Menyimpan audit setiap label yang dibuat ke tabel `labels` dan mencatat mode `RE` ke `log_entry`.
- Mode `RE` (recreate/penggantian label) membuat label baru dengan unique + QR baru seperti mode `Normal`; penggantian atau penghapusan label lama dilakukan manual di luar sistem cetak ini.

## 2. Alur Halaman Create Thermal Labels

1. Operator memilih part dari `parts_master`.
2. Operator mengisi qty, copies, dan mode (`Normal` atau `RE`).
3. **Add to List** memvalidasi input lalu membuat satu baris antrean per copy. Setiap copy langsung mendapat unique code dan payload sendiri.
4. **Print Labels** membuat ulang unique code untuk antrean, memeriksa bentrok dengan label 24 jam terakhir, menyimpan label ke database, lalu mencetak lewat dialog browser ke printer thermal.
5. Setelah dialog cetak selesai, antrean dikosongkan.

Halaman tidak menampilkan live preview QR label dan tidak menampilkan ringkasan metadata master (`Color`, `Packing`, `From-To`, `Include`). Sebagai gantinya tersedia card **Data Preview** berisi satu baris scan result/payload (`PART.QTY.UNIQUE`) agar unique code dapat dilihat tanpa memuat QR. Metadata master tetap tersedia di database dan tetap dipakai saat membangun data cetak (`from_loc`, `to_loc`, deskripsi).

## 3. Parameter Input

| Field | Sumber / Aturan |
|---|---|
| Part | Hanya item yang ada di `parts_master` |
| Qty | Default dari master, boleh diubah; harus bilangan bulat > 0 |
| Copies | 1–100; setiap copy menghasilkan unique + QR berbeda |
| Comp Code | 6 karakter kanan dari `profiles.comp_code` akun yang login; diisi super-admin di User Manager untuk role `super-admin`, `admin`, dan `admin-pc` |
| Mode | `Normal` atau `RE`; `RE` tetap membuat label baru dengan unique baru dan hanya mencatat log `RE` |
| Label MD | Wajib 4 digit `MMYY` jika part ditandai `needs_md` |

Comp Code dinormalisasi ke huruf besar, mempertahankan huruf, angka, dan tanda hubung (`-`), mengambil 6 karakter paling kanan, dan menambah nol di kiri jika kurang dari 6 karakter. Contoh: `NER-WH` tetap `NER-WH`; `abc` menjadi `000ABC`. Akun yang belum memiliki Comp Code tidak dapat menambahkan label ke antrean atau mencetak; backend juga menolak penyimpanan label dengan kode `COMP_CODE_REQUIRED`.

## 4. Konsep Label Thermal 80 mm

Layout label mengikuti hasil cetak nyata 80 mm roll (area cetak aman sekitar 66 mm, tinggi area label sekitar 58 mm):

- Baris atas: nama part, deskripsi, dan angka `0`.
- Kolom kiri: bulan label (`Nov-26`), pilihan shift statis `1 | 2 | 3`, dan angka `0`.
- Kolom kanan: QR code berisi payload `PART.QTY.UNIQUE`.
- Sisi kanan vertikal: unique code dalam huruf besar.
- Footer hitam: teks `FROM to TO` (default `PRINTEC to MATTEL`) dan qty.

Komponen render: `ThermalLabel80` di `src/components/PrintableThermalLabel.tsx`; output cetak dipasang ke body lewat `ThermalPrintRoot` dan dipicu oleh `useThermalPrint` menggunakan `window.print()`.

## 5. Payload QR

Format payload selalu:

```text
PART.QTY.UNIQUE
```

Aturan:

- `PART` memakai nama part yang dicetak; jika ada label MD, suffix `MMYY` ikut menjadi bagian nama part.
- `QTY` berupa bilangan bulat positif.
- `UNIQUE` tidak boleh mengandung titik atau spasi.
- Contoh: `JNJ62-4B10.400.NER-WH26110300333705`.

## 6. Formula Unique (Excel/VBA)

Formula lama:

```text
CompName = Right(Environ("computername"), 6)
Unique = CompName & (Val(Format(Now, "yymmddhhmmss")) + Val(Format(Timer - Int(Timer), "#0.00"))) * 100
```

Arti numerik formula tersebut:

- `Format(Now, "yymmddhhmmss")` menghasilkan 12 digit waktu lokal: `YYMMDDHHMMSS`.
- `Timer - Int(Timer)` adalah pecahan detik saat ini; `Format(..., "#0.00")` membulatkannya ke dua angka di belakang koma (centisecond).
- Penjumlahan lalu perkalian `* 100` setara dengan menambahkan dua digit centisecond (`00`–`99`) di belakang timestamp 12 digit.
- Hasil akhir unique: `CompName` (6 karakter) + `YYMMDDHHMMSS` (12 digit) + `CC` (2 digit) = 20 karakter.

Di browser, `Environ("computername")` tidak tersedia. Nilai `CompName` diambil dari Comp Code akun (`profiles.comp_code`) yang diatur super-admin di User Manager, sehingga unique mengikuti format yang sama untuk role `super-admin`, `admin`, dan `admin-pc`.

Implementasi di `src/lib/label.ts`:

- `formatExcelLabelTimestamp(date)` menghasilkan timestamp 14 digit `YYMMDDHHMMSSCC`, dengan pembulatan ke centisecond terdekat; jika centisecond penuh (`100`), waktu dibulatkan ke detik berikutnya.
- `buildLabelUnique(compName, date)` menggabungkan `CompName` + timestamp 14 digit.
- `normalizeCompCode(raw)` menormalisasi Comp Code ke 6 karakter kanan.
- `generateLabelUnique(existing, date, compName)` memakai Comp Code akun sebagai `CompName` dan menaikkan waktu per 10 ms jika kode sudah ada di set `existing`, sehingga copy berurutan tidak pernah menghasilkan kode yang sama. Jika `compName` tidak diberikan (misalnya QR item sementara), fungsi memakai prefix acak fallback.

Contoh:

```text
CompName = NER-WH
Waktu    = 2026-11-03 00:33:37.05
Unique   = NER-WH26110300333705
```

## 7. Anti-Duplikat dan Verifikasi Cetak

- Setiap copy dalam satu item membuat unique baru.
- Sebelum mencetak, `replaceDuplicateUniques` membuat ulang unique seluruh antrean dan memeriksa bentrok pada tabel `labels` dalam jendela 24 jam terakhir melalui endpoint `/api/labels/recent-uniques`.
- Jika kode bentrok, kode diganti dengan kandidat berikutnya (waktu dimajukan per 10 ms) sampai unik.
- Backend `/api/labels/print` mengambil `comp_code` dari profil akun login dan menolak dengan `COMP_CODE_REQUIRED` jika kosong; `public.create_print_labels` tetap memvalidasi part ada di `parts_master`, qty > 0, unique tidak mengandung titik/spasi, dan payload sama persis dengan `PRINT_NAME.QTY.UNIQUE`.

## 8. Referensi File

- `src/pages/admin/BuatLabelPage.tsx` — form parameter, Data Preview text-only, antrean, validasi, dan aksi cetak.
- `src/pages/admin/ManageUsersPage.tsx` — kolom dan input Comp Code untuk role `super-admin`, `admin`, dan `admin-pc`.
- `src/lib/label.ts` — normalisasi Comp Code, formula unique, payload, validasi item, dan print plan.
- `src/contexts/AuthContext.tsx` — menyimpan `compCode` dari profil login.
- `src/hooks/useThermalPrint.ts` — alur render QR dan `window.print()`.
- `src/components/PrintableThermalLabel.tsx` — komponen layout label thermal 80 mm.
- `src/components/ThermalPrintRoot.tsx` — root portal untuk output cetak.
- `server/src/routes/admin.ts` — endpoint super-admin `PATCH /api/profiles/:id/comp-code`.
- `server/src/routes/labels.ts` — validasi Comp Code profil saat menyimpan label cetak.
- `supabase/migrations/023_profile_comp_code.sql` — kolom `profiles.comp_code` dan RPC `admin_set_comp_code`.
- `src/__tests__/labelUnique.test.ts` — test formula unique, Comp Code prefix, payload, copies, dan validasi.
- `docs/printqrplan.md` — rencana dan keputusan implementasi cetak QR/thermal.
