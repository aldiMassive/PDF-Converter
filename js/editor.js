// Editor PDF di browser: tambah teks, gambar, sorotan, kotak, coretan; ubah teks yang sudah ada
// (menutup teks lama lalu menulis yang baru); putar, hapus, urutkan, dan sisipkan halaman.
// Halaman ditampilkan lewat pdf.js, hasil ditulis lewat pdf-lib. Semua proses ada di browser.
import { libs } from './lib.js';
import { loadPdfjs, rasterizePages } from './shrink.js';
import { prepareImage } from './convert.js';

// Selisih (ascent - descent)/2 per font; baseline baris pertama = lh*size/2 + AD*size dari atas kotak.
const AD = { Helvetica: 0.3465, Times: 0.3375, Courier: 0.2665 };
const baseOff = (a) => ((a.lh || 1.2) * a.size) / 2 + AD[a.font] * a.size;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const FONT_CSS = {
  Helvetica: 'Helvetica, Arial, sans-serif',
  Times: '"Times New Roman", Times, serif',
  Courier: '"Courier New", Courier, monospace',
};
const STD = {
  Helvetica: ['Helvetica', 'HelveticaBold', 'HelveticaOblique', 'HelveticaBoldOblique'],
  Times: ['TimesRoman', 'TimesRomanBold', 'TimesRomanItalic', 'TimesRomanBoldItalic'],
  Courier: ['Courier', 'CourierBold', 'CourierOblique', 'CourierBoldOblique'],
};
const TOOLS = [
  ['select', 'Pilih'],
  ['text', 'Teks'],
  ['edittext', 'Ubah teks'],
  ['image', 'Gambar'],
  ['highlight', 'Sorot'],
  ['rect', 'Kotak'],
  ['pen', 'Pena'],
  ['cover', 'Tutup'],
];
const HINTS = {
  select: 'Klik objek untuk memilih dan seret untuk memindahkan. Klik dua kali pada teks untuk mengubahnya. Delete menghapus, panah menggeser.',
  text: 'Klik di halaman untuk mulai menulis.',
  edittext: 'Klik teks asli di halaman. Teks lama ditutup lalu diganti teks baru (font standar, bisa berbeda dari aslinya).',
  image: 'Pilih gambar, lalu klik di halaman untuk menaruhnya.',
  highlight: 'Seret di atas teks untuk menyorot.',
  rect: 'Seret untuk membuat kotak. Atur garis atau isi di bawah.',
  pen: 'Seret untuk menggambar bebas.',
  cover: 'Seret untuk menutup bagian dengan kotak solid (putih bawaan). Aktifkan "Ratakan" saat simpan agar isi di bawahnya benar-benar hilang.',
};
const TOOL_COLOR = { text: '#111111', pen: '#1a56db', rect: '#d93025', highlight: '#ffe14d', cover: '#ffffff' };

