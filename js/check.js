// Cek berkas: seleksi administrasi CPNS Mahkamah Agung 2026, formasi Penata Kelola Sistem dan Teknologi Informasi.
// Tiap berkas diunggah ke kolomnya sendiri, dibaca (teks PDF, atau OCR untuk scan/gambar) dan diperiksa satu per satu
// terhadap syarat resmi. Hasilnya dicocokkan antar berkas. Semua berjalan di browser; berkas tidak dikirim ke mana pun.
// Yang tidak bisa dibuktikan dari isi berkas ditandai "belum terverifikasi", tidak pernah dianggap lolos.
import { loadPdfjs } from './shrink.js';

const DATA = new URL('../data/incaran.json', import.meta.url);
const OCR_SRC = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
const MAX_TEXT_PAGES = 12;
const MAX_OCR_PAGES = 6;
const COLOR_MIN = 0.0005; // porsi piksel berwarna minimal agar dianggap scan berwarna

const SLOTS = [
  { key: 'ijazah', title: 'Ijazah S-1', rule: 'Ijazah asli sesuai jabatan, scan berwarna. Surat keterangan lulus atau ijazah sementara ditolak.', src: 'Bab V.B.1.a.1 dan Bab IV no. 19' },
  { key: 'transkrip', title: 'Transkrip nilai', rule: 'Transkrip asli (bukan legalisir) yang memuat IPK, scan berwarna. IPK minimal 2,75.', src: 'Bab V.B.2 dan Bab IV no. 12' },
  { key: 'akreditasi', title: 'Bukti akreditasi', rule: 'Surat akreditasi atau tangkapan layar PDDIKTI/BAN-PT untuk perguruan tinggi dan/atau prodi pada saat kelulusan.', src: 'Bab V.B.1.a.2' },
  { key: 'sehat', title: 'Surat keterangan sehat', rule: 'Dari dokter pemerintah, dikeluarkan mulai tanggal pendaftaran dibuka. Teks persyaratan di SSCASN meminta tinggi badan, berat badan, dan IMT tercantum.', src: 'Bab V.B.4 dan data BKN' },
  { key: 'lamaran', title: 'Surat lamaran dan pernyataan', rule: 'Diunduh dari SSCASN, ditandatangani, dan dibubuhi meterai Rp10.000 (tempel atau e-meterai), scan berwarna.', src: 'Bab V.B.3 dan data BKN' },
  { key: 'bahasa', later: true, title: 'Sertifikat bahasa Inggris', rule: 'TOEFL ITP/PBT minimal 450, iBT 45, atau IELTS 5.0, diterbitkan paling lama 2 tahun sebelum tanggal pendaftaran. Diunggah setelah lulus SKD sehingga tidak dinilai di seleksi administrasi, tetapi harus sudah kamu miliki.', src: 'Bab IV no. 16 dan Bab V.B.5' },
];

