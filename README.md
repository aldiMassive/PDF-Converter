# PDF Tools

Gabung, pisah, konversi, perkecil, dan edit file PDF, plus pemeriksa berkas pendaftaran CPNS Mahkamah Agung 2026. Semuanya berjalan di browser, tanpa server dan tanpa upload.
Situs ini murni statis: tidak ada langkah build.

## Fitur

- **Gabung**: PDF dan file lain (gambar, Word, Excel, CSV, HTML, Markdown, teks) digabung jadi satu PDF. Urutan bisa diubah dengan drag atau tombol panah.
- **Pisah**: ambil rentang halaman (`1-3, 5, 8-`), bagi per N halaman, atau satu file per halaman. Hasil banyak file bisa diunduh sebagai ZIP.
- **Konversi ke PDF**: tiap file menjadi satu PDF. Ada pilihan ukuran halaman (A4, Letter, sesuai gambar) dan margin.
- **Perkecil**: kurangi ukuran PDF sekitar 20%, 50%, atau 75% (file non-PDF dikonversi dulu). Bertahap dari yang paling halus: gambar di dalam PDF dikompres ulang (JPEG dan PNG/Flate 8-bit RGB/abu-abu; teks tetap teks), lalu bila target belum tercapai dan opsinya dicentang, tiap halaman dijadikan gambar JPEG lewat pdf.js (teks tidak bisa dipilih lagi). Berhenti di tahap pertama yang memenuhi target. Persentase adalah target: PDF teks murni biasanya tidak bisa diperkecil tanpa dijadikan gambar, dan hasil terkecil yang berhasil tetap diberikan.

- **Edit**: sunting PDF langsung di web, tanpa software tambahan.
  - Tambah **teks** (font Helvetica/Times/Courier, tebal, miring, warna, ukuran), **gambar**, **sorotan**, **kotak**, **coretan bebas**, dan **penutup** (kotak solid).
  - **Ubah teks**: klik teks asli di halaman. Teks yang berdampingan di kolom berbeda tidak digabung, dan kalimat yang terbungkus beberapa baris dalam satu kolom dianggap satu paragraf. Teks lama ditutup dengan warna latar yang diambil dari halaman, lalu teks baru ditulis dan otomatis terbungkus sesuai lebar kolom aslinya.
  - Operasi halaman: putar, hapus, urutkan, sisipkan halaman kosong. Ada urungkan/ulangi, zoom, dan objek bisa digeser, diubah ukurannya, atau digeser dengan tombol panah.
  - Opsi **Ratakan** saat menyimpan: semua halaman dijadikan gambar supaya teks yang ditutup benar-benar hilang dari file (teks tidak bisa dipilih lagi).

- **Cek formasi**: memeriksa berkas pendaftaran CPNS Mahkamah Agung 2026 untuk satu formasi saja, Penata Kelola Sistem dan Teknologi Informasi. Syaratnya diambil dari pengumuman resmi MA dan data BKN (`data/incaran.json`).
  - Ada enam kolom unggah, satu per berkas. Lima untuk seleksi administrasi: ijazah S-1, transkrip, bukti akreditasi, surat keterangan sehat, dan surat lamaran dan pernyataan. Kolom keenam untuk sertifikat bahasa Inggris (TOEFL ITP/PBT 450, iBT 45, atau IELTS 5.0, diterbitkan paling lama 2 tahun sebelum pendaftaran), yang diunggah setelah lulus SKD sehingga dinilai terpisah dan tidak memengaruhi vonis administrasi. Tiap berkas dibaca dan diperiksa sendiri-sendiri begitu diunggah, tanpa skenario yang ditulis di depan. Dokumen yang hanya berlaku bersyarat (lulusan luar negeri, disabilitas, Papua) dicantumkan sebagai daftar, tidak diperiksa.
  - Isi dibaca langsung dari PDF berteks. Untuk scan, gambar, atau PDF tanpa teks dipakai OCR (tesseract.js, diunduh sekitar 15 MB dari CDN pada pemakaian pertama; berkasnya tidak ikut dikirim).
  - Yang diperiksa per berkas: jenis dokumen (ijazah sementara dan SKL ditolak), jenjang S-1, prodi harus persis ada dalam daftar formasi, IPK minimal 2,75, tanda legalisir, scan berwarna, tanggal surat sehat yang harus sejak 27 November 2026, fasilitas kesehatan pemerintah, tinggi badan, berat badan, dan IMT, instansi dan jabatan di surat lamaran, serta akreditasi yang cocok dengan prodi dan masa lulus.
  - Pencocokan antar berkas: nama, prodi, perguruan tinggi, dan tanggal lahir harus konsisten. Usia dihitung dari tanggal lahir di berkas dan dinilai tepat sampai hari ("35 tahun 0 bulan 0 hari" berarti 35 tahun 1 hari sudah ditolak).
  - Vonisnya dihasilkan dari temuan nyata: ada yang gagal berarti tidak memenuhi, ada yang belum terbaca atau terverifikasi berarti belum bisa disimpulkan, dan hanya bila semuanya lolos hasilnya memenuhi. Teks yang terbaca dari tiap berkas bisa dilihat untuk memeriksa pembacaannya.
  - Di bagian paling bawah ada "Ringkasan akhir": status teks (LULUS, LULUS DENGAN CATATAN, TIDAK LULUS, atau BELUM DAPAT DISIMPULKAN), daftar yang salah beserta apa yang harus dilakukan menurut pengumuman (dengan nomor bab), penanda apakah masalahnya bisa diperbaiki dengan berkas baru atau tidak, dan tombol untuk menyalin ringkasannya sebagai teks.
  - **Ini pemeriksaan isi berkas, bukan keputusan panitia.** Keaslian, cap, tanda tangan, keabsahan meterai, dan kebenaran pernyataan diri tidak bisa dibuktikan dari isi berkas, dan itu dinyatakan di hasilnya.

