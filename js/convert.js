// File apa pun -> bytes PDF.
import { libs } from './lib.js';
import { createWriter, gridModel, BASE } from './render.js';

export const MARGINS = { normal: 56, narrow: 28, none: 0 };
const TEXT_MARGIN_MIN = 20;
const MAX_TEXT_BYTES = 50 * 1024 * 1024;

const EXT_KIND = {
  pdf: 'pdf',
  jpg: 'image', jpeg: 'image', jpe: 'image', jfif: 'image', png: 'image', webp: 'image',
  gif: 'image', bmp: 'image', avif: 'image', svg: 'image', ico: 'image',
  docx: 'docx',
  xlsx: 'sheet', xlsm: 'sheet', xls: 'sheet', ods: 'sheet',
  csv: 'csv', tsv: 'csv',
  html: 'html', htm: 'html', xhtml: 'html',
  md: 'md', markdown: 'md',
};

const UNSUPPORTED = {
  doc: 'Format .doc lama belum didukung. Simpan ulang sebagai .docx.',
  odt: 'Format .odt belum didukung. Simpan ulang sebagai .docx.',
  rtf: 'Format .rtf belum didukung. Simpan ulang sebagai .docx.',
  ppt: 'File presentasi belum didukung. Ekspor ke PDF dari aplikasinya.',
  pptx: 'File presentasi belum didukung. Ekspor ke PDF dari aplikasinya.',
  odp: 'File presentasi belum didukung. Ekspor ke PDF dari aplikasinya.',
  tif: 'Format TIFF tidak bisa dibaca browser.',
  tiff: 'Format TIFF tidak bisa dibaca browser.',
  heic: 'Format HEIC tidak bisa dibaca browser. Ubah ke JPG dulu.',
  heif: 'Format HEIF tidak bisa dibaca browser. Ubah ke JPG dulu.',
  zip: 'Arsip tidak bisa dikonversi. Ekstrak dulu.',
  rar: 'Arsip tidak bisa dikonversi. Ekstrak dulu.',
  '7z': 'Arsip tidak bisa dikonversi. Ekstrak dulu.',
  exe: 'File ini tidak bisa dikonversi.',
  mp3: 'File audio tidak bisa dikonversi.',
  mp4: 'File video tidak bisa dikonversi.',
};

export const KIND_LABEL = {
  pdf: 'PDF', image: 'Gambar', docx: 'Word', sheet: 'Excel', csv: 'CSV', html: 'HTML', md: 'Markdown', text: 'Teks',
};

export const ext = (name) => (name.includes('.') ? name.split('.').pop().toLowerCase() : '');
export const baseName = (name) => name.replace(/\.[^.]*$/, '') || name;

// Tentukan jenis file. Mengembalikan { kind } atau { error }.
export async function detect(file) {
  const e = ext(file.name);
  const textLike = ['csv', 'html', 'md'];
  if (EXT_KIND[e] && textLike.includes(EXT_KIND[e]) && file.size > MAX_TEXT_BYTES) {
    return { error: 'File terlalu besar (maks 50 MB untuk format ini).' };
  }
  if (EXT_KIND[e]) return { kind: EXT_KIND[e] };
  if (UNSUPPORTED[e]) return { error: UNSUPPORTED[e] };
  if (file.type === 'application/pdf') return { kind: 'pdf' };
  if (file.type.startsWith('image/')) return { kind: 'image' };
  if (file.size > MAX_TEXT_BYTES) return { error: 'File terlalu besar untuk dibaca sebagai teks (maks 50 MB).' };
  // Ekstensi tidak dikenal: anggap teks kalau tidak ada byte NUL di awal file.
  const head = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
  if (head.includes(0)) return { error: 'Format file tidak didukung.' };
  return { kind: 'text' };
}

function decodeText(buf) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