const rad = (d) => (d * Math.PI) / 180;
const clone = (o) => JSON.parse(JSON.stringify(o));
const toHex = (r, g, b) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
const hexRgb = (s) => {
  const n = parseInt(s.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

// Bungkus kata (greedy) memakai lebar font PDF yang sebenarnya, supaya sama dengan hasil akhir.
function wrapPar(font, s, size, max) {
  if (!max) return [s];
  const width = (t) => font.widthOfTextAtSize(t, size);
  const out = [];
  let cur = '';
  for (const w of s.split(' ')) {
    const t = cur === '' ? w : cur + ' ' + w;
    if (width(t) <= max) { cur = t; continue; }
    if (cur !== '') { out.push(cur); cur = ''; }
    let rest = w;
    while (rest.length > 1 && width(rest) > max) {
      let n = rest.length - 1;
      while (n > 1 && width(rest.slice(0, n)) > max) n--;
      out.push(rest.slice(0, n));
      rest = rest.slice(n);
    }
    cur = rest;
  }
  out.push(cur);
  return out;
}

export function editorTool(root, ui) {
  const { h, dropzone, progressBar, notes, resultsView, fmtBytes, pdfName, baseName, detect } = ui;

  let fileName = 'dokumen.pdf';
  let srcBytes = null;
  let pdfDoc = null;
  let pdfjs = null;
  let srcCount = 0;
  let pages = [];
  let undoStack = [];
  let redoStack = [];
  let images = new Map();
  let tool = 'select';
  let sel = null; // { pg, id }
  let zoom = 1;
  let pendingImage = null;
  let dirty = false;
  let seq = 0;
  let propSnap = null;
  const textCache = new Map();
  const cards = new Map(); // id halaman -> card
  const defaults = { size: 16, thick: 2, font: 'Helvetica', bold: false, italic: false, fill: false };
  const toolColor = { ...TOOL_COLOR };

  // ---------- elemen UI ----------
  const noteBox = h('ul', { class: 'notes', hidden: true });
  const noteApi = notes(noteBox);
  const prog = progressBar();
  const dz = dropzone({
    multiple: false,
    title: 'Pilih PDF atau tarik ke sini',
    hint: 'Satu file PDF. Tambah teks, gambar, sorotan, ubah teks, putar atau hapus halaman, semuanya di browser.',
    onFiles: load,
  });

  const toolBtns = new Map();
  for (const [key, label] of TOOLS) {
    const b = h('button', { class: 'tool', type: 'button', 'data-tool': key, onclick: () => setTool(key) }, label);
    b.setAttribute('aria-pressed', 'false');
    toolBtns.set(key, b);
  }
  const undoBtn = h('button', { class: 'tool', type: 'button', onclick: undo, title: 'Urungkan (Ctrl+Z)' }, 'Urungkan');
  const redoBtn = h('button', { class: 'tool', type: 'button', onclick: redo, title: 'Ulangi (Ctrl+Y)' }, 'Ulangi');
  const zoomOut = h('button', { class: 'tool icon', type: 'button', 'aria-label': 'Perkecil tampilan', onclick: () => stepZoom(-1) }, '−');
  const zoomIn = h('button', { class: 'tool icon', type: 'button', 'aria-label': 'Perbesar tampilan', onclick: () => stepZoom(1) }, '+');
  const zoomLabel = h('span', { class: 'zoom-label', 'aria-live': 'polite' }, '100%');
  const saveBtn = h('button', { class: 'btn small', type: 'button', onclick: () => exportNow() }, 'Simpan PDF');

  const colorIn = h('input', { type: 'color', value: '#111111', 'aria-label': 'Warna' });
  const sizeIn = h('input', { type: 'number', min: 1, max: 200, value: 16, 'aria-label': 'Ukuran' });
  const sizeLabel = h('label', { class: 'prop' }, h('span', {}, 'Ukuran'), sizeIn);
  const fontSel = h('select', { 'aria-label': 'Font' }, ...Object.keys(FONT_CSS).map((k) => h('option', { value: k }, k === 'Times' ? 'Times' : k)));
  const boldCb = h('input', { type: 'checkbox' });
  const italicCb = h('input', { type: 'checkbox' });
  const fillSel = h('select', { 'aria-label': 'Gaya kotak' }, h('option', { value: 'line' }, 'Garis'), h('option', { value: 'fill' }, 'Isi penuh'));
  const propColor = h('label', { class: 'prop' }, h('span', {}, 'Warna'), colorIn);
  const propFont = h('label', { class: 'prop' }, h('span', {}, 'Font'), fontSel);
  const propStyle = h('span', { class: 'prop style' }, h('label', { class: 'mini' }, boldCb, h('b', {}, 'B')), h('label', { class: 'mini' }, italicCb, h('i', {}, 'I')));
  const propFill = h('label', { class: 'prop' }, h('span', {}, 'Kotak'), fillSel);
  const props = h('div', { class: 'ed-props', hidden: true }, propColor, sizeLabel, propFont, propStyle, propFill);
  const hint = h('p', { class: 'ed-hint' });

  const info = h('span', { class: 'ed-file' });
  const changeBtn = h('button', { class: 'btn secondary small', type: 'button', onclick: changeFile }, 'Ganti file');
  const bar = h('div', { class: 'ed-bar' },
    h('div', { class: 'ed-row' }, info, changeBtn),
    h('div', { class: 'ed-row tools', role: 'toolbar', 'aria-label': 'Alat edit' }, ...toolBtns.values(), h('span', { class: 'sep' }), undoBtn, redoBtn, h('span', { class: 'sep' }), zoomOut, zoomLabel, zoomIn, h('span', { class: 'grow' }), saveBtn),
    props,
    hint);
  const pagesBox = h('div', { class: 'ed-pages' });

  const nameIn = h('input', { type: 'text', value: 'dokumen_edit.pdf', spellcheck: 'false', autocomplete: 'off' });
  const flatten = h('input', { type: 'checkbox' });
  const saveBtn2 = h('button', { class: 'btn', type: 'button', onclick: () => exportNow() }, 'Simpan PDF');
  const resBox = h('div', { class: 'results' });
  const results = resultsView(resBox);
  const savePanel = h('div', { class: 'ed-save' },
    h('div', { class: 'options' }, h('label', { class: 'field grow' }, 'Nama file hasil', nameIn)),
    h('label', { class: 'check' }, flatten, 'Ratakan: jadikan semua halaman gambar agar teks yang ditutup benar-benar hilang (teks tidak bisa dipilih lagi)'),
    h('div', { class: 'actions' }, saveBtn2));
  const work = h('div', { class: 'ed', hidden: true }, bar, pagesBox, savePanel, prog.el, resBox);
  root.append(dz, noteBox, work);

  // ---------- model ----------
  const P = (c) => pages.find((p) => p.id === c.id);
  const totalRot = (pg) => (pg.base + pg.rot) % 360;
  const dims = (pg) => {
    const w = pg.view[2] - pg.view[0];
    const hh = pg.view[3] - pg.view[1];
    return totalRot(pg) % 180 ? [hh, w] : [w, hh];
  };
  const snap = () => JSON.stringify(pages);
  const sigOf = (list) => list.map((p) => `${p.id}:${p.src}:${p.rot}`).join('|');
  const selAnnot = () => {
    if (!sel) return null;
    const pg = pages.find((p) => p.id === sel.pg);
    return pg ? pg.annots.find((a) => a.id === sel.id) || null : null;
  };

  function commit(pre) {
    undoStack.push(pre);
    if (undoStack.length > 80) undoStack.shift();
    redoStack = [];
    dirty = true;
    syncHistory();
  }
  function syncHistory() {
    undoBtn.disabled = !undoStack.length;
    redoBtn.disabled = !redoStack.length;
  }
  function restore(s) {
    const next = JSON.parse(s);
    const same = sigOf(next) === sigOf(pages);
    pages = next;
    sel = null;
    if (same) refreshAll();
    else buildAll();
    syncProps();
  }
  function undo() {
    if (!undoStack.length) return;
    redoStack.push(snap());
    restore(undoStack.pop());
    dirty = true;
    syncHistory();
  }
  function redo() {
    if (!redoStack.length) return;
    undoStack.push(snap());
    restore(redoStack.pop());
    syncHistory();
  }

  // ---------- memuat file ----------
  async function load([f]) {
    if (!f) return;
    const d = await detect(f);
    if (d.kind !== 'pdf') { noteApi.show([`${f.name}: bukan file PDF.`]); return; }
    noteApi.show([]);
    prog.set(null, 'Membuka PDF…');
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      await libs.pdf();
      try {
        await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
      } catch (e) {
        if (/encrypt/i.test(String(e && e.message))) throw new Error(`"${f.name}" dilindungi password. Buka proteksinya dulu.`);
        throw new Error(`"${f.name}" bukan PDF yang valid atau rusak.`);
      }
      pdfjs = await loadPdfjs();
      const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
      const list = [];
      for (let i = 0; i < doc.numPages; i++) {
        const page = await doc.getPage(i + 1);
        list.push({ id: ++seq, src: i, base: ((page.rotate % 360) + 360) % 360, rot: 0, view: page.view.slice(), annots: [], edited: [] });
        if (i % 25 === 0) prog.set(i / doc.numPages, `Membaca halaman ${i + 1}/${doc.numPages}`);
      }
      reset();
      pdfDoc = doc;
      srcBytes = bytes;
      srcCount = doc.numPages;
      pages = list;
      fileName = f.name;
      nameIn.value = pdfName(baseName(f.name) + '_edit', 'dokumen_edit');
      info.replaceChildren(h('span', { class: 'name', title: f.name }, f.name), h('span', { class: 'meta' }, ` · ${fmtBytes(f.size)} · ${srcCount} halaman`));
      dz.hidden = true;
      work.hidden = false;
      root.closest('main')?.classList.add('wide');
      const maxW = Math.max(...pages.map((p) => dims(p)[0]));
      zoom = Math.max(0.5, Math.min(1.25, Math.floor(((pagesBox.clientWidth || 700) - 4) / maxW * 100) / 100));
      setTool('select');
      buildAll();
      syncHistory();
      prog.done('');
    } catch (e) {
      prog.done('');
      noteApi.show([e.message || String(e)]);
      console.error(e);
    }
  }

  function reset() {
    if (pdfDoc) pdfDoc.destroy();
    for (const im of images.values()) URL.revokeObjectURL(im.url);
    images = new Map();
    textCache.clear();
    undoStack = [];
    redoStack = [];
    sel = null;
    pendingImage = null;
    dirty = false;
    results.clear();
    pdfDoc = null;
  }

  function changeFile() {
    if (dirty && !confirm('Perubahan yang belum disimpan akan hilang. Ganti file?')) return;
    observer.disconnect();
    cards.clear();
    pagesBox.replaceChildren();
    reset();
    pages = [];
    work.hidden = true;
    dz.hidden = false;
    root.closest('main')?.classList.remove('wide');
  }

  window.addEventListener('beforeunload', (e) => {
    if (dirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // ---------- tampilan halaman ----------
  const observer = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        const c = cards.get(+en.target.dataset.id);
        if (!c) continue;
        if (en.isIntersecting) renderCard(c);
        else releaseCard(c);
      }
    },
    { rootMargin: '900px 0px' }
  );

  function buildAll() {
    observer.disconnect();
    for (const c of cards.values()) releaseCard(c);
    cards.clear();
    pagesBox.replaceChildren(...pages.map((pg, i) => buildCard(pg, i)));
    for (const c of cards.values()) observer.observe(c.el);
    zoomLabel.textContent = Math.round(zoom * 100) + '%';
  }

  function refreshAll() {
    for (const c of cards.values()) {
      drawAnnots(c);
      refreshBoxes(c);
    }
  }

  function buildCard(pg, i) {
    const [w, hh] = dims(pg);
    const canvas = h('canvas', { class: 'ed-canvas' });
    const boxes = h('div', { class: 'ed-boxes' });
    const overlay = h('div', { class: 'ed-overlay' });
    const sheet = h('div', { class: 'ed-sheet', style: `width:${w * zoom}px;height:${hh * zoom}px` }, canvas, boxes, overlay);
    const btn = (label, text, fn, disabled) => h('button', { class: 'icon-btn', type: 'button', 'aria-label': `${label} (halaman ${i + 1})`, title: label, disabled, onclick: fn }, text);
    const head = h('div', { class: 'ed-head' },
      h('span', { class: 'ed-num' }, `Halaman ${i + 1}`, pg.src == null ? h('span', { class: 'tag-blank' }, 'kosong') : null),
      h('span', { class: 'row-actions' },
        btn('Naikkan', '↑', () => pageOp(pg.id, 'up'), i === 0),
        btn('Turunkan', '↓', () => pageOp(pg.id, 'down'), i === pages.length - 1),
        btn('Putar kiri', '↺', () => pageOp(pg.id, 'ccw')),
        btn('Putar kanan', '↻', () => pageOp(pg.id, 'cw')),
        btn('Sisipkan halaman kosong sesudahnya', '+', () => pageOp(pg.id, 'blank')),
        btn('Hapus halaman', '×', () => pageOp(pg.id, 'del'), pages.length === 1)));
    const el = h('section', { class: 'ed-card', 'data-id': pg.id }, head, sheet);
    const c = { id: pg.id, el, sheet, canvas, boxes, overlay, token: 0, rendered: false, rendering: false, task: null };
    cards.set(pg.id, c);
    drawAnnots(c);
    bindOverlay(c);
    return el;
  }

  async function renderCard(c) {
    if (c.rendering || c.rendered) return;
    const pg = P(c);
    if (!pg) return;
    if (pg.src == null) {
      c.rendered = true;
      return;
    }
    c.rendering = true;
    const token = ++c.token;
    try {
      const page = await pdfDoc.getPage(pg.src + 1);
      const [w, hh] = dims(pg);
      let scale = zoom * Math.min(window.devicePixelRatio || 1, 2);
      if (w * hh * scale * scale > 12e6) scale = Math.sqrt(12e6 / (w * hh));
      const vp = page.getViewport({ scale, rotation: totalRot(pg) });
      if (token !== c.token) return;
      const cv = document.createElement('canvas');
      cv.className = 'ed-canvas';
      cv.width = Math.ceil(vp.width);
      cv.height = Math.ceil(vp.height);
      const task = page.render({ canvasContext: cv.getContext('2d'), viewport: vp });
      c.task = task;
      await task.promise;
      if (token !== c.token) return;
      c.canvas.replaceWith(cv);
      c.canvas = cv;
      c.rendered = true;
      refreshBoxes(c);
    } catch (e) {
      if (!(e && e.name === 'RenderingCancelledException')) console.error(e);
    } finally {
      if (token === c.token) c.rendering = false;
    }
  }

  function releaseCard(c) {
    c.token++;
    if (c.task) {
      c.task.cancel();
      c.task = null;
    }
    if (c.rendered || c.rendering) {
      c.canvas.width = 1;
      c.canvas.height = 1;
    }
    c.rendered = false;
    c.rendering = false;
    c.boxes.replaceChildren();
  }

  function stepZoom(dir) {
    const next = dir > 0 ? ZOOMS.find((z) => z > zoom + 0.001) : [...ZOOMS].reverse().find((z) => z < zoom - 0.001);
    if (!next) return;
    zoom = next;
    buildAll();
  }

  // ---------- anotasi: gambar ke DOM ----------
  function annEl(a) {
    let el;
    if (a.type === 'image') {
      el = h('div', { class: 'ann image' }, h('img', { src: images.get(a.imgId).url, alt: '', draggable: 'false' }), h('span', { class: 'handle' }));
    } else if (a.type === 'rect') {
      el = h('div', { class: 'ann rect' }, h('span', { class: 'handle' }));
    } else if (a.type === 'pen') {
      el = document.createElement('div');
      el.className = 'ann pen';
    } else {
      el = h('div', { class: 'ann text' }, h('span', { class: 'tx' }), h('span', { class: 'handle' }));
    }
    el.dataset.id = a.id;
    styleEl(el, a);
    if (sel && sel.id === a.id) el.classList.add('sel');
    return el;
  }

  function styleEl(el, a) {
    const z = zoom;
    const s = el.style;
    if (a.type === 'rect') {
      s.left = a.x * z + 'px';
      s.top = a.y * z + 'px';
      s.width = a.w * z + 'px';
      s.height = a.h * z + 'px';
      s.background = a.fill || 'transparent';
      s.border = a.stroke ? `${Math.max(1, a.sw * z)}px solid ${a.stroke}` : '0';
      s.opacity = a.op;
    } else if (a.type === 'image') {
      s.left = a.x * z + 'px';
      s.top = a.y * z + 'px';
      s.width = a.w * z + 'px';
      s.height = a.h * z + 'px';
      s.transform = `rotate(${a.rot || 0}deg)`;
    } else if (a.type === 'text') {
      s.left = a.x * z + 'px';
      s.top = a.y * z + 'px';
      s.fontSize = a.size * z + 'px';
      s.fontFamily = FONT_CSS[a.font];
      s.fontWeight = a.bold ? '700' : '400';
      s.fontStyle = a.italic ? 'italic' : 'normal';
      s.color = a.color;
      s.transform = `rotate(${a.rot || 0}deg)`;
      s.lineHeight = String(a.lh || 1.2);
      s.whiteSpace = a.wrap ? 'pre-wrap' : 'pre';
      s.width = a.wrap ? a.wrap * z + 'px' : 'auto';
      const tx = el.querySelector('.tx');
      if (document.activeElement !== tx) tx.textContent = a.text;
    } else if (a.type === 'pen') {
      const pad = a.sw / 2 + 1;
      const xs = a.pts.map((p) => p[0]);
      const ys = a.pts.map((p) => p[1]);
      const x0 = Math.min(...xs) - pad;
      const y0 = Math.min(...ys) - pad;
      const w = Math.max(...xs) + pad - x0;
      const hh = Math.max(...ys) + pad - y0;
      s.left = x0 * z + 'px';
      s.top = y0 * z + 'px';
      s.width = w * z + 'px';
      s.height = hh * z + 'px';
      el.replaceChildren(penSvg(a.pts, a.color, a.sw, x0, y0, w, hh));
    }
  }

  function penSvg(pts, color, sw, x0, y0, w, hh) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `${x0} ${y0} ${w} ${hh}`);
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    const pl = document.createElementNS(ns, 'polyline');
    pl.setAttribute('points', pts.map((p) => p.join(',')).join(' '));
    pl.setAttribute('fill', 'none');
    pl.setAttribute('stroke', color);
    pl.setAttribute('stroke-width', sw);
    pl.setAttribute('stroke-linecap', 'round');
    pl.setAttribute('stroke-linejoin', 'round');
    svg.append(pl);
    return svg;
  }

  function drawAnnots(c) {
    const pg = P(c);
    if (!pg) return;
    c.overlay.replaceChildren(...pg.annots.map(annEl));
  }

  const elOf = (c, id) => c.overlay.querySelector(`[data-id="${id}"]`);

  function select(c, a) {
    sel = a ? { pg: c.id, id: a.id } : null;
    for (const cc of cards.values()) for (const e of cc.overlay.querySelectorAll('.ann.sel')) e.classList.remove('sel');
    if (a) elOf(c, a.id)?.classList.add('sel');
    syncProps();
  }

  // ---------- interaksi pada halaman ----------
  const ptOf = (c, e) => {
    const r = c.sheet.getBoundingClientRect();
    return [(e.clientX - r.left) / zoom, (e.clientY - r.top) / zoom];
  };
  const blurEditing = () => {
    const ae = document.activeElement;
    if (ae && ae.isContentEditable) ae.blur();
  };

  function bindOverlay(c) {
    c.overlay.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const pt = ptOf(c, e);
      if (tool === 'select') {
        const target = e.target.closest('.ann');
        if (!target || e.target.isContentEditable) {
          if (!target) select(c, null);
          return;
        }
        const a = P(c).annots.find((x) => x.id === +target.dataset.id);
        if (!a) return;
        e.preventDefault();
        blurEditing();
        select(c, a);
        startDrag(c, a, e, e.target.classList.contains('handle') ? 'resize' : 'move');
        return;
      }
      blurEditing();
      if (tool === 'text') createText(c, pt, e);
      else if (tool === 'image') placeImage(c, pt, e);
      else if (tool === 'pen') startPen(c, e, pt);
      else if (tool === 'rect' || tool === 'highlight' || tool === 'cover') startShape(c, e, pt);
    });
    c.overlay.addEventListener('dblclick', (e) => {
      const target = e.target.closest('.ann.text');
      if (!target || tool !== 'select') return;
      const a = P(c).annots.find((x) => x.id === +target.dataset.id);
      if (a) startEdit(c, a, { pre: snap(), original: a.text });
    });
  }

  function startDrag(c, a, e, mode) {
    const start = ptOf(c, e);
    const pre = snap();
    const orig = clone(a);
    const el = elOf(c, a.id);
    const w0 = el.offsetWidth / zoom;
    let moved = false;
    const mv = (ev) => {
      const p = ptOf(c, ev);
      const dx = p[0] - start[0];
      const dy = p[1] - start[1];
      if (Math.abs(dx) + Math.abs(dy) > 0.5) moved = true;
      if (mode === 'move') {
        if (a.type === 'pen') a.pts = orig.pts.map((q) => [q[0] + dx, q[1] + dy]);
        else {
          a.x = orig.x + dx;
          a.y = orig.y + dy;
        }
      } else if (a.type === 'rect') {
        a.w = Math.max(4, orig.w + dx);
        a.h = Math.max(4, orig.h + dy);
      } else if (a.type === 'text') {
        const t = rad(a.rot || 0);
        a.wrap = Math.max(20, (orig.wrap || w0) + dx * Math.cos(t) + dy * Math.sin(t));
      } else if (a.type === 'image') {
        const t = rad(a.rot || 0);
        a.w = Math.max(10, orig.w + dx * Math.cos(t) + dy * Math.sin(t));
        a.h = (a.w * orig.h) / orig.w;
      }
      styleEl(el, a);
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (moved) commit(pre);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  function startShape(c, e, p0) {
    e.preventDefault();
    const kind = tool;
    const ghost = h('div', { class: 'ann rect ghost' });
    ghost.style.background = kind === 'highlight' ? toolColor.highlight : kind === 'cover' ? toolColor.cover : 'transparent';
    ghost.style.opacity = kind === 'highlight' ? '.4' : '1';
    c.overlay.append(ghost);
    let box = [p0[0], p0[1], 0, 0];
    const mv = (ev) => {
      const p = ptOf(c, ev);
      box = [Math.min(p0[0], p[0]), Math.min(p0[1], p[1]), Math.abs(p[0] - p0[0]), Math.abs(p[1] - p0[1])];
      ghost.style.left = box[0] * zoom + 'px';
      ghost.style.top = box[1] * zoom + 'px';
      ghost.style.width = box[2] * zoom + 'px';
      ghost.style.height = box[3] * zoom + 'px';
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      ghost.remove();
      if (box[2] < 3 || box[3] < 3) return;
      const pre = snap();
      const base = { id: ++seq, type: 'rect', kind, x: box[0], y: box[1], w: box[2], h: box[3], sw: defaults.thick };
      if (kind === 'highlight') Object.assign(base, { fill: toolColor.highlight, stroke: null, op: 0.4 });
      else if (kind === 'cover') Object.assign(base, { fill: toolColor.cover, stroke: null, op: 1 });
      else if (defaults.fill) Object.assign(base, { fill: toolColor.rect, stroke: null, op: 1 });
      else Object.assign(base, { fill: null, stroke: toolColor.rect, op: 1 });
      P(c).annots.push(base);
      commit(pre);
      drawAnnots(c);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
    mv(e);
  }

  function startPen(c, e, p0) {
    e.preventDefault();
    const pts = [p0];
    const ghost = h('div', { class: 'ann pen ghost' });
    c.overlay.append(ghost);
    const draw = () => {
      const a = { pts: pts.length > 1 ? pts : [p0, [p0[0] + 0.01, p0[1]]], color: toolColor.pen, sw: defaults.thick };
      ghost.style.left = ghost.style.top = '0';
      ghost.style.width = c.sheet.style.width;
      ghost.style.height = c.sheet.style.height;
      ghost.replaceChildren(penSvg(a.pts, a.color, a.sw, 0, 0, parseFloat(c.sheet.style.width) / zoom, parseFloat(c.sheet.style.height) / zoom));
    };
    const mv = (ev) => {
      const p = ptOf(c, ev);
      const last = pts[pts.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 1) {
        pts.push(p);
        draw();
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      ghost.remove();
      const pre = snap();
      const clean = pts.length > 1 ? pts.map((q) => [Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10]) : [p0, [p0[0] + 0.01, p0[1]]];
      P(c).annots.push({ id: ++seq, type: 'pen', pts: clean, color: toolColor.pen, sw: defaults.thick });
      commit(pre);
      drawAnnots(c);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
    draw();
  }

  function createText(c, pt, e) {
    e.preventDefault();
    const pre = snap();
    const a = { id: ++seq, type: 'text', x: pt[0], y: Math.max(0, pt[1] - defaults.size * 0.6), rot: 0, lh: 1.2, wrap: null, text: '', size: defaults.size, color: toolColor.text, font: defaults.font, bold: defaults.bold, italic: defaults.italic };
    P(c).annots.push(a);
    setTool('select');
    drawAnnots(c);
    select(c, a);
    startEdit(c, a, { pre, isNew: true, original: '' });
  }

  function startEdit(c, a, opts) {
    const box = elOf(c, a.id);
    const el = box && box.querySelector('.tx');
    if (!el) return;
    el.contentEditable = 'true';
    box.classList.add('editing');
    el.textContent = a.text;
    el.focus();
    const r = document.createRange();
    r.selectNodeContents(el);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
    const onPaste = (ev) => {
      ev.preventDefault();
      document.execCommand('insertText', false, (ev.clipboardData || window.clipboardData).getData('text'));
    };
    const onKey = (ev) => {
      if (ev.key === 'Escape') el.blur();
    };
    el.addEventListener('paste', onPaste);
    el.addEventListener('keydown', onKey);
    el.addEventListener('blur', () => {
      el.removeEventListener('paste', onPaste);
      el.removeEventListener('keydown', onKey);
      el.contentEditable = 'false';
      box.classList.remove('editing');
      const txt = el.innerText.replace(/\r/g, '').replace(/\n+$/, '');
      const pg = P(c);
      if (!pg) return;
      if (txt.trim() === '') {
        if (opts.cover) {
          pg.annots = pg.annots.filter((x) => x.id !== a.id);
          commit(opts.pre);
          sel = null;
          drawAnnots(c);
        } else if (opts.isNew) restore(opts.pre);
        else {
          pg.annots = pg.annots.filter((x) => x.id !== a.id);
          commit(opts.pre);
          sel = null;
          drawAnnots(c);
        }
      } else if (txt === opts.original) {
        if (opts.cover || opts.isNew) restore(opts.pre);
        else el.textContent = a.text;
      } else {
        a.text = txt;
        commit(opts.pre);
        el.textContent = txt;
      }
      syncProps();
    }, { once: true });
  }

  // ---------- ubah teks asli ----------
  async function textGroups(c) {
    const pg = P(c);
    const page = await pdfDoc.getPage(pg.src + 1);
    if (!textCache.has(pg.src)) textCache.set(pg.src, await page.getTextContent());
    const tc = textCache.get(pg.src);
    const vp = page.getViewport({ scale: 1, rotation: totalRot(pg) });
    const items = [];
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const t = pdfjs.Util.transform(vp.transform, it.transform);
      const size = Math.hypot(t[0], t[1]);
      if (!size || Math.abs(t[1]) > size * 0.2 || t[0] < 0) continue;
      const fam = ((tc.styles[it.fontName] || {}).fontFamily || '').toLowerCase();
      items.push({ x: t[4], base: t[5], size, w: it.width, str: it.str, font: /mono/.test(fam) ? 'Courier' : /serif/.test(fam) && !/sans/.test(fam) ? 'Times' : 'Helvetica' });
    }
    items.sort((a, b) => a.base - b.base || a.x - b.x);
    const lines = [];
    for (const it of items) {
      const line = lines.find((l) => Math.abs(l.base - it.base) < it.size * 0.35 && Math.abs(l.size - it.size) < it.size * 0.3);
      if (line) line.items.push(it);
      else lines.push({ base: it.base, size: it.size, items: [it] });
    }
    const segs = [];
    for (const l of lines) {
      l.items.sort((a, b) => a.x - b.x);
      let seg = null;
      for (const it of l.items) {
        if (seg && it.x - seg.end < it.size * 0.36) {
          const gap = it.x - seg.end;
          seg.text += (gap > it.size * 0.12 && !/s$/.test(seg.text) ? ' ' : '') + it.str;
          seg.end = it.x + it.w;
        } else {
          if (seg) segs.push(seg);
          seg = { x: it.x, end: it.x + it.w, base: l.base, size: it.size, text: it.str, font: it.font };
        }
      }
      if (seg) segs.push(seg);
    }
    // Baris bertumpuk dalam satu kolom (rata kiri, jarak baris wajar) = satu paragraf.
    segs.sort((a, b) => a.base - b.base || a.x - b.x);
    const blocks = [];
    for (const sg of segs) {
      const blk = blocks.find((b) => {
        const last = b.lines[b.lines.length - 1];
        const dy = sg.base - last.base;
        return dy > sg.size * 0.6 && dy <= Math.max(last.size, sg.size) * 1.45 && Math.abs(sg.size - last.size) < last.size * 0.15 && Math.abs(sg.x - b.x) < sg.size * 0.8 && sg.font === last.font;
      });
      if (blk) {
        blk.lines.push(sg);
        blk.x = Math.min(blk.x, sg.x);
      } else blocks.push({ x: sg.x, lines: [sg] });
    }
    return blocks.map((b) => {
      const first = b.lines[0];
      const last = b.lines[b.lines.length - 1];
      const end = Math.max(...b.lines.map((l) => l.end));
      const pitch = b.lines.length > 1 ? (last.base - first.base) / (b.lines.length - 1) : first.size * 1.2;
      return {
        x: b.x, w: end - b.x, base: first.base, size: first.size, font: first.font,
        text: b.lines.map((l) => l.text.trim()).join(' '),
        lh: Math.min(2, Math.max(1, Math.round((pitch / first.size) * 100) / 100)),
        top: first.base - first.size * 0.8,
        h: last.base + last.size * 0.22 - (first.base - first.size * 0.8),
        key: `${Math.round(b.x)}:${Math.round(first.base)}`,
      };
    });
  }

  async function refreshBoxes(c) {
    c.boxes.replaceChildren();
    const pg = P(c);
    if (tool !== 'edittext' || !pg || pg.src == null || !c.rendered) return;
    const token = c.token;
    const groups = await textGroups(c);
    if (token !== c.token || tool !== 'edittext') return;
    c.boxes.replaceChildren(
      ...groups
        .filter((g) => !pg.edited.includes(g.key))
        .map((g) =>
          h('button', {
            class: 'etbox', type: 'button', title: g.text, 'aria-label': 'Ubah teks: ' + g.text,
            style: `left:${g.x * zoom}px;top:${g.top * zoom}px;width:${g.w * zoom}px;height:${g.h * zoom}px`,
            onclick: () => editExisting(c, g),
          })
        )
    );
  }

  function pixel(c, x, y) {
    const cv = c.canvas;
    if (!c.rendered || cv.width < 4) return null;
    const k = cv.width / dims(P(c))[0];
    const ix = Math.max(0, Math.min(cv.width - 1, Math.round(x * k)));
    const iy = Math.max(0, Math.min(cv.height - 1, Math.round(y * k)));
    return cv.getContext('2d').getImageData(ix, iy, 1, 1).data;
  }
  function sampleBg(c, g) {
    const pts = [];
    for (const f of [0.25, 0.75]) {
      pts.push(pixel(c, g.x - 3, g.top + g.h * f), pixel(c, g.x + g.w + 3, g.top + g.h * f), pixel(c, g.x + g.w * f, g.top - 3), pixel(c, g.x + g.w * f, g.top + g.h + 3));
    }
    const ok = pts.filter(Boolean);
    if (!ok.length) return '#ffffff';
    const dist = (p, q) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]);
    let best = ok[0];
    let bestN = -1;
    for (const p of ok) {
      const n = ok.filter((q) => dist(p, q) < 40).length;
      if (n > bestN) { best = p; bestN = n; }
    }
    return toHex(best[0], best[1], best[2]);
  }
  function sampleFg(c, g, bg) {
    const cv = c.canvas;
    if (!c.rendered || cv.width < 4) return '#111111';
    const k = cv.width / dims(P(c))[0];
    const x = Math.max(0, Math.floor(g.x * k));
    const y = Math.max(0, Math.floor(g.top * k));
    const w = Math.min(cv.width - x, Math.ceil(g.w * k));
    const hh = Math.min(cv.height - y, Math.ceil(g.h * k));
    if (w < 1 || hh < 1) return '#111111';
    const d = cv.getContext('2d').getImageData(x, y, w, hh).data;
    const [br, bgc, bb] = hexRgb(bg);
    let best = null;
    let bestD = 0;
    for (let i = 0; i < d.length; i += 4) {
      const dd = Math.abs(d[i] - br) + Math.abs(d[i + 1] - bgc) + Math.abs(d[i + 2] - bb);
      if (dd > bestD) { bestD = dd; best = i; }
    }
    return best == null || bestD < 120 ? '#111111' : toHex(d[best], d[best + 1], d[best + 2]);
  }

  function editExisting(c, g) {
    const pg = P(c);
    const pre = snap();
    const bg = sampleBg(c, g);
    const fg = sampleFg(c, g, bg);
    pg.edited.push(g.key);
    pg.annots.push({ id: ++seq, type: 'rect', kind: 'cover', x: g.x - 1, y: g.top - 0.5, w: g.w + 2, h: g.h + 1, fill: bg, stroke: null, sw: 0, op: 1 });
    const t = { id: ++seq, type: 'text', x: g.x, y: 0, rot: 0, lh: g.lh, wrap: Math.ceil(g.w + 2), text: g.text, size: Math.round(g.size * 10) / 10, color: fg, font: g.font, bold: false, italic: false };
    t.y = g.base - baseOff(t);
    pg.annots.push(t);
    setTool('select');
    drawAnnots(c);
    select(c, t);
    startEdit(c, t, { pre, cover: true, original: g.text });
  }

  // ---------- gambar ----------
  const fileInput = h('input', { type: 'file', accept: 'image/*', class: 'sr-only', tabindex: '-1' });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0];
    fileInput.value = '';
    if (!f) return setTool('select');
    try {
      const r = await prepareImage(new Uint8Array(await f.arrayBuffer()), f.type);
      const blob = new Blob([r.bytes], { type: r.kind === 'png' ? 'image/png' : 'image/jpeg' });
      const bmp = await createImageBitmap(blob);
      const id = ++seq;
      images.set(id, { bytes: r.bytes, kind: r.kind, url: URL.createObjectURL(blob), w: bmp.width, h: bmp.height });
      bmp.close();
      pendingImage = id;
      noteApi.show([]);
      hint.textContent = 'Klik di halaman untuk menaruh gambar.';
    } catch (e) {
      noteApi.show([`${f.name}: ${e.message || 'gambar tidak bisa dibaca.'}`]);
      setTool('select');
    }
  });
  fileInput.addEventListener('cancel', () => setTool('select'));
  work.append(fileInput);

  function placeImage(c, pt, e) {
    e.preventDefault();
    const im = images.get(pendingImage);
    if (!im) {
      fileInput.click();
      return;
    }
    const pg = P(c);
    const [pw] = dims(pg);
    const w = Math.min(pw * 0.5, im.w * 0.75);
    const hh = (w * im.h) / im.w;
    const pre = snap();
    const a = { id: ++seq, type: 'image', imgId: pendingImage, x: Math.max(0, pt[0] - w / 2), y: Math.max(0, pt[1] - hh / 2), w, h: hh, rot: 0 };
    pg.annots.push(a);
    commit(pre);
    pendingImage = null;
    setTool('select');
    drawAnnots(c);
    select(c, a);
  }

  // ---------- operasi halaman ----------
  function pageOp(id, op) {
    const i = pages.findIndex((p) => p.id === id);
    if (i < 0) return;
    const pre = snap();
    const pg = pages[i];
    if (op === 'up' && i > 0) [pages[i - 1], pages[i]] = [pages[i], pages[i - 1]];
    else if (op === 'down' && i < pages.length - 1) [pages[i + 1], pages[i]] = [pages[i], pages[i + 1]];
    else if (op === 'del') {
      if (pages.length < 2) return;
      if (pg.annots.length && !confirm(`Halaman ${i + 1} punya ${pg.annots.length} objek hasil edit. Hapus halaman ini?`)) return;
      pages.splice(i, 1);
    } else if (op === 'blank') {
      const [w, hh] = dims(pg);
      pages.splice(i + 1, 0, { id: ++seq, src: null, base: 0, rot: 0, view: [0, 0, w, hh], annots: [], edited: [] });
    } else if (op === 'cw' || op === 'ccw') rotatePage(pg, op === 'cw' ? 1 : -1);
    else return;
    sel = null;
    commit(pre);
    buildAll();
    syncProps();
  }

  function rotatePage(pg, dir) {
    const [w, hh] = dims(pg);
    const map = dir > 0 ? (x, y) => [hh - y, x] : (x, y) => [y, w - x];
    for (const a of pg.annots) {
      if (a.type === 'rect') {
        const p = map(a.x, a.y);
        const q = map(a.x + a.w, a.y + a.h);
        a.x = Math.min(p[0], q[0]);
        a.y = Math.min(p[1], q[1]);
        a.w = Math.abs(p[0] - q[0]);
        a.h = Math.abs(p[1] - q[1]);
      } else if (a.type === 'pen') a.pts = a.pts.map((q) => map(q[0], q[1]));
      else {
        [a.x, a.y] = map(a.x, a.y);
        a.rot = (((a.rot || 0) + dir * 90) % 360 + 360) % 360;
      }
    }
    pg.rot = ((pg.rot + dir * 90) % 360 + 360) % 360;
  }

  // ---------- alat & properti ----------
  function setTool(t) {
    blurEditing();
    tool = t;
    for (const [k, b] of toolBtns) b.setAttribute('aria-pressed', String(k === t));
    work.className = `ed tool-${t}`;
    if (t !== 'select') select(null, null);
    if (t === 'image') {
      if (!pendingImage) fileInput.click();
    } else pendingImage = null;
    hint.textContent = HINTS[t];
    hint.title = HINTS[t];
    syncProps();
    for (const c of cards.values()) refreshBoxes(c);
  }

  function syncProps() {
    const a = selAnnot();
    const kind = a ? (a.type === 'rect' ? a.kind || 'rect' : a.type) : tool;
    const show = { color: false, size: false, font: false, style: false, fill: false };
    if (kind === 'text') Object.assign(show, { color: true, size: true, font: true, style: true });
    else if (kind === 'pen') Object.assign(show, { color: true, size: true });
    else if (kind === 'rect') Object.assign(show, { color: true, size: true, fill: true });
    else if (kind === 'highlight' || kind === 'cover') show.color = true;
    propColor.hidden = !show.color;
    sizeLabel.hidden = !show.size;
    propFont.hidden = !show.font;
    propStyle.hidden = !show.style;
    propFill.hidden = !show.fill;
    props.hidden = !Object.values(show).some(Boolean);
    sizeLabel.firstChild.textContent = kind === 'text' ? 'Ukuran' : 'Tebal';
    if (kind === 'text') {
      colorIn.value = a ? a.color : toolColor.text;
      sizeIn.value = a ? a.size : defaults.size;
      fontSel.value = a ? a.font : defaults.font;
      boldCb.checked = a ? a.bold : defaults.bold;
      italicCb.checked = a ? a.italic : defaults.italic;
    } else if (kind === 'pen') {
      colorIn.value = a ? a.color : toolColor.pen;
      sizeIn.value = a ? a.sw : defaults.thick;
    } else if (kind === 'rect') {
      colorIn.value = a ? a.fill || a.stroke : toolColor.rect;
      sizeIn.value = a ? a.sw || defaults.thick : defaults.thick;
      fillSel.value = (a ? !!a.fill : defaults.fill) ? 'fill' : 'line';
    } else if (kind === 'highlight' || kind === 'cover') colorIn.value = a ? a.fill : toolColor[kind];
  }

  function onProp() {
    const a = selAnnot();
    const kind = a ? (a.type === 'rect' ? a.kind || 'rect' : a.type) : tool;
    const color = colorIn.value;
    const size = Math.max(1, Math.min(200, +sizeIn.value || 1));
    if (a && !propSnap) propSnap = snap();
    if (kind === 'text') {
      if (a) Object.assign(a, { color, size, font: fontSel.value, bold: boldCb.checked, italic: italicCb.checked });
      else Object.assign(defaults, { size, font: fontSel.value, bold: boldCb.checked, italic: italicCb.checked });
      toolColor.text = a ? toolColor.text : color;
    } else if (kind === 'pen') {
      if (a) Object.assign(a, { color, sw: size });
      else { toolColor.pen = color; defaults.thick = size; }
    } else if (kind === 'rect') {
      const fill = fillSel.value === 'fill';
      if (a) Object.assign(a, { fill: fill ? color : null, stroke: fill ? null : color, sw: size });
      else { toolColor.rect = color; defaults.thick = size; defaults.fill = fill; }
    } else if (kind === 'highlight' || kind === 'cover') {
      if (a) a.fill = color;
      else toolColor[kind] = color;
    }
    if (a) {
      const c = cards.get(sel.pg);
      const el = c && elOf(c, a.id);
      if (el) styleEl(el, a);
    }
  }
  for (const el of [colorIn, sizeIn, fontSel, boldCb, italicCb, fillSel]) {
    el.addEventListener('input', onProp);
    el.addEventListener('change', () => {
      onProp();
      if (propSnap) {
        commit(propSnap);
        propSnap = null;
      }
      syncProps();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (work.hidden || root.hidden) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName))) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
    } else if (e.key === 'Escape') select(null, null);
    else if (sel && (e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault();
      const pg = pages.find((p) => p.id === sel.pg);
      const pre = snap();
      pg.annots = pg.annots.filter((a) => a.id !== sel.id);
      commit(pre);
      const c = cards.get(pg.id);
      sel = null;
      drawAnnots(c);
      syncProps();
    } else if (sel && e.key.startsWith('Arrow')) {
      const a = selAnnot();
      if (!a) return;
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      const pre = snap();
      if (a.type === 'pen') a.pts = a.pts.map((q) => [q[0] + dx, q[1] + dy]);
      else { a.x += dx; a.y += dy; }
      commit(pre);
      const c = cards.get(sel.pg);
      styleEl(elOf(c, a.id), a);
    }
  });

  // ---------- simpan ----------
  async function build(onStatus) {
    await libs.pdf();
    const { PDFDocument, StandardFonts, rgb, degrees, LineCapStyle } = PDFLib;
    const doc = await PDFDocument.load(srcBytes, { updateMetadata: false });
    const used = pages.filter((p) => p.src != null).map((p) => p.src);
    const blankSize = (pg) => dims({ ...pg, base: 0, rot: 0 });
    let target = doc;
    let finals = [];
    if (used.length < srcCount) {
      target = await PDFDocument.create();
      const copied = await target.copyPages(doc, used);
      let k = 0;
      for (const pg of pages) finals.push(pg.src != null ? target.addPage(copied[k++]) : target.addPage(blankSize(pg)));
    } else if (pages.every((p, i) => p.src === i)) {
      finals = doc.getPages();
    } else {
      const orig = doc.getPages();
      for (let i = orig.length - 1; i >= 0; i--) doc.removePage(i);
      for (const pg of pages) finals.push(pg.src != null ? doc.addPage(orig[pg.src]) : doc.addPage(blankSize(pg)));
    }

    const fonts = new Map();
    const fontFor = async (a) => {
      const name = STD[a.font][a.bold && a.italic ? 3 : a.bold ? 1 : a.italic ? 2 : 0];
      if (!fonts.has(name)) fonts.set(name, await target.embedFont(StandardFonts[name]));
      return fonts.get(name);
    };
    const embedded = new Map();
    let lossy = 0;
    const clean = (font, s) => {
      let out = '';
      for (const ch of s) {
        if (ch === '\t') { out += '    '; continue; }
        try { font.encodeText(ch); out += ch; } catch (e) { out += '?'; lossy++; }
      }
      return out;
    };
    const color = (s) => { const [r, g, b] = hexRgb(s); return rgb(r / 255, g / 255, b / 255); };

    let count = 0;
    for (let i = 0; i < pages.length; i++) {
      const pg = pages[i];
      const p = finals[i];
      onStatus(`Menulis halaman ${i + 1}/${pages.length}`);
      const R = totalRot(pg);
      const [x0, y0, x1, y1] = pg.view;
      const w = x1 - x0;
      const hh = y1 - y0;
      const F = (dx, dy) => (R === 0 ? [x0 + dx, y0 + hh - dy] : R === 90 ? [x0 + dy, y0 + dx] : R === 180 ? [x0 + w - dx, y0 + dy] : [x0 + w - dy, y0 + hh - dx]);
      p.setRotation(degrees(R));
      for (const a of pg.annots) {
        count++;
        if (a.type === 'rect') {
          const A = F(a.x, a.y);
          const B = F(a.x + a.w, a.y + a.h);
          const opt = { x: Math.min(A[0], B[0]), y: Math.min(A[1], B[1]), width: Math.abs(A[0] - B[0]), height: Math.abs(A[1] - B[1]), opacity: a.op, borderOpacity: a.op };
          if (a.fill) opt.color = color(a.fill);
          if (a.stroke) { opt.borderColor = color(a.stroke); opt.borderWidth = a.sw; }
          p.drawRectangle(opt);
        } else if (a.type === 'pen') {
          const pts = a.pts.map((q) => F(q[0], q[1]));
          for (let k = 1; k < pts.length; k++) {
            p.drawLine({ start: { x: pts[k - 1][0], y: pts[k - 1][1] }, end: { x: pts[k][0], y: pts[k][1] }, thickness: a.sw, color: color(a.color), lineCap: LineCapStyle.Round });
          }
        } else {
          const t = rad(a.rot || 0);
          const u = [Math.cos(t), Math.sin(t)];
          const v = [-Math.sin(t), Math.cos(t)];
          const place = (off) => {
            const o = [a.x + v[0] * off, a.y + v[1] * off];
            const P0 = F(o[0], o[1]);
            const Q = F(o[0] + u[0], o[1] + u[1]);
            return { x: P0[0], y: P0[1], ang: (Math.atan2(Q[1] - P0[1], Q[0] - P0[0]) * 180) / Math.PI };
          };
          if (a.type === 'image') {
            const im = images.get(a.imgId);
            if (!embedded.has(a.imgId)) embedded.set(a.imgId, im.kind === 'png' ? await target.embedPng(im.bytes) : await target.embedJpg(im.bytes));
            const q = place(a.h);
            p.drawImage(embedded.get(a.imgId), { x: q.x, y: q.y, width: a.w, height: a.h, rotate: degrees(q.ang) });
          } else {
            const font = await fontFor(a);
            const lines = a.text.split('\n').flatMap((par) => wrapPar(font, clean(font, par), a.size, a.wrap));
            for (let k = 0; k < lines.length; k++) {
              if (!lines[k].trim()) continue;
              const q = place(baseOff(a) + k * (a.lh || 1.2) * a.size);
              p.drawText(lines[k], { x: q.x, y: q.y, size: a.size, font, color: color(a.color), rotate: degrees(q.ang) });
            }
          }
        }
      }
    }
    onStatus('Menyimpan…');
    return { bytes: await target.save({ useObjectStreams: true }), lossy, count };
  }

  let saving = false;
  async function exportNow() {
    if (saving || !pages.length) return;
    saving = true;
    saveBtn.disabled = saveBtn2.disabled = true;
    results.clear();
    noteApi.show([]);
    const t0 = performance.now();
    try {
      let { bytes, lossy, count } = await build((m) => prog.set(null, m));
      if (flatten.checked) {
        bytes = await rasterizePages(bytes, fileName, { dpi: 150, q: 0.8 }, (m) => prog.set(null, m));
      }
      const name = pdfName(nameIn.value, 'dokumen_edit');
      results.show([{ name, blob: new Blob([bytes], { type: 'application/pdf' }) }],
        `Selesai: ${pages.length} halaman, ${count} objek, ${((performance.now() - t0) / 1000).toFixed(1)} dtk`);
      dirty = false;
      const warn = [];
      if (lossy) warn.push(`${lossy} karakter di luar font standar PDF (mis. emoji, CJK) diganti "?".`);
      noteApi.show(warn, true);
      resBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (e) {
      noteApi.show([e.message || String(e)]);
      console.error(e);
    } finally {
      prog.done('');
      saving = false;
      saveBtn.disabled = saveBtn2.disabled = false;
    }
  }
}