Setiap hasil punya tombol **Unduh** (dan **Lihat** untuk membukanya di tab baru).

## Tampilan

<table>
  <tr>
    <td width="50%"><img src="docs/gabung.png" alt="Tab Gabung: daftar file yang bisa diurutkan, nama file hasil, dan tombol unduh"><br><sub><b>Gabung</b></sub></td>
    <td width="50%"><img src="docs/pisah.png" alt="Tab Pisah: pilihan rentang halaman, bagi per N halaman, atau satu file per halaman"><br><sub><b>Pisah</b></sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/konversi.png" alt="Tab Konversi ke PDF: beberapa file diubah jadi PDF dan diunduh sebagai ZIP"><br><sub><b>Konversi ke PDF</b></sub></td>
    <td width="50%"><img src="docs/perkecil.png" alt="Tab Perkecil: pilihan kurangi 20%, 50%, atau 75% dengan ringkasan ukuran sebelum dan sesudah"><br><sub><b>Perkecil</b></sub></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/cek.png" alt="Tab Cek formasi: pemeriksaan per berkas dan simulasi seleksi administrasi"><br><sub><b>Cek formasi</b></sub></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/edit.png" alt="Tab Edit: toolbar alat, teks asli yang bisa diklik per paragraf, dan halaman PDF"><br><sub><b>Edit</b></sub></td>
  </tr>
</table>

Tampilan mengikuti tema terang/gelap sistem. Tangkapan layar di atas memakai tema terang.

## Menjalankan lokal

```sh
npm run dev      # http://localhost:2000
```

Atau layani folder ini dengan server statis apa pun. Jangan buka `index.html` langsung lewat `file://`, karena ES module dan Web Worker butuh `http(s)`.

## Deploy

- **Vercel**: import repo, Framework Preset `Other`, kosongkan Build Command, Output Directory `.`.
- **GitHub Pages**: Settings → Pages → Deploy from branch → `main` / root. Semua path relatif, jadi aman dipasang di subpath (`user.github.io/PDF-Converter/`).

## Struktur

```
index.html
css/style.css
docs/           tangkapan layar untuk README
js/app.js        UI: tab, dropzone, daftar file, tombol unduh
js/worker.js     Web Worker: merge, split, zip (pdf-lib + fflate)
js/convert.js    deteksi tipe file + konversi tiap format ke PDF
js/render.js     mesin layout: HTML/teks/tabel -> halaman PDF vektor
js/editor.js     editor PDF: tampilan halaman (pdf.js), anotasi, ubah teks, operasi halaman, simpan (pdf-lib)
js/check.js      cek berkas pendaftaran: pembaca berkas (teks/OCR), pemeriksa per jenis berkas, pencocokan antar berkas
js/shrink.js     perkecil PDF: kompres ulang gambar, atau halaman jadi gambar (pdf.js)
js/lib.js        loader library vendor (dimuat saat dibutuhkan)
vendor/          pdf-lib, fflate, marked, mammoth, SheetJS, pdf.js (sudah di-commit)
scripts/vendor.js  salin build library dari node_modules ke vendor/
```

Memperbarui library: `npm install` lalu `npm run vendor`, lalu commit folder `vendor/`.

## Data syarat formasi

