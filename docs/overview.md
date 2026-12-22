# Overview Presentasi — Sistem Manajemen Gudang Printec

> **Cara pakai:** setiap `## Slide` = 1 slide PowerPoint. Bagian `Catatan presenter` hanya panduan bicara, tidak perlu ditulis di slide.

---

## Slide 1 — Introduction

**Judul:** Dari Excel ke Aplikasi Web: Sistem Manajemen Gudang Printec

**Subjudul:** Presentasi untuk pengguna gudang dan tim operasional

**Gambar 1 — Project sekarang (web app):**
> [Sisipkan screenshot aplikasi web di sini]

**Gambar 2 — Project Excel yang dulu:**
> [Sisipkan screenshot tampilan Excel lama di sini]

**Pesan pembuka:**
- Dulu pekerjaan gudang dilakukan di **Excel dengan macro**.
- Sekarang pekerjaan gudang dilakukan lewat **aplikasi web yang bisa dibuka dari HP, tablet, atau PC**.
- Tujuan perubahan: pekerjaan **lebih cepat, lebih aman, dan lebih mudah dipantau**.
- Di akhir presentasi kita akan melihat **demo langsung (prototype)**.

**Catatan presenter:**  
Perkenalkan kedua tampilan: Excel lama di foto kedua, aplikasi web sekarang di foto pertama. Jangan masuk ke istilah teknis; cukup sampaikan bahwa cara kerja gudang sekarang sudah berpindah dari Excel ke aplikasi yang lebih mudah dipakai.

---

## Slide 2 — Penjelasan Excel yang Dulu

**Inti:** Semua pekerjaan gudang dilakukan dari satu file Excel yang berisi macro dan terhubung ke database Access di jaringan kantor.

**Yang dilakukan di Excel lama:**
- Pengguna membuka **file Excel di PC Windows**.
- Pindah antar sheet: **SCAN** untuk scan barang, **INV** untuk cek stok, **LOG** untuk riwayat, **PRINT** untuk cetak label.
- Scanner mengetik kode ke **sel Excel**, lalu pengguna menjalankan **macro** untuk menyimpan transaksi.
- Stok dicari di sheet **INV**; barang rusak/dibuang lewat macro **THROW**.
- Log dan arsip mingguan dilihat di sheet **LOG**.
- Label dicetak dari sheet **PRINT** ke printer thermal tertentu.
- Hak edit ditentukan dari **nama pengguna Windows**; pengguna lain hanya bisa membaca file.

**Keterbatasan yang dirasakan:**
- Harus pakai PC yang ada Excel-nya dan terhubung ke jaringan kantor.
- Banyak langkah manual: pindah sheet, jalankan macro, salin data.
- Tidak ada peringatan **MD/kedaluwarsa** otomatis.
- Tidak ada rekomendasi **FIFO** (barang paling lama masuk).
- Tidak ada dashboard monitoring, antrean offline, atau catatan siapa yang mengerjakan transaksi.
- Kalau koneksi jaringan bermasalah, pekerjaan bisa terganggu.

**Catatan presenter:**  
Tunjukkan bahwa Excel lama tetap bisa bekerja, tetapi semua bergantung pada file, sheet, dan macro. Pengguna harus hafal urutan sheet dan tombol macro.

---

## Slide 3 — Peran Pengguna (Role)

**Inti:** Setiap orang punya akun dan peran yang berbeda.

| Peran | Tugas utama |
|---|---|
| **User / Staf Gudang** | Scan barang masuk (IN), pindah rak (MOVE), barang keluar (OUT), input manual, lihat rekomendasi FIFO |
| **Admin** | Memantau gudang, cek stok, THROW, melihat log, daftar MD, membuat label |
| **Super Admin** | Semua fitur admin + kelola pengguna, kelola lokator, update data master |
| **Admin Cetak (PC)** | Khusus membuat label, melihat riwayat cetak, dan update data |
| **User Desktop** | Input transaksi IN/OUT dari PC dan melihat rekomendasi FIFO |

**Alur akun:**
- Pengguna daftar dengan **Nama, NIK, dan password**.
- Akun baru harus **disetujui admin** sebelum bisa membuka data.
- Salah password 5 kali membuat login menunggu 60 detik.

**Fokus presentasi:** **User (staf gudang)** dan **Admin**.