// ---------- teks ----------
const clean = (t) => String(t || '').replace(/[ \t\u00a0]+/g, ' ');
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const STOP = new Set(['DAN', 'DI', 'PROGRAM', 'STUDI', 'ILMU', 'S', 'D']);
const tokens = (s) => new Set(norm(s).split(' ').filter((t) => t && !STOP.has(t)));
function similarity(a, b) {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const t of A) if (B.has(t)) n++;
  return n / (A.size + B.size - n);
}
function overlap(a, b) {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const t of A) if (B.has(t)) n++;
  return n / Math.min(A.size, B.size);
}
const hasPhrase = (hay, needle) => ` ${norm(hay)} `.includes(` ${norm(needle)} `);

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, ags: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');
function mkIso(y, m, d) {
  if (y < 1930 || y > 2100) return null;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
}
function findDates(text) {
  const t = clean(text);
  const out = [];
  for (const m of t.matchAll(/\b(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b/g)) {
    const mo = MONTHS[m[2].slice(0, 3).toLowerCase()];
    const iso = mo && mkIso(+m[3], mo, +m[1]);
    if (iso) out.push({ iso, idx: m.index, end: m.index + m[0].length });
  }
  for (const m of t.matchAll(/\b(\d{1,2})\s?[-/.]\s?(\d{1,2})\s?[-/.]\s?(\d{4})\b/g)) {
    const iso = mkIso(+m[3], +m[2], +m[1]);
    if (iso) out.push({ iso, idx: m.index, end: m.index + m[0].length });
  }
  return out.sort((a, b) => a.idx - b.idx);
}
function dateAfter(text, labelRe, span = 90) {
  const t = clean(text);
  const dates = findDates(t);
  const re = new RegExp(labelRe.source, 'gi');
  let m;
  while ((m = re.exec(t))) {
    const end = m.index + m[0].length;
    const d = dates.find((x) => x.idx >= end - 1 && x.idx <= end + span);
    if (d) return d.iso;
  }
  return null;
}
const localISO = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const fmtDate = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
const addYears = (iso, n) => {
  const [Y, M, D] = iso.split('-').map(Number);
  return new Date(Y + n, M - 1, D);
};
function ageYMD(birth, ref) {
  const b = new Date(birth + 'T00:00:00');
  const r = new Date(ref + 'T00:00:00');
  let y = r.getFullYear() - b.getFullYear();
  let m = r.getMonth() - b.getMonth();
  let d = r.getDate() - b.getDate();
  if (d < 0) {
    m--;
    d += new Date(r.getFullYear(), r.getMonth(), 0).getDate();
  }
  if (m < 0) {
    y--;
    m += 12;
  }
  return `${y} tahun ${m} bulan ${Math.max(0, d)} hari`;
}
// Batas "35 tahun 0 bulan 0 hari": keputusan memakai perbandingan tanggal langsung, bukan hitungan selisih.
const ageOk = (birth, ref, min, max) => {
  const r = new Date(ref + 'T00:00:00');
  return r >= addYears(birth, min) && r <= addYears(birth, max);
};

// ---------- ekstraksi isi berkas ----------
function findName(text) {
  const t = clean(text);
  const m = /\b(?:Nama|Name)(?:\s+Lengkap)?(?:\s+Mahasiswa)?(?:\s+Pelamar)?\s*[:：]\s*([A-Za-z][A-Za-z.,'’ -]{2,60}?)(?=\s+(?:Tempat|Tanggal|NIM|NPM|NIK|No\b|Nomor|Program|Fakultas|Jenis|Lahir|Jabatan|Umur|Usia|Alamat|Pekerjaan|Instansi|Tahun|Angkatan|Semester|Status|Kelas|Masuk)\b|\n|$)/i.exec(t);
  return m ? m[1].trim().replace(/[,.\s]+$/, '') : null;
}
function findBirth(text) {
  return dateAfter(text, /(?:tempat\s*(?:dan|,|\/)?\s*(?:tanggal|tgl\.?)\s*lahir|tempat\/tgl\.?\s*lahir|tanggal\s*lahir|tgl\.?\s*lahir|date\s+of\s+birth)[^0-9A-Za-z]{0,3}[A-Za-z .,'-]{0,40}?/, 60);
}
function findGradDate(text) {
  return dateAfter(text, /(?:tanggal\s+(?:kelulusan|lulus|yudisium)|lulus\s+pada\s+tanggal|dinyatakan\s+lulus(?:\s+pada)?(?:\s+tanggal)?|date\s+of\s+graduation|graduation\s+date|yudisium)[^0-9]{0,12}/, 40);
}
function findInstitution(text) {
  const m = /\b(?:Universitas|Institut|Politeknik|Sekolah\s+Tinggi|Akademi|University|Institute)\s+[A-Z][A-Za-z.&' -]{2,60}?(?=\s+(?:Fakultas|Faculty|Program|Nomor|No\b|Tanggal|Akreditasi|Jenjang|Rektor|Dekan|Jl\.|Jalan|memberikan|dengan|menyatakan|bahwa|Kota|Provinsi)\b|\n|$)/.exec(clean(text));
  return m ? m[0].trim() : null;
}
function findIpk(text) {
  const t = clean(text);
  const re = /(?:\bIPK\b|Indeks\s+Prestasi\s+Kumulatif|Cumulative\s+(?:Grade\s+Point\s+Average|GPA)|Grade\s+Point\s+Average|\bGPA\b)[^0-9\n]{0,40}([0-4][.,]\d{1,2})\b/gi;
  let last = null;
  for (const m of t.matchAll(re)) last = parseFloat(m[1].replace(',', '.'));
  if (last != null) return last;
  // Transkrip yang menulis IPK sebagai pecahan: "IPK = Jumlah (Kredit x Nilai) 498.25 / Jumlah Kredit 137 = 3.64".
  // OCR bisa merusak huruf "IPK" dan tanda "=", jadi yang dipercaya adalah angkanya: jumlah (kredit x nilai) dibagi
  // jumlah kredit harus sama dengan IPK yang tercetak. Bila angkanya saling bertentangan, IPK dianggap tidak terbaca.
  const val = (s) => parseFloat(String(s).replace(',', '.'));
  const lastOf = (rx) => [...t.matchAll(rx)].pop() || null;
  const num = lastOf(/Kredit\s*[xX×]\s*Nilai\)?\D{0,4}(\d{2,4}[.,]\d{1,2})/gi);
  const den = lastOf(/Jum\w{2,3}\s+Kredit\D{0,6}(\d{2,3})\b(?:\D{0,6}([0-4][.,]\d{1,2})\b)?/gi);
  const eq = lastOf(/\bI?PK\b[\s\S]{0,200}?=\s*([0-4][.,]\d{1,2})\b/gi);
  const stated = eq ? val(eq[1]) : den && den[2] ? val(den[2]) : null;
  if (num && den) {
    const calc = val(num[1]) / parseInt(den[1], 10);
    if (!(calc >= 0 && calc <= 4)) return null;
    if (stated == null) return Math.round(calc * 100) / 100;
    return Math.abs(calc - stated) <= 0.011 ? stated : null;
  }
  return eq ? stated : null;
}
const STRIP_LEVEL = /^(?:S ?1|SARJANA|STRATA ?(?:1|SATU)|PROGRAM STUDI|PRODI)\s+/;
function prodiCandidates(text, allowed = []) {
  const t = clean(text);
  const re = /(?:Program\s+Studi|Prog\.?\s*Studi|Prodi|Study\s+Program(?:me)?|Jurusan|Major)\s*[:：-]?\s*([A-Za-z][A-Za-z0-9 ()&'’,./-]{2,80}?)(?=\s+(?:Jenjang|Fakultas|Faculty|Strata|Tanggal|Tempat|Nomor|No\b|NIM|NPM|Akreditasi|Gelar|Predikat|IPK|Level|Degree|Jenis|Lulus|Tahun|Angkatan)\b|\n|$)/gi;
  const out = [];
  for (const m of t.matchAll(re)) {
    let c = norm(m[1]);
    // "Fakultas/Program Studi : Teknik/" lalu nama prodi di baris berikutnya (kolom kiri baris itu bisa ikut terbaca).
    if (/\/\s*$/.test(m[1])) {
      const lines = t.slice(m.index + m[0].length).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 2);
      const tail = lines.map((l) => l.replace(/^[A-Za-z][A-Za-z /]{1,40}[:：]\s*\S+\s+(?=\S)/, ''));
      const hit = [...allowed].sort((a, b) => b.length - a.length).find((a) => tail.some((l) => hasPhrase(l, a)));
      c = hit || norm(tail[0] || '') || c;
    }
    for (let i = 0; i < 2; i++) c = c.replace(STRIP_LEVEL, '');
    c = c.replace(/\s(?:S ?1|SARJANA)$/, '').trim();
    if (c) out.push(c);
  }
  return out;
}
function matchProdi(cand, allowed) {
  if (allowed.includes(cand)) return { level: 'exact' };
  let best = { level: 'none', with: null, sim: 0 };
  for (const a of allowed) {
    const s = similarity(a, cand);
    const part = hasPhrase(cand, a) || hasPhrase(a, cand);
    if ((part || s >= 0.6) && s + (part ? 1 : 0) > best.sim) best = { level: 'near', with: a, sim: s + (part ? 1 : 0) };
  }
  if (best.level === 'none' && cand.split(' ').length > 6) return { level: 'garbled' };
  return best;
}
function prodiResult(text, allowed, add, facts) {
  const cands = prodiCandidates(text, allowed);
  let pick = null;
  const rank = { exact: 4, near: 3, none: 2, garbled: 1 };
  for (const c of cands) {
    const k = matchProdi(c, allowed);
    if (!pick || rank[k.level] > rank[pick.k.level]) pick = { c, k };
    if (k.level === 'exact') break;
  }
  if (!pick) {
    const hit = [...allowed].sort((a, b) => b.length - a.length).find((a) => hasPhrase(text, a));
    add('unk', 'Program studi', hit
      ? `Kolom "Program Studi" tidak terbaca. Kata "${hit}" muncul di teks, tetapi bisa jadi hanya bagian dari gelar atau judul lain.`
      : 'Kolom "Program Studi" tidak terbaca.');
    return;
  }
  facts.prodi = pick.c;
  if (pick.k.level === 'exact') add('ok', 'Program studi', `"${pick.c}" ada dalam daftar prodi formasi.`);
  else if (pick.k.level === 'near') add('unk', 'Program studi', `Terbaca "${pick.c}", mirip "${pick.k.with}" tetapi tidak persis sama. SSCASN mencocokkan nama prodi secara ketat, jadi pastikan namanya sama persis dengan di PDDikti.`);
  else if (pick.k.level === 'garbled') add('unk', 'Program studi', `Teks prodi tidak jelas terbaca: "${pick.c}".`);
  else add('fail', 'Program studi', `"${pick.c}" tidak ada dalam daftar prodi formasi (${allowed.join(', ')}).`);
}

// ---------- membaca berkas ----------
const loadExternal = (url) =>
  new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = url;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Gagal memuat OCR dari internet. Periksa koneksi.'));
    document.head.append(s);
  });

let ocrWorker = null;
let ocrReport = () => {};
async function getOcr() {
  if (ocrWorker) return ocrWorker;
  if (!window.Tesseract) await loadExternal(OCR_SRC);
  const logger = (m) => m.status && ocrReport(m);
  try {
    ocrWorker = await window.Tesseract.createWorker('ind+eng', 1, { logger });
  } catch (e) {
    ocrWorker = await window.Tesseract.createWorker('eng', 1, { logger });
  }
  return ocrWorker;
}
async function ocr(source, label, report) {
  const w = await getOcr();
  ocrReport = (m) => report(`OCR ${label}: ${m.status}${m.progress ? ' ' + Math.round(m.progress * 100) + '%' : ''}`);
  const r = await w.recognize(source);
  return { text: r.data.text || '', conf: typeof r.data.confidence === 'number' ? r.data.confidence : null, words: r.data.words || [] };
}
// Rumus IPK berbentuk pecahan sering terbaca rusak pada OCR satu halaman. Bila kata IPK ada tetapi nilainya tidak,
// area di sekitarnya dibaca ulang sebagai satu blok.
async function ocrIpkArea(canvas, words, label, report) {
  const ok = (x) => x && x.bbox;
  const w = words.find((x) => ok(x) && /^I?PK\W?$/i.test(String(x.text).trim()))
    || words.find((x, i) => ok(x) && /^Jumlah$/i.test(String(x.text).trim()) && words[i + 1] && /Kredit/i.test(words[i + 1].text));
  if (!w) return '';
  const left = Math.max(0, Math.floor(w.bbox.x0) - 140);
  const top = Math.max(0, Math.floor(w.bbox.y0) - 60);
  const rectangle = { left, top, width: Math.min(canvas.width - left, 1100), height: Math.min(canvas.height - top, 240) };
  const wk = await getOcr();
  ocrReport = (m) => report(`OCR ${label}: baris IPK ${m.status}`);
  try {
    await wk.setParameters({ tessedit_pageseg_mode: '6' });
    const r = await wk.recognize(canvas, { rectangle });
    return r.data.text || '';
  } finally {
    await wk.setParameters({ tessedit_pageseg_mode: '3' });
  }
}
async function ocrPage(source, canvas, label, report) {
  const r = await ocr(source, label, report);
  if (/\bI?PK\b|Jumlah\s*\(?\s*Kredit/i.test(r.text) && findIpk(r.text) == null) r.text += '\n' + (await ocrIpkArea(canvas, r.words, label, report));
  return r;
}
function colorFrac(canvas) {
  const w = Math.min(420, canvas.width);
  const h = Math.max(1, Math.round((canvas.height * w) / canvas.width));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  let n = 0;
  for (let i = 0; i < px.length; i += 4) {
    const mx = Math.max(px[i], px[i + 1], px[i + 2]);
    const mn = Math.min(px[i], px[i + 1], px[i + 2]);
    if (mx - mn > 40 && mx > 60) n++;
  }
  return n / (w * h);
}
async function renderPage(doc, n, width) {
  const page = await doc.getPage(n);
  const base = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: width / base.width });
  const c = document.createElement('canvas');
  c.width = Math.ceil(vp.width);
  c.height = Math.ceil(vp.height);
  await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
  return c;
}
let readChain = Promise.resolve();
// Membaca satu berkas ke { text, source, conf, color, nPages, error }. Berkas dibaca bergantian agar memori terjaga.
function readFile(file, report) {
  const job = readChain.then(() => readOne(file, report));
  readChain = job.catch(() => {});
  return job;
}
async function readOne(file, report) {
  const res = { name: file.name, size: file.size, text: '', source: 'teks', conf: null, color: null, nPages: 0, error: null };
  const isPdf = /pdf/i.test(file.type) || /\.pdf$/i.test(file.name);
  const isImg = /^image\/(png|jpe?g|webp)/i.test(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name);
  if (!isPdf && !isImg) {
    res.error = 'Format tidak didukung. Pakai PDF, JPG, atau PNG.';
    return res;
  }
  try {
    if (isPdf) {
      report('Membaca PDF…');
      const pdfjs = await loadPdfjs();
      const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
      res.nPages = doc.numPages;
      try {
        let text = '';
        for (let i = 1; i <= Math.min(MAX_TEXT_PAGES, doc.numPages); i++) {
          const tc = await (await doc.getPage(i)).getTextContent();
          for (const it of tc.items) text += it.str + (it.hasEOL ? '\n' : ' ');
          text += '\n';
        }
        res.color = colorFrac(await renderPage(doc, 1, 600));
        if (text.replace(/\s+/g, '').length < 80) {
          res.source = 'ocr';
          const confs = [];
          const n = Math.min(MAX_OCR_PAGES, doc.numPages);
          text = '';
          for (let i = 1; i <= n; i++) {
            const canvas = await renderPage(doc, i, 1800);
            const r = await ocrPage(canvas, canvas, `halaman ${i}/${n}`, report);
            text += r.text + '\n';
            if (r.conf != null) confs.push(r.conf);
          }
          if (confs.length) res.conf = confs.reduce((a, b) => a + b, 0) / confs.length;
        }
        res.text = text;
      } finally {
        doc.destroy();
      }
    } else {
      report('Membaca gambar…');
      const bmp = await createImageBitmap(file);
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      c.getContext('2d').drawImage(bmp, 0, 0);
      res.nPages = 1;
      res.color = colorFrac(c);
      res.source = 'ocr';
      const r = await ocrPage(file, c, 'gambar', report);
      res.text = r.text;
      res.conf = r.conf;
    }
  } catch (e) {
    res.error = /OCR|internet/i.test(e.message || '') ? e.message : 'Berkas tidak bisa dibuka atau rusak.';
  }
  return res;
}

// ---------- pemeriksa per jenis berkas ----------
function mk() {
  const items = [];
  return { items, add: (status, label, detail) => items.push({ status, label, detail }) };
}
function baseChecks(res, add) {
  if (res.error) {
    add('fail', 'Berkas', res.error);
    return false;
  }
  if (res.text.replace(/\s+/g, '').length < 40) {
    add('unk', 'Keterbacaan', res.source === 'ocr' ? 'Hampir tidak ada teks yang bisa dibaca dari berkas ini, bahkan dengan OCR. Pakai scan yang lebih jelas atau PDF berteks.' : 'Tidak ada teks yang terbaca.');
    return false;
  }
  add('ok', 'Keterbacaan', `${res.nPages} halaman, teks dibaca ${res.source === 'ocr' ? 'dengan OCR' : 'langsung dari berkas'}.`);
  if (res.conf != null && res.conf < 70) add('warn', 'Kejelasan scan', `Tingkat keyakinan OCR hanya ${Math.round(res.conf)}%, jadi hasil pembacaan bisa meleset. Pakai scan yang lebih tajam atau PDF berteks.`);
  if (res.color != null) {
    if (res.color >= COLOR_MIN) add('ok', 'Warna', 'Berwarna.');
    else add('warn', 'Warna', 'Terlihat hitam-putih atau abu-abu. Pengumuman mewajibkan scan berwarna.');
  }
  return true;
}
const S1_RE = /\b(?:sarjana|strata\s*[- ]?(?:1|satu)|S-?1)\b/i;
const OTHER_RE = /\b(?:magister|master|doktor|doctor|S-?2|S-?3|D-?(?:1|2|3|4|III|IV))\b/i;
const OTHER_LABEL_RE = /\b(?:magister|master|doktor|doctor|diploma|S-?2|S-?3|D-?(?:1|2|3|4|III|IV))\b/i;
function jenjangResult(t, add) {
  const lab = /Jenjang(?:\s+Pendidikan)?\s*[:：]\s*([A-Za-z0-9() -]{2,40}?)(?=\s+(?:Tanggal|Nomor|Program|Fakultas|Gelar|Tahun)\b|\n|$)/i.exec(t);
  const s1 = lab ? S1_RE.test(lab[1]) : S1_RE.test(t);
  const other = lab ? OTHER_LABEL_RE.test(lab[1]) : OTHER_RE.test(t);
  const src = lab ? ` (kolom Jenjang: "${lab[1].trim()}")` : '';
  if (s1 && !other) add('ok', 'Jenjang', `S-1 / Sarjana.${src}`);
  else if (other && !s1) add('fail', 'Jenjang', `Jenjang yang terbaca bukan S-1.${src} Formasi ini hanya menerima S-1.`);
  else if (s1 && other) add('unk', 'Jenjang', 'Terbaca lebih dari satu jenjang, jadi tidak bisa dipastikan S-1. Periksa ijazahmu.');
  else add('unk', 'Jenjang', 'Jenjang pendidikan tidak terbaca.');
}
const SEMENTARA = /surat\s+keterangan\s+(?:telah\s+)?(?:lulus|kelulusan)|ijazah\s+sementara|\bSKL\b/i;
function aIjazah(res, ctx) {
  const { items, add } = mk();
  const facts = {};
  if (!baseChecks(res, add)) return { items, facts };
  const t = clean(res.text);
  if (SEMENTARA.test(t)) add('fail', 'Jenis dokumen', 'Ini surat keterangan lulus atau ijazah sementara. Pengumuman (Bab IV no. 19) tidak menerimanya.');
  else if (!/ijazah|diploma|certificate|sttb/i.test(t)) add('fail', 'Jenis dokumen', 'Kata "ijazah" tidak ada di teks; berkas ini tampaknya bukan ijazah.');
  else add('ok', 'Jenis dokumen', 'Ijazah.');
  jenjangResult(t, add);
  prodiResult(t, ctx.allowed, add, facts);
  facts.nama = findName(t);
  add(facts.nama ? 'info' : 'warn', 'Nama', facts.nama || 'Tidak terbaca, jadi pencocokan nama antar berkas dilewati.');
  facts.lahir = findBirth(t);
  add('info', 'Tanggal lahir', facts.lahir ? fmtDate(facts.lahir) : 'Tidak terbaca di ijazah (dipakai dari berkas lain bila ada).');
  facts.lulus = findGradDate(t);
  if (facts.lulus && facts.lulus > ctx.today) add('fail', 'Tanggal kelulusan', `${fmtDate(facts.lulus)} ada di masa depan.`);
  else add(facts.lulus ? 'info' : 'warn', 'Tanggal kelulusan', facts.lulus ? fmtDate(facts.lulus) : 'Tidak terbaca. Tanggal ini dibutuhkan untuk mencocokkan akreditasi saat lulus.');
  facts.pt = findInstitution(t);
  if (facts.pt) add('info', 'Perguruan tinggi', facts.pt);
  return { items, facts };
}
function aTranskrip(res, ctx) {
  const { items, add } = mk();
  const facts = {};
  if (!baseChecks(res, add)) return { items, facts };
  const t = clean(res.text);
  if (!/transkrip|academic\s+transcript|daftar\s+nilai|hasil\s+studi/i.test(t)) add('fail', 'Jenis dokumen', 'Kata "transkrip" tidak ada di teks; berkas ini tampaknya bukan transkrip nilai.');
  else add('ok', 'Jenis dokumen', 'Transkrip nilai.');
  if (/dilegalisir|legalisir|legalisasi|sesuai\s+(?:dengan\s+)?aslinya|fotokopi\s+sesuai/i.test(t)) add('warn', 'Asli atau legalisir', 'Ada tanda legalisir. Pengumuman meminta transkrip asli, bukan hasil legalisir.');
  facts.ipk = findIpk(t);
  if (facts.ipk == null) add('unk', 'IPK', 'Nilai IPK tidak terbaca. IPK biasanya ada di halaman terakhir transkrip.');
  else if (facts.ipk > 4) add('warn', 'IPK', `Terbaca ${facts.ipk.toFixed(2)}, di atas skala 4,00. Mungkin salah baca.`);
  else if (facts.ipk >= ctx.ipkMin) add('ok', 'IPK', `${facts.ipk.toFixed(2)}, batas minimal ${ctx.ipkMin.toFixed(2)}.`);
  else add('fail', 'IPK', `${facts.ipk.toFixed(2)}, di bawah batas minimal ${ctx.ipkMin.toFixed(2)}.`);
  prodiResult(t, ctx.allowed, add, facts);
  facts.nama = findName(t);
  add(facts.nama ? 'info' : 'warn', 'Nama', facts.nama || 'Tidak terbaca, jadi pencocokan nama antar berkas dilewati.');
  facts.lahir = findBirth(t);
  if (facts.lahir) add('info', 'Tanggal lahir', fmtDate(facts.lahir));
  facts.pt = findInstitution(t);
  return { items, facts };
}
const RATING = [[/unggul|\bA\b/i, 'Unggul (A)'], [/baik\s+sekali|\bB\b/i, 'Baik Sekali (B)'], [/baik|\bC\b/i, 'Baik (C)']];
function aAkreditasi(res, ctx, f) {
  const { items, add } = mk();
  const facts = {};
  if (!baseChecks(res, add)) return { items, facts };
  const t = clean(res.text);
  if (!/akreditasi/i.test(t)) add('fail', 'Jenis dokumen', 'Kata "akreditasi" tidak ada di teks; berkas ini tampaknya bukan bukti akreditasi.');
  else add('ok', 'Jenis dokumen', 'Bukti akreditasi.');
  if (/pddikti|pangkalan\s+data|ban-?\s?pt|banpt|\bLAM\b|lembaga\s+akreditasi|badan\s+akreditasi/i.test(t)) add('ok', 'Sumber', 'Tercantum PDDikti, BAN-PT, atau LAM.');
  else add('warn', 'Sumber', 'Tidak tampak berasal dari PDDikti, BAN-PT, atau LAM.');
  const m = /(?:akreditasi|peringkat)[^A-Za-z0-9\n]{0,15}(unggul|baik\s+sekali|baik|[ABC])\b/i.exec(t) || /\b(unggul|baik\s+sekali)\b/i.exec(t);
  if (m) {
    const r = RATING.find((x) => x[0].test(m[1]));
    facts.rating = r ? r[1] : m[1];
    add('info', 'Peringkat', facts.rating);
  } else add('unk', 'Peringkat', 'Peringkat akreditasi tidak terbaca.');
  const prodi = f.ijazah.prodi || f.transkrip.prodi;
  if (prodi) {
    if (hasPhrase(t, prodi)) add('ok', 'Program studi', `"${prodi}" tercantum.`);
    else add('unk', 'Program studi', `"${prodi}" (dari ijazah atau transkrip) tidak ditemukan di bukti akreditasi. Pastikan bukti ini untuk prodi yang sama.`);
  } else add('unk', 'Program studi', 'Belum bisa dicocokkan karena prodi di ijazah dan transkrip belum terbaca.');
  const pt = f.ijazah.pt || f.transkrip.pt;
  if (pt) add(overlap(pt, t) >= 0.75 ? 'ok' : 'warn', 'Perguruan tinggi', overlap(pt, t) >= 0.75 ? `"${pt}" tercantum.` : `"${pt}" tidak ditemukan di bukti akreditasi.`);
  const grad = f.ijazah.lulus;
  const ds = findDates(t);
  let covered = null;
  if (grad) {
    for (let i = 0; i + 1 < ds.length; i++) {
      const gap = t.slice(ds[i].end, ds[i + 1].idx);
      if (gap.length < 20 && /s\.?\s?d\.?|sampai|hingga|[-–]|to|until/i.test(gap) && ds[i].iso <= grad && grad <= ds[i + 1].iso) covered = `${fmtDate(ds[i].iso)} sampai ${fmtDate(ds[i + 1].iso)}`;
    }
  }
  if (!grad) add('warn', 'Berlaku saat lulus', 'Tanggal kelulusan di ijazah belum terbaca, jadi masa berlaku akreditasi belum bisa dicocokkan.');
  else if (covered) add('ok', 'Berlaku saat lulus', `Kelulusan ${fmtDate(grad)} berada dalam masa berlaku ${covered}.`);
  else add('warn', 'Berlaku saat lulus', `Masa berlaku akreditasi tidak terbaca otomatis. Cocokkan sendiri dengan tanggal kelulusan ${fmtDate(grad)}.`);
  return { items, facts };
}
const GOVT = /\bRSUD\b|\bRSUP\b|\bRSD\b|rumah\s+sakit\s+(?:umum\s+)?(?:daerah|pusat|pemerintah|bhayangkara|tni|angkatan)|puskesmas|dinas\s+kesehatan|kementerian\s+kesehatan|pemerintah\s+(?:kota|kabupaten|provinsi)|\bRS\s+(?:bhayangkara|tk|dr)/i;
function aSehat(res, ctx) {
  const { items, add } = mk();
  const facts = {};
  if (!baseChecks(res, add)) return { items, facts };
  const t = clean(res.text);
  if (/sehat|health/i.test(t) && /surat|keterangan|certificate/i.test(t)) add('ok', 'Jenis dokumen', 'Surat keterangan sehat.');
  else add('fail', 'Jenis dokumen', 'Kata "sehat" tidak ada di teks; berkas ini tampaknya bukan surat keterangan sehat.');
  const dates = findDates(t).filter((d) => !/lahir|birth|ttl/i.test(t.slice(Math.max(0, d.idx - 70), d.idx)));
  const issued = dates.length ? dates.map((d) => d.iso).sort().pop() : null;
  facts.terbit = issued;
  if (!issued) add('unk', 'Tanggal terbit', 'Tanggal surat tidak terbaca. Surat harus dikeluarkan mulai ' + fmtDate(ctx.daftarBuka) + '.');
  else if (issued < ctx.daftarBuka) add('fail', 'Tanggal terbit', `${fmtDate(issued)}, sebelum pendaftaran dibuka (${fmtDate(ctx.daftarBuka)}). Pengumuman mewajibkan surat dikeluarkan mulai tanggal pendaftaran.`);
  else if (issued > ctx.today) add('fail', 'Tanggal terbit', `${fmtDate(issued)} ada di masa depan.`);
  else add('ok', 'Tanggal terbit', `${fmtDate(issued)}, setelah pendaftaran dibuka (${fmtDate(ctx.daftarBuka)}).`);
  if (GOVT.test(t)) add('ok', 'Dokter pemerintah', 'Tercantum fasilitas kesehatan pemerintah (RSUD, RSUP, puskesmas, atau sejenisnya).');
  else add('warn', 'Dokter pemerintah', 'Tidak ada tanda fasilitas kesehatan pemerintah di teks. Surat harus dari dokter pemerintah, bukan klinik atau praktik swasta.');
  const tb = /tinggi\s+badan|\bTB\b/i.test(t);
  const bb = /berat\s+badan|\bBB\b/i.test(t);
  const imt = /\bIMT\b|indeks\s+massa\s+tubuh|\bBMI\b/i.test(t);
  if (tb && bb && imt) add('ok', 'TB, BB, IMT', 'Tinggi badan, berat badan, dan IMT tercantum.');
  else add('warn', 'TB, BB, IMT', `Belum tercantum: ${[!tb && 'tinggi badan', !bb && 'berat badan', !imt && 'IMT'].filter(Boolean).join(', ')}. Teks persyaratan SSCASN untuk formasi ini memintanya, sedangkan pengumuman MA hanya mewajibkannya untuk jabatan Pengadministrasi Perkantoran. Sebaiknya tercantum.`);
  facts.nama = findName(t);
  add(facts.nama ? 'info' : 'warn', 'Nama', facts.nama || 'Tidak terbaca, jadi pencocokan nama antar berkas dilewati.');
  return { items, facts };
}
function aLamaran(res) {
  const { items, add } = mk();
  const facts = {};
  if (!baseChecks(res, add)) return { items, facts };
  const t = clean(res.text);
  const lam = /lamaran/i.test(t);
  const per = /pernyataan/i.test(t);
  if (lam && per) add('ok', 'Jenis dokumen', 'Surat lamaran dan pernyataan.');
  else if (lam || per) add('warn', 'Jenis dokumen', `Hanya ${lam ? '"lamaran"' : '"pernyataan"'} yang terbaca. Pengumuman mensyaratkan surat lamaran dan pernyataan.`);
  else add('fail', 'Jenis dokumen', 'Kata "lamaran" dan "pernyataan" tidak ada di teks; berkas ini tampaknya bukan surat lamaran dan pernyataan.');
  const ins = hasPhrase(t, 'MAHKAMAH AGUNG');
  const jab = hasPhrase(t, 'PENATA KELOLA SISTEM DAN TEKNOLOGI INFORMASI');
  if (ins && jab) add('ok', 'Instansi dan jabatan', 'Mahkamah Agung, Penata Kelola Sistem dan Teknologi Informasi.');
  else add('warn', 'Instansi dan jabatan', `${!ins ? 'Nama instansi Mahkamah Agung' : ''}${!ins && !jab ? ' dan ' : ''}${!jab ? 'nama jabatan' : ''} tidak ditemukan di teks. Pastikan surat dibuat untuk formasi ini.`);
  facts.nama = findName(t);
  add(facts.nama ? 'info' : 'warn', 'Nama', facts.nama || 'Tidak terbaca, jadi pencocokan nama antar berkas dilewati.');
  if (/meterai|materai/i.test(t)) add('info', 'Meterai', 'Kata "meterai" terbaca. Keberadaan meterai Rp10.000 yang valid tetap perlu kamu pastikan sendiri.');
  else add('warn', 'Meterai', 'Tidak ada teks meterai yang terbaca. Pastikan meterai Rp10.000 (tempel atau e-meterai) terlihat jelas di scan.');
  add('info', 'Tanda tangan', 'Tanda tangan tidak bisa diperiksa dari isi berkas. Pastikan sudah ditandatangani.');
  return { items, facts };
}
const IELTS_RE = /\bIELTS\b|international\s+english\s+language\s+testing/i;
function aBahasa(res, ctx, f) {
  const { items, add } = mk();
  const facts = {};
  if (!baseChecks(res, add)) return { items, facts };
  const t = clean(res.text);
  const min = ctx.bahasa;
  let type = null;
  if (IELTS_RE.test(t)) type = 'ielts';
  else if (/\biBT\b|internet[- ]?based/i.test(t)) type = 'ibt';
  else if (/\bITP\b|\bPBT\b|paper[- ]?based|institutional\s+testing/i.test(t)) type = 'itp';
  if (type || /toefl|english\s+proficiency|test\s+of\s+english|tes\s+bahasa\s+inggris/i.test(t)) add('ok', 'Jenis dokumen', 'Sertifikat tes bahasa Inggris.');
  else {
    add('fail', 'Jenis dokumen', 'Tidak ada kata TOEFL, IELTS, atau tes bahasa Inggris di teks; berkas ini tampaknya bukan sertifikat bahasa Inggris.');
    return { items, facts };
  }
  const num = (re) => {
    const m = re.exec(t);
    return m ? parseFloat(m[1].replace(',', '.')) : null;
  };
  let score = null;
  if (type === 'ielts') score = num(/overall\s+band(?:\s+score)?\D{0,15}([0-9](?:[.,][05])?)/i) ?? num(/band\s+score\D{0,15}([0-9](?:[.,][05])?)/i);
  else if (type === 'ibt') score = num(/(?:total|overall)(?:\s+score)?\D{0,15}(\d{1,3})\b/i);
  else if (type === 'itp') score = num(/(?:total|overall|final|converted)(?:\s+score)?\D{0,15}(\d{3})\b/i);
  const valid = { ielts: [0, 9], ibt: [0, 120], itp: [310, 677] };
  if (score != null && type && (score < valid[type][0] || score > valid[type][1])) score = null;
  const NAME = { ielts: 'IELTS', ibt: 'TOEFL iBT', itp: 'TOEFL ITP/PBT' };
  if (!type) add('unk', 'Jenis tes', 'Jenis tes (ITP/PBT, iBT, atau IELTS) tidak terbaca, jadi skor belum bisa dinilai.');
  else if (score == null) add('unk', 'Skor', `Skor ${NAME[type]} tidak terbaca.`);
  else if (score >= min[type]) add('ok', 'Skor', `${NAME[type]} ${score}, batas minimal ${min[type]}.`);
  else add('fail', 'Skor', `${NAME[type]} ${score}, di bawah batas minimal ${min[type]}.`);
  const dates = findDates(t).filter((d) => !/lahir|birth|ttl/i.test(t.slice(Math.max(0, d.idx - 70), d.idx)));
  const issued = dateAfter(t, /(?:test\s+date|date\s+of\s+(?:test|issue|examination)|tanggal\s+(?:tes|ujian|terbit)|issued(?:\s+on)?)[^0-9]{0,12}/, 40) || (dates.length ? dates.map((d) => d.iso).sort().pop() : null);
  const oldest = localISO(addYears(ctx.acuan, -min.tahun));
  if (!issued) add('unk', 'Tanggal terbit', `Tanggal tes tidak terbaca. Sertifikat harus diterbitkan paling lama ${min.tahun} tahun sebelum tanggal pendaftaran (sejak ${fmtDate(oldest)}).`);
  else if (issued < oldest) add('fail', 'Tanggal terbit', `${fmtDate(issued)}, lebih dari ${min.tahun} tahun sebelum pendaftaran (paling lama sejak ${fmtDate(oldest)}).`);
  else if (issued > ctx.today) add('fail', 'Tanggal terbit', `${fmtDate(issued)} ada di masa depan.`);
  else add('ok', 'Tanggal terbit', `${fmtDate(issued)}, masih dalam ${min.tahun} tahun sebelum pendaftaran. Dipakai untuk pendaftaran sampai ${fmtDate(localISO(addYears(issued, min.tahun)))}.`);
  facts.nama = findName(t);
  const ref = f.ijazah.nama || f.transkrip.nama;
  if (facts.nama && ref && overlap(ref, facts.nama) < 0.75) add('warn', 'Nama', `"${facts.nama}" berbeda dengan nama di ijazah atau transkrip ("${ref}").`);
  else if (facts.nama) add('info', 'Nama', facts.nama);
  return { items, facts };
}
const ANALYZERS = { ijazah: aIjazah, transkrip: aTranskrip, akreditasi: aAkreditasi, sehat: aSehat, lamaran: aLamaran, bahasa: aBahasa };

// ---------- pencocokan antar berkas ----------
function crossChecks(r, ctx, birthManual) {
  const { items, add } = mk();
  const f = (k) => (r[k] && r[k].facts) || {};
  const names = ['ijazah', 'transkrip', 'sehat', 'lamaran'].filter((k) => f(k).nama).map((k) => [SLOTS.find((s) => s.key === k).title, f(k).nama]);
  if (names.length >= 2) {
    const ref = names[0][1];
    const bad = names.filter(([, n]) => overlap(ref, n) < 0.75);
    if (bad.length) add('fail', 'Nama antar berkas', `Berbeda: ${names.map(([t, n]) => `${t} "${n}"`).join(', ')}. Nama di semua berkas harus sama dengan identitasmu.`);
    else add('ok', 'Nama antar berkas', `Sama di ${names.length} berkas: ${names.map(([t]) => t).join(', ')}.`);
  } else add('info', 'Nama antar berkas', 'Belum bisa dicocokkan, karena nama baru terbaca di kurang dari dua berkas.');
  if (f('ijazah').prodi && f('transkrip').prodi) {
    if (f('ijazah').prodi === f('transkrip').prodi) add('ok', 'Prodi antar berkas', `Sama di ijazah dan transkrip: ${f('ijazah').prodi}.`);
    else add('fail', 'Prodi antar berkas', `Ijazah "${f('ijazah').prodi}", transkrip "${f('transkrip').prodi}".`);
  }
  if (f('ijazah').pt && f('transkrip').pt) {
    if (overlap(f('ijazah').pt, f('transkrip').pt) >= 0.75) add('ok', 'Perguruan tinggi', 'Sama di ijazah dan transkrip.');
    else add('warn', 'Perguruan tinggi', `Ijazah "${f('ijazah').pt}", transkrip "${f('transkrip').pt}".`);
  }
  const bothBirth = f('ijazah').lahir && f('transkrip').lahir;
  let birth = null;
  let manual = false;
  if (bothBirth && f('ijazah').lahir !== f('transkrip').lahir) {
    add('fail', 'Tanggal lahir', `Ijazah ${fmtDate(f('ijazah').lahir)}, transkrip ${fmtDate(f('transkrip').lahir)}.`);
  } else {
    birth = f('ijazah').lahir || f('transkrip').lahir || null;
    if (!birth && birthManual) {
      birth = birthManual;
      manual = true;
    }
  }
  if (birth) {
    const [min, max] = ctx.usia;
    const lim = `batas ${min} sampai ${max} tahun 0 bulan 0 hari`;
    const ok = ageOk(birth, ctx.acuan, min, max);
    if (!ok) add('fail', 'Usia', `${ageYMD(birth, ctx.acuan)}, di luar ${lim}.`);
    else if (manual) add('warn', 'Usia', `${ageYMD(birth, ctx.acuan)}, ${lim}. Tanggal lahir diisi manual, bukan dari berkas.`);
    else add('ok', 'Usia', `${ageYMD(birth, ctx.acuan)}, ${lim}.`);
    if (ok && !ageOk(birth, ctx.daftarTutup, min, max)) add('info', 'Batas usia', `Batas usiamu jatuh pada ${fmtDate(localISO(addYears(birth, max)))}. Daftar paling lambat pada tanggal itu.`);
  } else if (!bothBirth) {
    add('unk', 'Usia', 'Tanggal lahir belum terbaca dari ijazah atau transkrip. Unggah berkasnya, atau isi tanggal lahir secara manual di bawah.');
  }
  return items;
}

// ---------- saran perbaikan, mengikuti Pengumuman MA No. 34/SEK/PENG.KP1.1.2/XI/2026 ----------
const R = (fix, text) => ({ fix, text });
const ADVICE = {
  Berkas: () => R(true, 'Unggah ulang file yang bisa dibuka (PDF, JPG, PNG, atau WebP). Bab V.B mewajibkan semua dokumen dapat dibuka dan terbaca jelas; yang tidak, dinyatakan gugur.'),
  Keterbacaan: () => R(true, 'Scan ulang dengan resolusi lebih baik, atau pakai PDF berteks. Bab V.B: file tidak rusak dan terbaca dengan jelas.'),
  'Kejelasan scan': () => R(true, 'Scan ulang lebih tajam, atau pakai PDF berteks, supaya isinya terbaca jelas (Bab V.B).'),
  Warna: () => R(true, 'Scan ulang berwarna. Bab V.B mewajibkan "scan dokumen asli dan berwarna".'),
  'Jenis dokumen': (i) => ({
    ijazah: /sementara|keterangan lulus/i.test(i.detail)
      ? R(false, 'Pakai ijazah asli. Ijazah sementara atau surat keterangan lulus tidak diterima (Bab IV no. 19). Bila ijazah aslinya belum terbit, kamu belum bisa mendaftar.')
      : R(true, 'Unggah scan ijazah asli di kolom ini (Bab V.B.1.a.1).'),
    transkrip: R(true, 'Unggah scan transkrip nilai asli di kolom ini (Bab V.B.2).'),
    akreditasi: R(true, 'Unggah surat akreditasi, atau tangkapan layar PDDikti atau BAN-PT, untuk perguruan tinggi dan/atau prodi pada saat kelulusan (Bab V.B.1.a.2).'),
    sehat: R(true, 'Unggah surat keterangan sehat dari dokter pemerintah (Bab V.B.4).'),
    lamaran: R(true, 'Unduh format surat lamaran dan pernyataan di sscasn.bkn.go.id, isi, tanda tangani, lalu beri meterai Rp10.000 (Bab V.B.3).'),
    bahasa: R(true, 'Unggah sertifikat TOEFL ITP/PBT, TOEFL iBT, atau IELTS (Bab V.B.5).'),
  }[i.key]),
  Jenjang: (i) => (i.status === 'fail'
    ? R(false, 'Formasi ini di BKN hanya dibuka untuk lulusan S-1. Jenjang lain tidak memenuhi; pilih formasi yang sesuai jenjangmu.')
    : R(true, 'Periksa kolom Jenjang di ijazahmu, atau unggah scan yang lebih jelas.')),
  'Program studi': (i) => {
    if (i.status === 'fail') return R(false, 'Prodimu tidak ada dalam daftar formasi ini, jadi kualifikasi pendidikan tidak sesuai (Bab IV no. 7). Dokumen baru tidak mengubahnya; pilih formasi lain yang menerima prodimu.');
    if (i.key === 'akreditasi') return R(true, 'Pastikan bukti akreditasi ini untuk program studi yang sama dengan ijazah. Bila belum, unggah bukti akreditasi prodi yang benar.');
    return R(true, 'Pastikan nama prodi sama persis dengan di PDDikti, atau unggah scan yang lebih jelas. SSCASN mencocokkan nama prodi secara ketat.');
  },
  Nama: () => R(true, 'Pastikan nama di berkas ini sama persis dengan e-KTP dan berkas lain. Data atau dokumen yang tidak sesuai langsung gugur.'),
  'Nama antar berkas': () => R(true, 'Nama di ijazah, transkrip, surat sehat, dan surat lamaran harus sama. Cari berkas yang namanya berbeda, lalu ganti dengan yang benar.'),
  'Prodi antar berkas': () => R(true, 'Ijazah dan transkrip harus untuk program studi yang sama. Periksa berkas mana yang keliru, lalu ganti.'),
  'Perguruan tinggi': (i) => R(true, i.key === 'akreditasi' ? 'Pastikan bukti akreditasi untuk perguruan tinggi yang sama dengan ijazah.' : 'Ijazah dan transkrip harus dari perguruan tinggi yang sama. Periksa berkas yang keliru.'),
  'Tanggal lahir': (i) => (i.status === 'fail' ? R(true, 'Tanggal lahir di ijazah dan transkrip harus sama dan sesuai e-KTP. Periksa berkas yang keliru, lalu ganti.') : R(true, 'Pastikan tanggal lahir sesuai e-KTP.')),
  'Tanggal kelulusan': (i) => R(true, i.status === 'fail' ? 'Periksa tanggal kelulusan di ijazah, atau unggah ijazah yang benar.' : 'Pakai scan ijazah yang lebih jelas. Tanggal kelulusan dipakai untuk mencocokkan akreditasi saat lulus (Bab V.B.1.a.2).'),
  'Asli atau legalisir': () => R(true, 'Unggah scan transkrip asli, bukan hasil legalisir (Bab V.B: "scan dokumen asli").'),
  IPK: (i) => {
    if (i.status === 'fail') return R(false, 'IPK paling rendah 2,75 dari 4,00 (Bab IV no. 12). Dokumen baru tidak mengubah IPK, jadi formasi ini tidak bisa kamu ikuti.');
    if (i.status === 'unk') return R(true, 'Unggah transkrip lengkap yang memuat halaman IPK, dengan scan yang jelas.');
    return R(true, 'Periksa lagi nilai IPK di transkrip.');
  },
  Sumber: () => R(true, 'Pakai surat akreditasi resmi, atau tangkapan layar PDDikti atau BAN-PT (Bab V.B.1.a.2).'),
  Peringkat: () => R(true, 'Pastikan peringkat akreditasi tercantum jelas di bukti akreditasi.'),
  'Berlaku saat lulus': () => R(true, 'Bukti akreditasi harus menunjukkan akreditasi pada saat kelulusan, sesuai tanggal di ijazah (Bab V.B.1.a.2). Cocokkan sendiri masa berlakunya, atau unggah bukti yang memuat masa berlaku.'),
  'Tanggal terbit': (i) => {
    if (i.key === 'sehat') return R(true, 'Minta surat keterangan sehat baru dari dokter pemerintah yang terbit pada atau setelah 27 November 2026 (Bab V.B.4). Surat yang lebih lama tidak diterima.');
    return R(true, i.status === 'fail' ? 'Sertifikat harus terbit paling lama 2 tahun sebelum tanggal pendaftaran (Bab IV no. 16). Ikuti tes baru sebelum tahap SKB.' : 'Pakai sertifikat yang memuat tanggal tes dengan jelas.');
  },
  'Dokter pemerintah': () => R(true, 'Minta surat dari dokter pemerintah (RSUD, RSUP, atau puskesmas), bukan klinik atau praktik swasta (Bab V.B.4).'),
  'TB, BB, IMT': () => R(true, 'Minta dokter mencantumkan tinggi badan, berat badan, dan IMT. Pengumuman mewajibkannya hanya untuk Pengadministrasi Perkantoran, tetapi teks persyaratan BKN untuk formasi ini memintanya, jadi lebih aman dicantumkan.'),
  'Instansi dan jabatan': () => R(true, 'Surat lamaran harus untuk Mahkamah Agung, jabatan Penata Kelola Sistem dan Teknologi Informasi. Buat ulang dari format di sscasn.bkn.go.id bila tidak sesuai.'),
  Meterai: () => R(true, 'Pastikan meterai tempel atau e-meterai Rp10.000 yang valid terlihat jelas di scan (Bab V.B.3).'),
  Usia: (i) => (i.status === 'fail'
    ? R(false, 'Usia harus 18 sampai 35 tahun 0 bulan 0 hari pada saat melamar (Bab IV no. 2.c). Dokumen baru tidak mengubah usia.')
    : i.status === 'unk' ? R(true, 'Unggah ijazah atau transkrip yang memuat tanggal lahir, atau isi tanggal lahir manual di kolom yang muncul.')
      : R(true, 'Pastikan tanggal lahir yang kamu isi sesuai e-KTP.')),
  Skor: (i) => R(true, i.status === 'fail' ? 'Skor di bawah batas: TOEFL ITP/PBT 450, TOEFL iBT 45, atau IELTS 5.0 (Bab IV no. 16). Ikuti tes ulang. Sertifikat baru diunggah setelah lulus SKD.' : 'Pakai sertifikat yang skor totalnya terbaca jelas.'),
  'Jenis tes': () => R(true, 'Pakai sertifikat yang jelas menyebut jenis tes (TOEFL ITP/PBT, TOEFL iBT, atau IELTS).'),
};
const advise = (i) => (ADVICE[i.label] ? ADVICE[i.label](i) : null) || R(true, 'Periksa kembali berkas ini terhadap syarat di pengumuman.');
const STATUS_RANK = { fail: 0, unk: 1, warn: 2 };

// ---------- UI ----------
export function checkTool(root, ui) {
  const { h, fmtBytes } = ui;
  const ICON = { ok: '✓', fail: '✕', unk: '?', warn: '!', info: 'i' };
  let cfg = null;
  const state = Object.fromEntries(SLOTS.map((s) => [s.key, { file: null, res: null, busy: false, msg: '' }]));
  const slotEls = {};
  const ADMIN = SLOTS.filter((s) => !s.later);
  const LATER = SLOTS.filter((s) => s.later);

  const head = h('section', { class: 'chk-target', hidden: true });
  const slotsBox = h('div', { class: 'chk-slots' });
  const birthInput = h('input', { type: 'date', 'aria-label': 'Tanggal lahir manual' });
  const birthBox = h('label', { class: 'field chk-birth', hidden: true }, 'Tanggal lahir (hanya dipakai bila tidak terbaca dari ijazah atau transkrip)', birthInput);
  const laterBox = h('div', { class: 'chk-slots' });
  const verdictBox = h('section', { class: 'chk-target' });
  const summaryBox = h('section', { class: 'chk-target chk-summary' });
  root.append(head, h('h2', { class: 'chk-h' }, 'Berkas seleksi administrasi'), slotsBox, birthBox, h('h2', { class: 'chk-h' }, 'Syarat yang dibuktikan setelah SKD'), laterBox, verdictBox, summaryBox);

  function slotEl(def, n) {
    const input = h('input', { type: 'file', accept: '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/*', 'aria-label': `Pilih berkas ${def.title}` });
    input.addEventListener('change', () => input.files[0] && take(def.key, input.files[0]));
    const pick = h('label', { class: 'btn secondary small' }, 'Pilih berkas', input);
    const del = h('button', { class: 'btn secondary small', type: 'button', hidden: true, onclick: () => clear(def.key) }, 'Hapus');
    const badge = h('span', { class: 'chk-badge' });
    const file = h('span', { class: 'meta' }, 'Belum ada berkas');
    const body = h('div', { class: 'chk-slot-body' });
    const el = h('article', { class: 'chk-slot' },
      h('header', {}, h('h3', {}, h('span', { class: 'chk-n' }, String(n)), def.title), badge),
      h('p', { class: 'hint' }, def.rule, ' ', h('span', { class: 'src' }, `(${def.src})`)),
      h('div', { class: 'chk-pick' }, pick, del, file),
      body);
    ['dragover', 'dragenter'].forEach((ev) => el.addEventListener(ev, (e) => { e.preventDefault(); el.classList.add('drag'); }));
    ['dragleave', 'drop'].forEach((ev) => el.addEventListener(ev, () => el.classList.remove('drag')));
    el.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) take(def.key, f); });
    slotEls[def.key] = { el, input, del, badge, file, body };
    return el;
  }
  ADMIN.forEach((d, i) => slotsBox.append(slotEl(d, i + 1)));
  LATER.forEach((d, i) => laterBox.append(slotEl(d, ADMIN.length + i + 1)));

  async function take(key, file) {
    const s = state[key];
    s.file = file;
    s.res = null;
    s.busy = true;
    s.msg = 'Membaca…';
    paint();
    const res = await readFile(file, (m) => { s.msg = m; paintSlot(key, {}); });
    if (s.file !== file) return;
    s.res = res;
    s.busy = false;
    s.msg = '';
    paint();
  }
  function clear(key) {
    Object.assign(state[key], { file: null, res: null, busy: false, msg: '' });
    slotEls[key].input.value = '';
    paint();
  }

  function analyze() {
    const results = {};
    const facts = { ijazah: {}, transkrip: {} };
    for (const d of SLOTS) {
      const s = state[d.key];
      if (!s.res) continue;
      const out = ANALYZERS[d.key](s.res, cfg, facts);
      results[d.key] = out;
      if (d.key in facts) facts[d.key] = out.facts;
    }
    return results;
  }

  function status(items) {
    if (items.some((i) => i.status === 'fail')) return ['bad', 'Tidak memenuhi'];
    if (items.some((i) => i.status === 'unk')) return ['unk', 'Belum terverifikasi'];
    if (items.some((i) => i.status === 'warn')) return ['mid', 'Memenuhi, dengan catatan'];
    return ['good', 'Memenuhi'];
  }
  const list = (items) => h('ul', { class: 'chk-items' }, ...items.map((it) => h('li', { class: it.status }, h('span', { class: 'chk-ico' }, ICON[it.status]), h('span', {}, h('b', {}, it.label), ' ', it.detail))));

  function paintSlot(key, results) {
    const s = state[key];
    const e = slotEls[key];
    const r = results[key];
    e.del.hidden = !s.file;
    e.file.textContent = s.file ? `${s.file.name} · ${fmtBytes(s.file.size)}` : 'Belum ada berkas';
    let tone = 'empty';
    let label = 'Belum diunggah';
    if (s.busy) {
      tone = 'busy';
      label = 'Memeriksa…';
    } else if (r) [tone, label] = status(r.items);
    e.el.dataset.tone = tone;
    e.badge.textContent = label;
    const kids = [];
    if (s.busy) kids.push(h('p', { class: 'status', role: 'status' }, s.msg));
    if (r && !s.busy) {
      kids.push(list(r.items));
      const txt = s.res.text.replace(/\n{3,}/g, '\n\n').trim();
      if (txt) kids.push(h('details', { class: 'about' }, h('summary', {}, `Teks yang terbaca (${txt.length.toLocaleString('id-ID')} karakter)`), h('pre', { class: 'chk-text' }, txt.slice(0, 4000) + (txt.length > 4000 ? '\n…' : ''))));
    }
    e.body.replaceChildren(...kids);
  }

  function paint() {
    const results = analyze();
    for (const d of SLOTS) paintSlot(d.key, results);
    const done = ADMIN.filter((d) => state[d.key].res).length;
    const cross = done ? crossChecks(results, cfg, birthInput.value || null) : [];
    const noBirth = !(results.ijazah && results.ijazah.facts.lahir) && !(results.transkrip && results.transkrip.facts.lahir);
    birthBox.hidden = !(done === ADMIN.length && noBirth) && !birthInput.value;
    const v = verdict(results, cross, done);
    summary(v, results);
  }

  function verdict(results, cross, done) {
    const missing = ADMIN.filter((d) => !state[d.key].res).map((d) => d.title);
    const busy = ADMIN.some((d) => state[d.key].busy);
    const all = [...ADMIN.flatMap((d) => (results[d.key] ? results[d.key].items.map((i) => ({ ...i, from: d.title, key: d.key })) : [])), ...cross.map((i) => ({ ...i, from: 'Antar berkas', key: 'cross' }))];
    const fails = all.filter((i) => i.status === 'fail');
    const unk = all.filter((i) => i.status === 'unk');
    const warns = all.filter((i) => i.status === 'warn');
    let tone;
    let title;
    let status;
    let lead = '';
    const why = [];
    const line = (i) => `${i.from}, ${i.label}: ${i.detail}`;
    if (cfg.closed) {
      tone = 'bad';
      title = 'Pendaftaran sudah ditutup';
      lead = `Pendaftaran ditutup ${fmtDate(cfg.daftarTutup)}.`;
      status = 'TIDAK DAPAT MENDAFTAR';
    } else if (!done) {
      tone = 'none';
      title = 'Unggah berkasmu untuk mulai';
      lead = 'Tiap berkas diperiksa satu per satu begitu diunggah.';
      status = 'BELUM ADA HASIL';
    } else if (fails.length) {
      tone = 'bad';
      title = 'Tidak memenuhi syarat administrasi';
      lead = 'Ada yang pasti tidak memenuhi syarat:';
      why.push(...fails.map(line));
      status = 'TIDAK LULUS';
    } else if (busy) {
      tone = 'unk';
      title = 'Sedang memeriksa…';
      status = 'SEDANG DIPERIKSA';
    } else if (missing.length || unk.length) {
      tone = 'unk';
      status = 'BELUM DAPAT DISIMPULKAN';
      title = 'Belum terverifikasi';
      lead = 'Belum bisa disimpulkan memenuhi syarat:';
      if (missing.length) why.push(`Belum diunggah: ${missing.join(', ')}.`);
      why.push(...unk.map(line));
    } else if (warns.length) {
      tone = 'mid';
      title = 'Memenuhi syarat, dengan catatan';
      lead = 'Semua berkas memenuhi syarat yang bisa diperiksa. Perhatikan catatan ini:';
      why.push(...warns.map(line));
      status = 'LULUS, DENGAN CATATAN';
    } else {
      tone = 'good';
      title = 'Memenuhi semua syarat yang bisa diperiksa';
      status = 'LULUS';
    }
    verdictBox.replaceChildren(
      h('h2', {}, 'Simulasi seleksi administrasi'),
      h('article', { class: `chk-verdict ${tone}`, 'aria-live': 'polite' },
        h('div', { class: 'chk-vhead' },
          h('span', { class: 'chk-count', title: 'Berkas yang sudah diunggah' }, `${done}/${ADMIN.length}`),
          h('div', { class: 'chk-title' }, h('b', {}, title), h('span', { class: 'meta' }, `${fails.length} gagal · ${unk.length} belum terverifikasi · ${warns.length} catatan`))),
        lead ? h('p', { class: 'lead' }, lead) : null,
        why.length ? h('ul', { class: 'chk-why' }, ...why.map((t) => h('li', {}, t))) : null,
        cross.length ? h('details', { class: 'about', open: done > 1 }, h('summary', {}, 'Pencocokan antar berkas'), list(cross)) : null),
      laterVerdict(results),
      h('details', { class: 'about chk-limits' },
        h('summary', {}, 'Yang tidak bisa diperiksa dari isi berkas'),
        h('ul', {},
          h('li', {}, 'Keaslian dokumen, cap, dan tanda tangan, termasuk apakah meterai valid. Verifikator yang memeriksanya.'),
          h('li', {}, 'Kebenaran pernyataan dalam surat pernyataanmu. Pastikan sendiri semuanya benar:', h('ul', {}, ...cfg.pernyataan.map((t) => h('li', {}, t)))),
          h('li', {}, 'Kesesuaian data yang kamu isi di sscasn.bkn.go.id dengan dokumen yang diunggah. Pengumuman menyatakan data atau dokumen yang tidak sesuai, tidak terbaca, atau tidak jelas langsung gugur.'))),
      h('p', { class: 'hint' }, 'Semua pemeriksaan berjalan di browser ini dan berkasmu tidak dikirim ke mana pun. Hasil adalah pemeriksaan isi berkas terhadap syarat tertulis, bukan keputusan panitia. Cek ulang pengumuman resmi sebelum mendaftar.'));
    return { tone, status, done, missing, fails, unk, warns, busy };
  }

  function summary(v, results) {
    const { tone, status: label, done, missing, fails, unk, warns, busy } = v;
    const absent = ADMIN.filter((d) => missing.includes(d.title)).map((d) => ({
      status: 'unk', from: d.title, label: 'Belum diunggah', detail: 'Berkas ini belum ada, jadi syaratnya belum bisa diperiksa.', adv: advise({ label: 'Jenis dokumen', key: d.key, detail: '' }),
    }));
    const problems = [...absent, ...[...fails, ...unk, ...warns].map((i) => ({ ...i, adv: advise(i) }))]
      .sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status]);
    const bahasa = results[LATER[0].key];
    const later = { text: 'Belum diunggah. Dibuktikan setelah lulus SKD (Bab V.B.5), bukan saat seleksi administrasi.', items: [] };
    if (state[LATER[0].key].busy) later.text = 'Sedang diperiksa…';
    else if (bahasa) {
      const bad = bahasa.items.filter((i) => i.status in STATUS_RANK).map((i) => ({ ...i, from: LATER[0].title, key: LATER[0].key, adv: advise({ ...i, key: LATER[0].key }) })).sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status]);
      later.items = bad;
      const [t] = status(bahasa.items);
      later.text = { good: 'Memenuhi.', mid: 'Memenuhi, dengan catatan.', unk: 'Belum terverifikasi.', bad: 'TIDAK memenuhi. Tidak menggugurkan seleksi administrasi, tetapi wajib terpenuhi setelah SKD.' }[t];
    }
    const open = fails.filter((i) => !advise(i).fix);
    const fixable = fails.length > 0 && !open.length;
    let verdictLine = '';
    if (cfg.closed) verdictLine = 'Pendaftaran sudah ditutup, jadi berkas apa pun tidak bisa lagi diajukan.';
    else if (open.length) verdictLine = `Ada ${open.length} syarat yang tidak bisa diperbaiki dengan berkas baru (${[...new Set(open.map((i) => i.label))].join(', ')}). Untuk formasi ini kamu tidak memenuhi syarat; pertimbangkan formasi lain yang sesuai.`;
    else if (fixable) verdictLine = `Semua masalah bisa diperbaiki dengan mengganti berkas. Perbaiki lalu unggah ulang, hasil dihitung ulang otomatis. Batas pendaftaran ${fmtDate(cfg.daftarTutup)}.`;
    else if (problems.length && tone === 'unk') verdictLine = 'Belum ada syarat yang pasti gagal, tetapi beberapa belum bisa dipastikan dari isi berkas. Lengkapi atau perjelas berkas di atas supaya bisa disimpulkan.';
    else if (tone === 'mid') verdictLine = 'Tidak ada syarat yang gagal. Selesaikan catatan di atas agar lebih aman.';
    else if (tone === 'good') verdictLine = 'Tidak ada syarat yang gagal pada isi berkas. Keaslian, tanda tangan, dan meterai tetap diperiksa verifikator.';
    const tag = (a) => (a.fix ? 'Bisa diperbaiki dengan berkas baru' : 'Syarat tidak terpenuhi, tidak bisa diperbaiki dengan berkas');
    const txt = [
      'SIMULASI SELEKSI ADMINISTRASI CPNS MAHKAMAH AGUNG 2026',
      'Formasi: Penata Kelola Sistem dan Teknologi Informasi (umum)',
      `Tanggal pemeriksaan: ${fmtDate(cfg.today)}`,
      `Berkas diunggah: ${done}/${ADMIN.length}`,
      `STATUS: ${label}`,
      '',
      problems.length ? 'Yang salah / belum pasti dan yang harus dilakukan:' : 'Tidak ada masalah yang terdeteksi.',
      ...problems.map((p, n) => `${n + 1}. [${p.from}] ${p.label}: ${p.detail}\n   Yang harus dilakukan: ${p.adv.text}\n   (${tag(p.adv)})`),
      '',
      `Sertifikat bahasa Inggris (dinilai setelah SKD): ${later.text}`,
      ...later.items.map((p) => `- ${p.label}: ${p.detail}\n  Yang harus dilakukan: ${p.adv.text}`),
      '',
      `Kesimpulan: ${verdictLine}`,
      'Catatan: simulasi dari isi berkas terhadap syarat tertulis, bukan keputusan panitia.',
    ].join('\n');
    const copyBtn = h('button', { class: 'btn secondary small', type: 'button' }, 'Salin ringkasan');
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(txt);
        copyBtn.textContent = 'Tersalin';
      } catch {
        copyBtn.textContent = 'Gagal menyalin, salin dari teks di bawah';
      }
    });
    const item = (p) => h('li', { class: p.status }, h('b', {}, `${p.from}, ${p.label}`), h('span', {}, p.detail),
      h('span', { class: 'chk-fix' }, h('b', {}, 'Yang harus dilakukan: '), p.adv.text), h('span', { class: 'meta' }, tag(p.adv)));
    summaryBox.replaceChildren(
      h('h2', {}, 'Ringkasan akhir'),
      h('article', { class: `chk-verdict ${tone}`, 'aria-live': 'polite' },
        h('p', { class: 'chk-status' }, h('span', { class: 'meta' }, 'Status seleksi administrasi'), h('b', {}, label)),
        h('p', { class: 'lead' }, verdictLine || 'Unggah berkasmu di atas untuk melihat ringkasan.'),
        busy || !done || !problems.length ? null : h('div', {}, h('h3', { class: 'chk-sub' }, 'Yang salah dan yang harus dilakukan'), h('ol', { class: 'chk-fixes' }, ...problems.map(item))),
        h('p', { class: 'lead' }, h('b', {}, 'Sertifikat bahasa Inggris (setelah SKD): '), later.text),
        later.items.length ? h('ol', { class: 'chk-fixes' }, ...later.items.map(item)) : null,
        done ? h('div', { class: 'chk-copy' }, copyBtn, h('details', { class: 'about' }, h('summary', {}, 'Teks ringkasan'), h('pre', { class: 'chk-text' }, txt))) : null));
  }

  function laterVerdict(results) {
    const d = LATER[0];
    const s = state[d.key];
    const r = results[d.key];
    let tone = 'none';
    let title = 'Belum diunggah';
    let lead = 'Tidak menghalangi seleksi administrasi, tetapi harus sudah kamu miliki dan memenuhi syarat. Sertifikatnya diunggah setelah lulus SKD.';
    const why = [];
    if (s.busy) {
      tone = 'unk';
      title = 'Sedang memeriksa…';
      lead = '';
    } else if (r) {
      const [t] = status(r.items);
      tone = t;
      title = { good: 'Memenuhi', mid: 'Memenuhi, dengan catatan', unk: 'Belum terverifikasi', bad: 'Tidak memenuhi' }[t];
      lead = t === 'bad' ? 'Tidak menghalangi seleksi administrasi, tetapi syarat bahasa Inggris (Bab IV no. 16) belum terpenuhi:' : 'Tidak dinilai di seleksi administrasi.';
      why.push(...r.items.filter((i) => ['fail', 'unk', 'warn'].includes(i.status)).map((i) => `${i.label}: ${i.detail}`));
    }
    return h('article', { class: `chk-verdict ${tone}` },
      h('div', { class: 'chk-vhead' }, h('span', { class: 'chk-count' }, '6'), h('div', { class: 'chk-title' }, h('b', {}, `${d.title}: ${title}`), h('span', { class: 'meta' }, 'Dibuktikan setelah SKD'))),
      lead ? h('p', { class: 'lead' }, lead) : null,
      why.length ? h('ul', { class: 'chk-why' }, ...why.map((t) => h('li', {}, t))) : null);
  }

  function buildHead(j) {
    const row = j.data.find((x) => x.jenis_formasi === 'UMUM') || j.data[0];
    const info = j.pengumuman;
    const allowed = [...new Set(row.nama_pendidikan.split('|').map((x) => norm(x).replace(STRIP_LEVEL, '').trim()).filter(Boolean))];
    const now = localISO();
    const closed = now > info.daftarTutup;
    cfg = {
      allowed, ipkMin: info.ipkMin, usia: [row.usia_min ?? info.usiaMin, row.usia_max ?? info.usiaMax], today: now,
      daftarBuka: info.daftarBuka, daftarTutup: info.daftarTutup, closed, acuan: closed ? info.daftarTutup : now,
      pernyataan: info.pernyataan, bahasa: info.sertifikatBahasa,
    };
    const left = Math.round((Date.parse(info.daftarTutup) - Date.parse(now)) / 864e5);
    const deadline = h('p', { class: 'chk-deadline' + (closed ? ' bad' : left <= 7 ? ' warn' : '') },
      closed ? `Pendaftaran sudah ditutup pada ${fmtDate(info.daftarTutup)}.` : left === 0 ? `Hari ini batas terakhir pendaftaran (${fmtDate(info.daftarTutup)}).` : `Pendaftaran ditutup ${fmtDate(info.daftarTutup)}, ${left} hari lagi. Pengumuman hasil seleksi administrasi: ${info.hasilAdministrasi}.`);
    const docs = [...new Set(row.persyaratan.map((p) => String(p.nama).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()))];
    const dl = (k, v) => [h('dt', {}, k), h('dd', {}, v)];
    head.replaceChildren(
      h('h2', {}, 'Formasi incaran'),
      h('p', { class: 'chk-tgt-title' }, h('b', {}, row.nama_jabatan), h('span', { class: 'meta' }, `${row.instansi} · ${row.lokasi_formasi} · ${row.jenis_pengadaan}`)),
      deadline,
      h('details', { class: 'about chk-req' },
        h('summary', {}, 'Syarat resmi formasi ini'),
        h('dl', {},
          ...dl('Pendidikan', h('span', { class: 'chips' }, h('span', { class: 'chip' }, row.group_pendidikan), ...allowed.map((v) => h('span', { class: 'chip' }, v)))),
          ...dl('Usia', `${cfg.usia[0]} sampai ${cfg.usia[1]} tahun 0 bulan 0 hari, dihitung saat melamar`),
          ...dl('IPK', `Paling rendah ${String(info.ipkMin).replace('.', ',')} dari 4,00`),
          ...dl('Kuota', `Formasi umum ${row.jumlah}`),
          ...dl('Penghasilan', row.penghasilan_min ? `Rp${Number(row.penghasilan_min).toLocaleString('id-ID')} sampai Rp${Number(row.penghasilan_max).toLocaleString('id-ID')}` : '-'),
          ...dl('Dokumen di SSCASN', h('ul', {}, ...docs.map((t) => h('li', {}, t)), ...info.tambahanDokumen.map((x) => h('li', {}, x.teks)))),
          ...dl('Dilengkapi nanti', h('ul', {}, ...info.nanti.map((t) => h('li', {}, t)))),
          ...dl('Hanya bila berlaku', h('ul', {}, ...info.bersyarat.map((t) => h('li', {}, t))))),
        h('p', { class: 'hint' }, `Sumber: ${j.sumber.pengumuman}, dan data BKN per ${fmtDate(j.snapshot)}. Pendaftaran di `, h('a', { href: 'https://sscasn.bkn.go.id', target: '_blank', rel: 'noopener' }, 'sscasn.bkn.go.id'), '. Bila transkrip dan bukti akreditasi sudah kamu gabung jadi satu PDF seperti yang diminta SSCASN, unggah file yang sama di kedua kolom.')));
    head.hidden = false;
    paint();
  }

  birthInput.addEventListener('change', paint);
  fetch(DATA, { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('data'))))
    .then((j) => {
      if (!j || !Array.isArray(j.data) || !j.data.length || !j.pengumuman) throw new Error('data');
      buildHead(j);
    })
    .catch(() => {
      root.replaceChildren(h('p', { class: 'notes' }, 'Data syarat formasi (data/incaran.json) tidak bisa dimuat. Muat ulang halaman, atau periksa apakah berkas itu ikut ter-deploy.'));
    });
}