// ---------- gambar ----------
function jpegOrientation(u8) {
  if (u8[0] !== 0xff || u8[1] !== 0xd8) return 1;
  let o = 2;
  while (o + 4 < u8.length && u8[o] === 0xff) {
    const marker = u8[o + 1];
    const len = (u8[o + 2] << 8) | u8[o + 3];
    if (marker === 0xe1 && u8[o + 4] === 0x45 && u8[o + 5] === 0x78) {
      const t = o + 10;
      const le = u8[t] === 0x49;
      const r16 = (p) => (le ? u8[p] | (u8[p + 1] << 8) : (u8[p] << 8) | u8[p + 1]);
      const r32 = (p) => (le ? (u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16) | (u8[p + 3] << 24)) >>> 0 : ((u8[p] << 24) | (u8[p + 1] << 16) | (u8[p + 2] << 8) | u8[p + 3]) >>> 0);
      const ifd = t + r32(t + 4);
      const n = r16(ifd);
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12;
        if (r16(e) === 0x0112) return r16(e + 8);
      }
      return 1;
    }
    if (marker === 0xda) break;
    o += 2 + len;
  }
  return 1;
}

const isPng = (u) => u[0] === 0x89 && u[1] === 0x50 && u[2] === 0x4e && u[3] === 0x47;
const isJpg = (u) => u[0] === 0xff && u[1] === 0xd8;

async function rasterize(blob, asPng, isSvg) {
  let src;
  let w;
  let h;
  let url;
  try {
    if (isSvg) throw new Error('svg'); // SVG sebaiknya digambar ulang vektor pada ukuran target
    src = await createImageBitmap(blob);
    w = src.width;
    h = src.height;
  } catch {
    url = URL.createObjectURL(blob);
    src = new Image();
    src.src = url;
    await src.decode();
    w = src.naturalWidth || 800;
    h = src.naturalHeight || 600;
    if (isSvg) {
      const k = Math.min(4, Math.max(1, 2000 / Math.max(w, h)));
      w = Math.round(w * k);
      h = Math.round(h * k);
    }
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d');
    if (!asPng) {
      g.fillStyle = '#fff';
      g.fillRect(0, 0, w, h);
    }
    g.drawImage(src, 0, 0, w, h);
    const out = await new Promise((res) => canvas.toBlob(res, asPng ? 'image/png' : 'image/jpeg', 0.92));
    canvas.width = canvas.height = 0;
    if (!out) throw new Error('Gagal mengolah gambar.');
    return { bytes: new Uint8Array(await out.arrayBuffer()), kind: asPng ? 'png' : 'jpg' };
  } finally {
    if (src.close) src.close();
    if (url) URL.revokeObjectURL(url);
  }
}

// Bytes gambar apa pun -> { bytes, kind: 'png' | 'jpg' } yang bisa langsung di-embed ke PDF.
export async function prepareImage(bytes, mime = '') {
  if (isPng(bytes)) return { bytes, kind: 'png' };
  if (isJpg(bytes)) {
    if (jpegOrientation(bytes) === 1) return { bytes, kind: 'jpg' };
    return rasterize(new Blob([bytes], { type: 'image/jpeg' }), false, false); // terapkan rotasi EXIF
  }
  const blob = new Blob([bytes], { type: mime || 'application/octet-stream' });
  const keepAlpha = /gif|svg|png|icon/.test(mime);
  return rasterize(blob, keepAlpha, /svg/.test(mime));
}

// Hanya data: URI yang dimuat. Gambar remote sengaja tidak diambil (privasi, CORS).
async function loadDataImage(src) {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(src);
  if (!m) return null;
  const bin = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return prepareImage(bytes, m[1]);
}

// ---------- CSV ----------
function parseCSV(text, delim) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else q = false;
      } else cell += c;
    } else if (c === '"' && cell === '') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.length > 1 || r[0] !== '');
}

function sniffDelimiter(text, name) {
  if (ext(name) === 'tsv') return '\t';
  const head = text.slice(0, 4096).split(/\r?\n/).slice(0, 5).join('\n');
  const count = (d) => head.split(d).length;
  return [',', ';', '\t'].reduce((best, d) => (count(d) > count(best) ? d : best), ',');
}

