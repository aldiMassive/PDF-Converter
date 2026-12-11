# PDF Tools

Gabung, pisah, dan konversi file ke PDF. Semuanya berjalan di browser, tanpa server dan tanpa upload.
Situs ini murni statis: tidak ada langkah build.

## Fitur

- **Gabung**: PDF dan file lain (gambar, Word, Excel, CSV, HTML, Markdown, teks) digabung jadi satu PDF. Urutan bisa diubah dengan drag atau tombol panah.
- **Pisah**: ambil rentang halaman (`1-3, 5, 8-`), bagi per N halaman, atau satu file per halaman. Hasil banyak file bisa diunduh sebagai ZIP.
- **Konversi ke PDF**: tiap file menjadi satu PDF. Ada pilihan ukuran halaman (A4, Letter, sesuai gambar) dan margin.

Setiap hasil punya tombol **Unduh** (dan **Lihat** untuk membukanya di tab baru).

## Menjalankan lokal

```sh
npm run dev      # http://localhost:3000
```

Atau layani folder ini dengan server statis apa pun. Jangan buka `index.html` langsung lewat `file://`, karena ES module dan Web Worker butuh `http(s)`.

## Deploy

- **Vercel**: import repo, Framework Preset `Other`, kosongkan Build Command, Output Directory `.`.
- **GitHub Pages**: Settings → Pages → Deploy from branch → `main` / root. Semua path relatif, jadi aman dipasang di subpath (`user.github.io/PDF-Converter/`).

## Struktur

```
index.html
css/style.css
js/app.js        UI: tab, dropzone, daftar file, tombol unduh
js/worker.js     Web Worker: merge, split, zip (pdf-lib + fflate)
js/convert.js    deteksi tipe file + konversi tiap format ke PDF
js/render.js     mesin layout: HTML/teks/tabel -> halaman PDF vektor
js/lib.js        loader library vendor (dimuat saat dibutuhkan)
vendor/          pdf-lib, fflate, marked, mammoth, SheetJS (sudah di-commit)
scripts/vendor.js  salin build library dari node_modules ke vendor/
```

Memperbarui library: `npm install` lalu `npm run vendor`, lalu commit folder `vendor/`.

## Cara kerja dan kecepatan

- Merge/split/zip berjalan di Web Worker, jadi UI tetap responsif untuk PDF besar. Menyimpan tanpa object stream dan ZIP level 0 dipilih demi kecepatan.
- Konversi dokumen tidak memakai screenshot/canvas. Isi dirender langsung sebagai teks dan garis vektor memakai font standar PDF (Helvetica/Courier) tanpa embed font, sehingga cepat, file kecil, dan teksnya bisa dipilih/dicari.
- Library besar (mammoth untuk .docx, SheetJS untuk Excel, marked untuk Markdown) hanya dimuat saat jenis file itu dipakai.
- Hasil uji lokal di Edge: gabung 5 PDF (1000 halaman) sekitar 0,9 dtk, pisah 200 halaman jadi 4 file sekitar 0,15 dtk, file teks 6 MB (2000+ halaman) sekitar 4 dtk.

## Batasan

- Dokumen **dirender ulang**, bukan disalin persis. Font, warna, CSS, header/footer, dan tata letak halaman asli tidak terbawa; isi, judul, daftar, tabel, tautan, dan gambar tetap ada.
- Hanya karakter Latin yang tampil (font standar PDF). Karakter lain, seperti CJK dan emoji, diganti `?` dan UI memberi peringatan. Mengatasinya butuh embed font Unicode (menambah ukuran file dan waktu proses).
- Belum didukung: `.doc`, `.ppt/.pptx`, `.rtf`, `.odt`, TIFF, HEIC. PDF berpassword tidak bisa diproses.
- Gambar di HTML hanya dimuat jika tertanam (data URI); gambar dari internet sengaja tidak diambil.
- Semua file dibaca ke memori browser, jadi file sangat besar (ratusan MB) bergantung pada RAM perangkat.