**Catatan presenter:**  
Jelaskan peran dengan sederhana: user adalah orang lapangan yang scan barang; admin adalah orang yang memantau dan mengatur data. Super admin dan role lain adalah tambahan hak akses.

---

## Slide 4 — Fitur Admin & Super Admin

**Inti:** Admin punya satu tempat untuk memantau dan mengelola gudang.

**Fitur utama admin:**
- **Monitoring:** 5 angka ringkasan (Total Lokator, Total Item, Total Quantity, MD Expired, Input Manual), grafik aktivitas, filter tanggal dan shift, update otomatis.
- **Inventory:** cari dan filter stok, lihat total item & qty, pilih banyak barang lalu **THROW** dengan alasan (ZONK, Refresh locator, EOT, Passing MD, BTP, atau alasan sendiri).
- **Log:** riwayat transaksi lengkap (part, qty, kode unik, lokator, waktu, status, NIK & nama pengguna), filter tanggal/kolom, ekspor Excel.
- **MD List:** daftar barang yang sudah kedaluwarsa, dihitung otomatis 3 bulan setelah bulan MD.
- **Create Labels:** pilih part, qty, jumlah salinan, mode Normal/RE, preview label, antrean cetak, riwayat cetak.
- **Update Data:** tambah/edit/hapus part, impor dari Excel, unduh template, tandai part **Needs MD**.
- **Manage Locator:** atur kapasitas rak dan hapus lokator.
- **Manage Users:** setujui/tolak akun, ubah peran, hapus pengguna.
- **Export Excel:** unduh data monitoring, stok, dan log.

**Khusus Super Admin:** kelola pengguna dan lokator.

**Catatan presenter:**  
Tekankan tiga hal yang paling terasa bagi admin: monitoring visual, THROW yang tercatat alasannya, dan log yang bisa langsung diekspor ke Excel.

---

## Slide 5 — Fitur User / Staf Gudang

**Inti:** Staf gudang cukup scan, sistem yang mengurus sisanya.

**Fitur utama user:**
- **Login** dengan NIK dan password.
- **Dashboard:** tab **Pivot** (rekomendasi), **Transactions** (tombol IN/MOVE/OUT), **Scan OUT** (antrean keluar), dan **Profile**.
- **IN (Barang Masuk):** pilih rak tujuan, scan barang. Barang dobel ditolak. Bisa tambah lokator baru.
- **MOVE (Pindah Rak):** buka rak tujuan, scan barang. Sistem otomatis memindahkan barang dari rak lama. Kapasitas rak ikut dicek.
- **OUT (Barang Keluar):** scan banyak barang, semuanya masuk antrean, lalu tekan **Kirim** sekali untuk memproses semuanya. Barang dobel atau sudah pernah OUT ditolak.
- **Input Manual:** untuk barang tanpa QR, cukup isi nama part, jumlah, dan MD (opsional).
- **Cara scan:** bisa pakai **scanner genggam** atau **kamera HP**.
- **Umpan balik suara:** bunyi berbeda untuk scan sukses, dobel, dan error.
- **Tahan offline:** jika internet putus, scan disimpan sementara di perangkat dan dikirim ulang otomatis saat online.

**Catatan presenter:**  
Ini bagian paling penting untuk pengguna lapangan. Tunjukkan bahwa alurnya hanya: pilih menu → pilih rak → scan → selesai. Tidak ada sheet dan tidak ada macro.

---

## Slide 6 — Fitur Pendukung untuk User

**Inti:** Fitur yang membuat pekerjaan user lebih nyaman dan mengurangi kesalahan.

**Fitur pendukung:**
- **Halaman QR layar penuh:** lihat QR setiap barang di rak, geser kiri/kanan untuk pindah barang, layar tetap menyala.
- **Cetak label thermal:** tombol cetak untuk label 58×40 mm lewat dialog cetak browser.
- **Status MD otomatis:** barang yang sudah lewat 3 bulan dari bulan MD ditandai merah **Expired**.
- **Info rak:** kartu rak menampilkan jumlah item, total qty, dan jumlah barang expired.
- **Rekomendasi FIFO (Pivot):** cari part atau lokator, lalu sistem menampilkan barang yang paling lama masuk lebih dulu.
- **Pencarian lokator cepat:** ketik atau scan nama rak, lalu rak langsung terbuka.
- **Proteksi dobel:** barang yang sudah tercatat tidak bisa diinput dua kali.
- **Barang manual ditandai “Manual”** di daftar barang dan halaman QR.