Syarat yang dipakai tab Cek formasi ada di `data/incaran.json`: baris resmi BKN untuk formasi itu (tidak diubah), ditambah syarat dari pengumuman instansi beserta nomor pasalnya (batas pendaftaran, IPK minimal, dokumen tambahan, pernyataan). Isinya salinan per tanggal di field `snapshot`, jadi perbarui berkas itu bila pengumuman atau data BKN berubah. Untuk formasi lain, ganti isi berkas ini.

API formasi BKN (`api-rekrutmen.bkn.go.id`) hanya menjawab permintaan dari situs BKN sendiri dan menolak akses otomatis, jadi situs ini tidak memanggilnya. Salinan data diambil sendiri dari browser lalu disimpan di berkas itu.

Berkas yang kamu unggah di tab Cek formasi tidak disimpan dan tidak dikirim ke mana pun.

## Cara kerja dan kecepatan

- Perkecil berjalan di main thread (butuh canvas untuk mengompres gambar), dengan progres per gambar/halaman. pdf.js (sekitar 1,4 MB) hanya dimuat bila tahap "halaman jadi gambar" benar-benar dibutuhkan.
- Merge/split/zip berjalan di Web Worker, jadi UI tetap responsif untuk PDF besar. Menyimpan tanpa object stream dan ZIP level 0 dipilih demi kecepatan.
- Konversi dokumen tidak memakai screenshot/canvas. Isi dirender langsung sebagai teks dan garis vektor memakai font standar PDF (Helvetica/Courier) tanpa embed font, sehingga cepat, file kecil, dan teksnya bisa dipilih/dicari.
- Library besar (mammoth untuk .docx, SheetJS untuk Excel, marked untuk Markdown) hanya dimuat saat jenis file itu dipakai.
- Hasil uji lokal di Edge: gabung 5 PDF (1000 halaman) sekitar 0,9 dtk, pisah 200 halaman jadi 4 file sekitar 0,15 dtk, file teks 6 MB (2000+ halaman) sekitar 4 dtk.

## Batasan

- Dokumen **dirender ulang**, bukan disalin persis. Font, warna, CSS, header/footer, dan tata letak halaman asli tidak terbawa; isi, judul, daftar, tabel, tautan, dan gambar tetap ada.
- Hanya karakter Latin yang tampil (font standar PDF). Karakter lain, seperti CJK dan emoji, diganti `?` dan UI memberi peringatan. Mengatasinya butuh embed font Unicode (menambah ukuran file dan waktu proses).
- Belum didukung: `.doc`, `.ppt/.pptx`, `.rtf`, `.odt`, TIFF, HEIC. PDF berpassword tidak bisa diproses.
- Gambar di HTML hanya dimuat jika tertanam (data URI); gambar dari internet sengaja tidak diambil.
- **Edit** tidak mengubah isi PDF aslinya, melainkan menumpuk objek baru di atasnya. "Ubah teks" menutup teks lama dan menulis teks baru dengan font standar PDF (Helvetica/Times/Courier), jadi jenis font bisa berbeda dari aslinya dan hanya karakter Latin yang tampil. Teks lama masih ada di bawah penutup (bisa disalin) sampai opsi Ratakan dipakai. Teks yang miring atau vertikal belum bisa diubah lewat klik, dan PDF berformulir/bookmark tetap utuh hanya bila tidak ada halaman yang dihapus.
- **Perkecil** hanya menyentuh gambar JPEG dan PNG/Flate 8-bit RGB/abu-abu. Gambar CMYK, palet warna (Indexed), dan format lain dilewati. PDF yang isinya teks murni nyaris tidak bisa diperkecil kecuali dijadikan gambar, dan itu bisa membuatnya lebih besar. Pada kasus itu file asli dikembalikan dan UI memberi tahu. Mode "halaman jadi gambar" menghilangkan teks yang bisa dipilih, tautan, dan anotasi.
- **Cek formasi** membaca teks dari berkas. PDF berteks dibaca dengan akurat, sedangkan scan dan gambar bergantung pada kualitas OCR (hasil yang kurang jelas ditandai belum terverifikasi, bukan dianggap lolos). Pola pembacaan dibuat untuk tata letak ijazah dan transkrip yang umum, jadi format yang tidak biasa bisa gagal terbaca. Bila itu terjadi, lihat "Teks yang terbaca" di tiap kolom. Hanya formasi umum yang dicakup; formasi disabilitas (surat dokter dan video) tidak.
- Semua file dibaca ke memori browser, jadi file sangat besar (ratusan MB) bergantung pada RAM perangkat.