// ---------- utama ----------
// opts: { size: 'A4'|'Letter'|'fit', margin: 'normal'|'narrow'|'none' }
// Mengembalikan { bytes, warnings: string[] }
export async function convertToPdf(file, kind, opts = {}, onStatus = () => {}) {
  if (kind === 'pdf') return { bytes: new Uint8Array(await file.arrayBuffer()), warnings: [] };
  await libs.pdf();

  const size = opts.size === 'Letter' ? 'Letter' : 'A4';
  const margin = MARGINS[opts.margin] ?? MARGINS.normal;
  const title = baseName(file.name);
  const mk = (extra) =>
    createWriter({ size, margin: Math.max(margin, TEXT_MARGIN_MIN), title, loadImage: loadDataImage, ...extra });

  const warnings = [];
  const finish = async (w) => {
    if (w.lossy) warnings.push(`${w.lossy} karakter non-Latin diganti "?" (font standar PDF).`);
    return { bytes: await w.finish(), warnings };
  };

  if (kind === 'image') {
    const buf = new Uint8Array(await file.arrayBuffer());
    const img = await prepareImage(buf, file.type);
    const w = await createWriter({ size, margin, title });
    const emb = img.kind === 'png' ? await w.pdf.embedPng(img.bytes) : await w.pdf.embedJpg(img.bytes);
    w.imagePage(emb, { size: opts.size === 'fit' ? 'fit' : size, margin });
    return finish(w);
  }

  if (kind === 'docx') {
    await libs.mammoth();
    onStatus('Membaca dokumen…');
    const { value } = await window.mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
    const doc = new DOMParser().parseFromString(value, 'text/html');
    const w = await mk();
    await w.renderHTML(doc.body);
    return finish(w);
  }

  if (kind === 'html') {
    const doc = new DOMParser().parseFromString(decodeText(await file.arrayBuffer()), 'text/html');
    const w = await mk();
    await w.renderHTML(doc.body);
    return finish(w);
  }

  if (kind === 'md') {
    await libs.marked();
    const html = window.marked.parse(decodeText(await file.arrayBuffer()), { gfm: true });
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const w = await mk();
    await w.renderHTML(doc.body);
    return finish(w);
  }

  if (kind === 'csv') {
    const text = decodeText(await file.arrayBuffer());
    const rows = parseCSV(text, sniffDelimiter(text, file.name));
    const cols = Math.max(1, ...rows.slice(0, 500).map((r) => r.length));
    const w = await mk({ landscape: cols > 6 });
    await w.table(gridModel(w, rows), w.rootCtx());
    return finish(w);
  }

  if (kind === 'sheet') {
    await libs.xlsx();
    onStatus('Membaca spreadsheet…');
    const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
    const sheets = [];
    wb.SheetNames.forEach((name, i) => {
      const hidden = wb.Workbook && wb.Workbook.Sheets && wb.Workbook.Sheets[i] && wb.Workbook.Sheets[i].Hidden;
      if (hidden) return;
      const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '', blankrows: false });
      if (rows.length) sheets.push({ name, rows });
    });
    const cols = Math.max(1, ...sheets.map((s) => Math.max(1, ...s.rows.slice(0, 500).map((r) => r.length))));
    const w = await mk({ landscape: cols > 6 });
    const ctx = w.rootCtx();
    for (let i = 0; i < sheets.length; i++) {
      onStatus(`Menata sheet ${i + 1}/${sheets.length}…`);
      if (i) w.forcePage();
      if (sheets.length > 1) {
        const toks = [{ t: 'w', s: w.clean(sheets[i].name), st: { ...BASE, size: 13, b: true } }];
        await w.paragraph(toks, ctx, 8);
      }
      await w.table(gridModel(w, sheets[i].rows), ctx);
    }
    return finish(w);
  }

  // teks polos / kode / log / json / dll.
  const text = decodeText(await file.arrayBuffer());
  const w = await mk();
  await w.pre(text, w.rootCtx(), { size: 9.5 });
  return finish(w);
}