**Catatan presenter:**  
Fitur-fitur ini menjawab keluhan lama: susah tahu barang mana yang harus dipakai dulu, sering dobel input, dan label/QR harus dilihat di Excel.

---

## Slide 7 — Perbandingan Lengkap: Fitur, Kecepatan, Keamanan

| Aspek | Excel Lama | Web App Sekarang |
|---|---|---|
| **Tampilan & perangkat** | PC Windows + Excel, pindah-pindah sheet | HP, tablet, atau PC lewat browser, menu lebih jelas |
| **Login & akses** | Ditentukan nama pengguna Windows, banyak yang hanya bisa baca | Akun NIK + password, disetujui admin, peran jelas |
| **Jejak pelaku** | Tidak tercatat siapa yang input | Setiap item mencatat NIK & nama petugas |
| **Kecepatan scan** | Scanner mengetik ke sel, lalu jalankan macro | Scan langsung diproses, ada suara sukses/dobel/error |
| **Pindah barang** | Status lokator diatur manual | Otomatis saat scan di rak tujuan |
| **Barang keluar** | Satu per satu / manual | Antrean banyak barang, kirim sekali |
| **Koneksi putus** | Bergantung file jaringan kantor | Data masuk antrean di perangkat, kirim ulang otomatis |
| **Kesalahan dobel** | Bisa lolos | Ditolak otomatis |
| **MD / kedaluwarsa** | Tidak ada peringatan otomatis | Otomatis dihitung 3 bulan setelah bulan MD, ditandai merah |
| **FIFO** | Tidak ada rekomendasi | Ada rekomendasi barang paling lama masuk |
| **THROW / buang barang** | Lewat macro di sheet INV | Halaman khusus, pilih banyak barang, alasan tercatat |
| **Log & monitoring** | Sheet LOG, arsip mingguan, pantau manual | Log + filter lengkap, ekspor Excel, grafik aktivitas & shift |
| **Label & update data** | Sheet PRINT + macro; master part refresh manual | Create Labels dengan preview & riwayat; Update Data bisa impor Excel |

**Kesimpulan:**  
- **Fitur:** lebih lengkap, banyak pekerjaan manual jadi otomatis.  
- **Kecepatan:** lebih cepat karena scan langsung diproses dan barang pindah/keluar bisa sekaligus.  
- **Keamanan:** lebih aman karena ada akun pribadi, persetujuan admin, dan jejak pelaku transaksi.

**Catatan presenter:**  
Jangan bacakan semua baris tabel. Ambil 3–4 contoh paling kuat: keamanan akun, kecepatan scan, pindah barang otomatis, dan laporan Excel yang langsung jadi.

---

## Slide 8 — Prototype: Yang Harus Ditunjukkan Saat Demo

**Judul:** Demo Langsung Aplikasi

**Urutan demo yang disarankan:**
1. **Halaman login** — tunjukkan login dengan NIK dan password.
2. **Dashboard user** — tunjukkan tab Pivot, Transactions, Scan OUT, Profile, dan status Online.
3. **Pivot / FIFO** — cari part atau lokator, tunjukkan urutan FIFO dan FIFO #1.
4. **IN & scan dobel** — pilih rak, scan barang, tunjukkan bunyi sukses; scan barang yang sama lagi untuk menunjukkan peringatan dobel.
5. **MOVE (pindah rak)** — scan barang di rak tujuan, tunjukkan barang otomatis pindah.
6. **Input manual & offline** — tambah barang tanpa QR (tunjukkan penanda “Manual”); jika memungkinkan tunjukkan banner menunggu kirim saat koneksi bermasalah.
7. **OUT (barang keluar)** — scan beberapa barang, tunjukkan antrean, lalu tekan Kirim.
8. **Halaman QR & cetak** — buka QR layar penuh, geser antar barang, tunjukkan label thermal (jika printer tersedia).
9. **Admin — Monitoring** — tunjukkan 5 angka ringkasan, grafik aktivitas, filter tanggal & shift.
10. **Admin — MD List** — tunjukkan barang expired berwarna merah.
11. **Admin — Inventory, THROW, Log & Export** — tunjukkan filter stok, pilih barang + alasan THROW, lalu tunjukkan riwayat log dan unduh Excel.
12. **Admin — Create Labels & Data Master** — tunjukkan preview/antrean label, lalu sekilas Update Data, Manage Users, dan Manage Locator.

**Yang perlu disiapkan sebelum demo:**
- Akun **user** dan **admin** yang sudah disetujui.
- Data contoh: beberapa lokator dan barang (termasuk barang expired dan barang manual).
- Scanner genggam atau kamera HP untuk scan.
- Printer thermal jika ingin memperlihatkan cetak label.
- Koneksi internet; siapkan juga cara memperlihatkan kondisi offline bila memungkinkan.

**Pesan penutup:**  
Sistem baru membuat pekerjaan gudang lebih cepat, lebih aman, dan lebih mudah dipantau. Terima kasih — silakan bertanya.

**Catatan presenter:**  
Saat demo, berhenti di setiap langkah dan tunjukkan hasilnya di layar. Jangan menjelaskan istilah teknis; fokus ke “mudah dipakai”, “langsung terlihat hasilnya”, dan “tidak perlu buka Excel”.

---

# Lampiran — Prompt Style PPT (untuk disalin)

> Salin seluruh isi kotak di bawah ini ke AI pembuat PPT / desainer presentasi.

```text
Kamu adalah desainer presentasi profesional. Buatkan desain slide PowerPoint 16:9 untuk presentasi "Dari Excel ke Aplikasi Web: Sistem Manajemen Gudang Printec".

AUDIENS:
Staf gudang, admin, dan manajemen yang tidak terbiasa dengan istilah teknis. Gunakan Bahasa Indonesia yang sederhana, kalimat pendek, dan hindari istilah teknis (jangan sebut React, API, database Access, RPC, localStorage, dsb).

TUJUAN PRESENTASI:
Menunjukkan bahwa sistem baru lebih mudah dipakai, lebih cepat, lebih aman, dan lebih mudah dipantau dibanding Excel lama.

STYLE VISUAL:
- Nuansa modern corporate-logistics: bersih, rapi, profesional, tidak ramai.
- Background putih / abu-abu sangat muda (#F8FAFC).
- Warna utama: navy #1E3A8A dan biru #2563EB.
- Warna teks: #0F172A dan #475569.
- Warna status: merah #DC2626 untuk Expired/peringatan, hijau #059669 untuk sukses, kuning #F59E0B untuk highlight.
- Font: Inter atau Poppins/Segoe UI. Judul 30-40pt, isi 16-20pt.
- Gunakan kartu (rounded corners), ikon garis sederhana (warehouse, scan, box, QR, grafik), dan tabel yang bersih.
- Maksimal 5-6 poin per slide. Jangan menaruh paragraf panjang.
- Konsisten di semua slide: posisi judul, ukuran font, warna, dan jarak antar elemen.

ATURAN AREA KOSONG UNTUK SCREENSHOT (PENTING):
Setiap area screenshot harus dibuat sebagai kotak kosong berwarna sangat terang dengan garis putus-putus abu-abu dan label kecil. JANGAN mengisi kotak itu dengan gambar atau ilustrasi buatan AI. Biarkan kosong agar saya bisa menempelkan screenshot asli.
- Slide 1: di bawah judul, buat 2 kotak kosong besar berdampingan. Kiri label "Screenshot Web App (Sekarang)", kanan label "Screenshot Excel (Dulu)". Masing-masing lebar sekitar 45% dan tinggi sekitar 55% area slide.
- Slide 2: teks di kiri sekitar 55%, kanan sekitar 42% berupa kotak kosong tinggi untuk "Screenshot Excel Lama".
- Slide 3: tidak perlu kotak screenshot; fokus ke tabel 5 peran pengguna.
- Slide 4: teks fitur admin di kiri sekitar 55%, kanan sekitar 40% berupa kotak kosong untuk "Screenshot Admin Monitoring" (boleh satu kotak besar atau dua kotak bertumpuk: Monitoring dan MD List).
- Slide 5: teks fitur user di kiri sekitar 55%, kanan sekitar 40% berupa kotak kosong untuk "Screenshot Dashboard User / Scan Barang".
- Slide 6: teks fitur pendukung user di kiri sekitar 55%, kanan sekitar 40% berupa kotak kosong untuk "Screenshot QR Full Screen / Pivot FIFO".
- Slide 7: tabel perbandingan lebar penuh, TIDAK perlu kotak screenshot. Buat tabel mudah dibaca, maksimal 13 baris, dengan kolom "Aspek", "Excel Lama", "Web App Sekarang".
- Slide 8: daftar demo di kiri sekitar 58%; kanan sekitar 35% biarkan area kosong/netral untuk catatan demo atau screenshot tambahan, tidak wajib berisi gambar.

ISI RINGKAS SETIAP SLIDE:
1. Introduction: judul, subjudul, 2 kotak screenshot (web app & Excel), pesan pembuka bahwa gudang sekarang pakai aplikasi web yang lebih cepat, aman, dan mudah dipantau; di akhir ada demo.
2. Penjelasan Excel yang Dulu: jelaskan singkat bahwa dulu semua lewat file Excel + macro + file database kantor; pindah sheet SCAN, INV, LOG, PRINT; scan mengetik ke sel; cetak label dari sheet PRINT; keterbatasan: harus PC dengan Excel, banyak langkah manual, tidak ada MD otomatis, tidak ada FIFO, tidak ada dashboard, tidak ada antrean offline, tidak ada catatan pelaku.
3. Peran Pengguna: tabel 5 peran: User/Staf Gudang, Admin, Super Admin, Admin Cetak (PC), User Desktop. Jelaskan singkat tugas masing-masing. Tambahkan alur akun: daftar dengan Nama, NIK, password; akun baru disetujui admin; salah password 5 kali menunggu 60 detik. Fokus presentasi: User dan Admin.
4. Fitur Admin & Super Admin: Monitoring (5 angka ringkasan, grafik aktivitas, filter tanggal & shift, update otomatis); Inventory (cari/filter stok, total, THROW banyak barang + alasan); Log (riwayat lengkap, filter, ekspor Excel); MD List (barang expired otomatis 3 bulan setelah bulan MD); Create Labels (pilih part, qty, salinan, mode Normal/RE, preview, antrean, riwayat cetak); Update Data (tambah/edit/hapus part, impor Excel, tandai Needs MD); Manage Locator (kapasitas rak, hapus); Manage Users (setujui akun, ubah peran, hapus). Super Admin bisa semua + kelola pengguna & lokator.
5. Fitur User / Staf Gudang: login NIK + password; dashboard tab Pivot, Transactions, Scan OUT, Profile; IN (pilih rak, scan barang baru, dobel ditolak, tambah lokator); MOVE (scan barang di rak tujuan, otomatis pindah, kapasitas dicek); OUT (scan banyak barang, antrean, kirim sekali, dobel ditolak); Input Manual (barang tanpa QR: nama part, qty, MD opsional); scan pakai scanner genggam atau kamera HP; suara berbeda untuk sukses/dobel/error; offline (data tersimpan sementara, dikirim ulang otomatis).
6. Fitur Pendukung untuk User: QR layar penuh (geser kiri/kanan, layar tetap menyala); cetak label thermal 58x40 mm; status MD otomatis (merah Expired); info rak (jumlah item, total qty, jumlah expired); rekomendasi FIFO (cari part/lokator, tampilkan barang paling lama masuk); pencarian lokator cepat; proteksi dobel; barang manual ditandai "Manual".
7. Perbandingan Lengkap: tabel dengan baris: Tampilan & perangkat; Login & akses; Jejak pelaku; Kecepatan scan; Pindah barang; Barang keluar; Koneksi putus; Kesalahan dobel; MD/kedaluwarsa; FIFO; THROW; Log & monitoring; Label & update data. Kolom Excel Lama vs Web App Sekarang. Di bawah tabel beri 3 kesimpulan singkat: Fitur lebih lengkap; Kecepatan lebih cepat; Keamanan lebih aman.
8. Prototype: daftar urutan demo: login; dashboard user; Pivot/FIFO; IN & scan dobel; MOVE; input manual & offline; OUT; halaman QR & cetak; admin Monitoring; admin MD List; admin Inventory/THROW/Log/Export; admin Create Labels & Data Master. Tambahkan pesan penutup: lebih cepat, lebih aman, lebih mudah dipantau.

HASIL YANG DIINGINKAN:
- 8 slide yang konsisten, siap diedit, tidak terlalu padat.
- Tidak ada istilah teknis.
- Kotak screenshot benar-benar kosong dan jelas posisinya.
- Gunakan ikon dan warna secukupnya, jangan berlebihan.
```
