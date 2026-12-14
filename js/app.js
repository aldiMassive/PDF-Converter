import { detect, convertToPdf, KIND_LABEL, baseName } from './convert.js';
import { shrinkPdf } from './shrink.js';

// ---------- util ----------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((x) => x != null && x !== false));
  return el;
}

const fmtBytes = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
const fmtTime = (ms) => (ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(1) + ' dtk');
const plural = (n, word) => `${n} ${word}`;
const pdfName = (s, fallback) => {
  const clean = (s || '').replace(/[\\/:*?"<>|]+/g, '').trim() || fallback;
  return /\.pdf$/i.test(clean) ? clean : clean + '.pdf';
};
const bufOf = (u8) => (u8.byteOffset === 0 && u8.byteLength === u8.buffer.byteLength ? u8.buffer : u8.slice().buffer);

// Hindari browser membuka file yang salah-jatuh di luar dropzone.
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

// ---------- worker ----------
let worker;
let seq = 0;
const pending = new Map();
function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('./worker.js', import.meta.url));
    worker.onmessage = (e) => {
      const { id, result, error, progress } = e.data;
      const p = pending.get(id);
      if (!p) return;
      if (progress) return p.onProgress && p.onProgress(progress);
      pending.delete(id);
      if (error) p.reject(new Error(error));
      else p.resolve(result);
    };
    worker.onerror = () => {
      for (const p of pending.values()) p.reject(new Error('Worker gagal dijalankan.'));
      pending.clear();
      worker = null;
    };
  }
  return worker;
}
function call(type, payload, { transfer = [], onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject, onProgress });
    getWorker().postMessage({ id, type, payload }, transfer);
  });
}

// ---------- komponen ----------
function dropzone({ multiple, title, hint, onFiles }) {
  const input = h('input', { type: 'file', multiple, class: 'sr-only' });
  const el = h('label', { class: 'drop' }, h('span', { class: 'drop-title' }, title), h('span', { class: 'drop-hint' }, hint), input);
  input.addEventListener('change', () => {
    onFiles([...input.files]);
    input.value = '';
  });
  for (const t of ['dragenter', 'dragover']) {
    el.addEventListener(t, (e) => { e.preventDefault(); el.classList.add('over'); });
  }
  for (const t of ['dragleave', 'drop']) el.addEventListener(t, () => el.classList.remove('over'));
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    const files = [...e.dataTransfer.files];
    if (files.length) onFiles(multiple ? files : files.slice(0, 1));
  });
  return el;
}

function progressBar() {
  const bar = h('progress', { max: 1, value: 0, hidden: true });
  const text = h('div', { class: 'status', role: 'status', 'aria-live': 'polite' });
  return {
    el: h('div', {}, bar, text),
    set(value, label) {
      bar.hidden = value == null;
      if (value != null) bar.value = value;
      text.textContent = label || '';
    },
    done(label) { bar.hidden = true; text.textContent = label || ''; },
  };
}

function notes(container) {
  return {
    show(list, warn) {
      container.replaceChildren();
      container.hidden = !list.length;
      container.className = 'notes' + (warn ? ' warn' : '');
      for (const m of list) container.append(h('li', {}, m));
    },
  };
}

function triggerDownload(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Daftar hasil + tombol unduh. outs: [{ name, blob }]
function resultsView(container) {
  let urls = [];
  const clear = () => {
    urls.forEach((u) => URL.revokeObjectURL(u));
    urls = [];
    container.replaceChildren();
    container.hidden = true;
  };
  const show = (outs, summary) => {
    clear();
    container.hidden = false;
    const head = h('div', { class: 'results-head' }, h('b', {}, summary));
    if (outs.length > 1) {
      const zipBtn = h('button', { class: 'btn', type: 'button' }, 'Unduh semua (.zip)');
      zipBtn.addEventListener('click', async () => {
        zipBtn.disabled = true;
        zipBtn.textContent = 'Menyiapkan zip…';
        try {
          const files = [];
          const seen = new Map();
          for (const o of outs) {
            let name = o.name;
            const n = (seen.get(name) || 0) + 1;
            seen.set(name, n);
            if (n > 1) name = name.replace(/(\.pdf)?$/i, ` (${n})$1`);
            files.push({ name, bytes: await o.blob.arrayBuffer() });
          }
          const zip = await call('zip', { files }, { transfer: files.map((f) => f.bytes) });
          triggerDownload(new Blob([zip], { type: 'application/zip' }), 'hasil-pdf.zip');
        } finally {
          zipBtn.disabled = false;
          zipBtn.textContent = 'Unduh semua (.zip)';
        }
      });
      head.append(zipBtn);
    }
    container.append(head);
    for (const o of outs) {
      const url = URL.createObjectURL(o.blob);
      urls.push(url);
      container.append(
        h('div', { class: 'result' },
          h('span', { class: 'name', title: o.name }, o.name),
          o.note ? h('span', { class: 'meta' }, o.note) : null,
          h('span', { class: 'size' }, fmtBytes(o.blob.size)),
          h('a', { class: 'view', href: url, target: '_blank', rel: 'noopener' }, 'Lihat'),
          h('a', { class: 'btn small', href: url, download: o.name }, 'Unduh')
        )
      );
    }
    if (outs.length === 1) container.querySelector('.btn.small').classList.remove('small');
  };
  container.hidden = true;
  return { show, clear };
}

function pageOptions({ forMerge } = {}) {
  const size = h('select', { id: 'size-' + (forMerge ? 'm' : 'c') },
    h('option', { value: 'A4' }, 'A4'),
    h('option', { value: 'Letter' }, 'Letter'),
    h('option', { value: 'fit' }, 'Sesuai gambar (khusus gambar)'));
  const margin = h('select', {},
    h('option', { value: 'normal' }, 'Normal'),
    h('option', { value: 'narrow' }, 'Sempit'),
    h('option', { value: 'none' }, 'Tanpa (gambar)'));
  const el = h('div', { class: 'options' },
    h('label', { class: 'field' }, 'Ukuran halaman', size),
    h('label', { class: 'field' }, 'Margin', margin));
  return { el, get: () => ({ size: size.value, margin: margin.value }) };
}

function moveItem(arr, from, to) {
  if (to < 0 || to >= arr.length || from === to) return;
  arr.splice(to, 0, arr.splice(from, 1)[0]);
}

// ---------- alat: gabung ----------
function mergeTool(root) {
  let items = [];
  let uid = 0;
  let busy = false;
  let dragId = null;

  const noteBox = h('ul', { class: 'notes', hidden: true });
  const noteApi = notes(noteBox);
  const list = h('ol', { class: 'files', hidden: true });
  const opts = pageOptions({ forMerge: true });
  const optsWrap = h('div', { hidden: true }, h('p', { class: 'hint' }, 'Pengaturan untuk file non-PDF yang ikut digabung:'), opts.el);
  const nameInput = h('input', { type: 'text', value: 'gabungan.pdf', spellcheck: 'false', autocomplete: 'off' });
  const nameField = h('label', { class: 'field grow' }, 'Nama file hasil', nameInput);
  const runBtn = h('button', { class: 'btn', type: 'button' }, 'Gabungkan');
  const clearBtn = h('button', { class: 'btn secondary', type: 'button' }, 'Kosongkan');
  const hint = h('p', { class: 'hint' });
  const prog = progressBar();
  const resBox = h('div', { class: 'results' });
  const results = resultsView(resBox);
  const actions = h('div', { class: 'actions' }, runBtn, clearBtn);
  const controls = h('div', { hidden: true, style: 'display:grid;gap:16px' }, optsWrap, h('div', { class: 'options' }, nameField), hint, actions);

  const dz = dropzone({
    multiple: true,
    title: 'Pilih file atau tarik ke sini',
    hint: 'PDF, gambar, Word, Excel, CSV, HTML, Markdown, teks. Urutan bisa diatur setelah ditambahkan.',
    onFiles: addFiles,
  });
  root.append(dz, noteBox, list, controls, prog.el, resBox);

  async function addFiles(files) {
    if (busy) return;
    const rejected = [];
    for (const f of files) {
      const d = await detect(f);
      if (d.error) { rejected.push(`${f.name}: ${d.error}`); continue; }
      const item = { id: ++uid, file: f, kind: d.kind, pages: null, error: null };
      items.push(item);
      if (d.kind === 'pdf') countPages(item);
    }
    noteApi.show(rejected);
    render();
  }

  async function countPages(item) {
    try {
      const ab = await item.file.arrayBuffer();
      item.pages = await call('count', { bytes: ab, name: item.file.name }, { transfer: [ab] });
    } catch (e) {
      item.error = e.message;
    }
    render();
  }

  function render() {
    list.hidden = controls.hidden = !items.length;
    list.replaceChildren(
      ...items.map((it, i) => {
        const meta = h('span', { class: 'meta' },
          h('span', { class: 'tag' }, KIND_LABEL[it.kind] || it.kind),
          fmtBytes(it.file.size),
          it.pages ? ` · ${plural(it.pages, 'halaman')}` : '',
          it.error ? h('span', { class: 'err' }, ' · ' + it.error) : null);
        const li = h('li', { class: 'file', draggable: busy ? false : 'true', 'data-id': it.id },
          h('span', { class: 'idx' }, i + 1),
          h('span', { class: 'name', title: it.file.name }, it.file.name),
          h('span', { class: 'row-actions' },
            h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Naikkan ${it.file.name}`, disabled: busy || i === 0, onclick: () => { moveItem(items, i, i - 1); render(); } }, '↑'),
            h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Turunkan ${it.file.name}`, disabled: busy || i === items.length - 1, onclick: () => { moveItem(items, i, i + 1); render(); } }, '↓'),
            h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Hapus ${it.file.name}`, disabled: busy, onclick: () => { items = items.filter((x) => x !== it); render(); } }, '×')),
          meta);
        li.addEventListener('dragstart', (e) => { dragId = it.id; li.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); });
        li.addEventListener('dragend', () => { dragId = null; render(); });
        li.addEventListener('dragover', (e) => { if (dragId != null) { e.preventDefault(); li.classList.add('drop-before'); } });
        li.addEventListener('dragleave', () => li.classList.remove('drop-before'));
        li.addEventListener('drop', (e) => {
          if (dragId == null) return;
          e.preventDefault();
          e.stopPropagation();
          const from = items.findIndex((x) => x.id === dragId);
          moveItem(items, from, i);
          dragId = null;
          render();
        });
        return li;
      })
    );
    optsWrap.hidden = !items.some((x) => x.kind !== 'pdf');
    const bad = items.some((x) => x.error);
    runBtn.disabled = busy || items.length < 2 || bad;
    clearBtn.disabled = busy;
    hint.textContent = items.length < 2 ? 'Tambahkan minimal 2 file.' : bad ? 'Hapus file yang bermasalah untuk melanjutkan.' : '';
  }

  clearBtn.addEventListener('click', () => { items = []; noteApi.show([]); results.clear(); prog.done(''); render(); });

  runBtn.addEventListener('click', async () => {
    busy = true;
    results.clear();
    noteApi.show([]);
    render();
    const t0 = performance.now();
    const warnings = [];
    try {
      const files = [];
      const o = opts.get();
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        prog.set(i / (items.length + 1), `Menyiapkan ${i + 1}/${items.length}: ${it.file.name}`);
        let ab;
        if (it.kind === 'pdf') ab = await it.file.arrayBuffer();
        else {
          let r;
          try {
            r = await convertToPdf(it.file, it.kind, o, (m) => prog.set(i / (items.length + 1), `${it.file.name}: ${m}`));
          } catch (err) {
            throw new Error(`${it.file.name}: ${err.message || err}`);
          }
          r.warnings.forEach((w) => warnings.push(`${it.file.name}: ${w}`));
          ab = bufOf(r.bytes);
        }
        files.push({ name: it.file.name, bytes: ab });
      }
      const res = await call('merge', { files }, {
        transfer: files.map((f) => f.bytes),
        onProgress: (p) => prog.set((files.length + p.done / Math.max(1, p.total)) / (files.length + 1), p.label ? `Menggabungkan: ${p.label}` : 'Menyimpan…'),
      });
      const blob = new Blob([res.bytes], { type: 'application/pdf' });
      results.show([{ name: pdfName(nameInput.value, 'gabungan.pdf'), blob }], `Selesai: ${plural(files.length, 'file')}, ${plural(res.pages, 'halaman')}, ${fmtTime(performance.now() - t0)}`);
      prog.done('');
      noteApi.show(warnings, true);
    } catch (e) {
      prog.done('');
      noteApi.show([e.message || String(e)]);
    } finally {
      busy = false;
      render();
    }
  });
}

// ---------- alat: pisah ----------
function parseRanges(str, total) {
  const tokens = str.split(/[,;\s]+/).filter(Boolean);
  if (!tokens.length) return { error: 'Isi rentang halaman, contoh: 1-3, 5, 8-' };
  const groups = [];
  for (const t of tokens) {
    const m = /^(\d*)-(\d*)$/.exec(t) || /^(\d+)$/.exec(t);
    if (!m) return { error: `Format "${t}" tidak dikenali. Contoh: 1-3, 5, 8-` };
    let a;
    let b;
    if (m.length === 2) a = b = +m[1];
    else { a = m[1] ? +m[1] : 1; b = m[2] ? +m[2] : total; }
    if (a < 1 || b > total || a > b) return { error: `"${t}" di luar rentang 1–${total}.` };
    const idx = [];
    for (let p = a; p <= b; p++) idx.push(p - 1);
    groups.push({ idx, label: a === b ? `${a}` : `${a}-${b}` });
  }
  return { groups };
}

function splitTool(root) {
  let file = null;
  let pages = 0;
  let busy = false;

  const noteBox = h('ul', { class: 'notes', hidden: true });
  const noteApi = notes(noteBox);
  const dz = dropzone({ multiple: false, title: 'Pilih PDF atau tarik ke sini', hint: 'Satu file PDF.', onFiles: load });
  const info = h('div', { class: 'files', style: 'display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 0', hidden: true });

  const modeRange = h('input', { type: 'radio', name: 'split-mode', value: 'range', checked: true });
  const modeEvery = h('input', { type: 'radio', name: 'split-mode', value: 'every' });
  const modeEach = h('input', { type: 'radio', name: 'split-mode', value: 'each' });
  const rangeInput = h('input', { type: 'text', value: '', placeholder: '1-3, 5, 8-', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Rentang halaman' });
  const perRange = h('input', { type: 'checkbox' });
  const everyInput = h('input', { type: 'number', min: 1, value: 1, 'aria-label': 'Jumlah halaman per file' });
  const summary = h('p', { class: 'hint', 'aria-live': 'polite' });
  const runBtn = h('button', { class: 'btn', type: 'button' }, 'Pisahkan');
  const prog = progressBar();
  const resBox = h('div', { class: 'results' });
  const results = resultsView(resBox);

  const controls = h('div', { hidden: true, style: 'display:grid;gap:16px' },
    h('fieldset', { class: 'choice' },
      h('legend', {}, 'Cara memisahkan'),
      h('label', {}, modeRange, 'Ambil halaman tertentu'),
      h('div', { class: 'sub' }, rangeInput, h('label', { class: 'check' }, perRange, 'Tiap rentang jadi file sendiri')),
      h('label', {}, modeEvery, 'Bagi per'),
      h('div', { class: 'sub' }, everyInput, 'halaman per file'),
      h('label', {}, modeEach, 'Satu file untuk setiap halaman')),
    summary,
    h('div', { class: 'actions' }, runBtn));
  root.append(dz, noteBox, info, controls, prog.el, resBox);

  async function load([f]) {
    if (!f || busy) return;
    const d = await detect(f);
    if (d.kind !== 'pdf') { noteApi.show([`${f.name}: bukan file PDF.`]); return; }
    noteApi.show([]);
    results.clear();
    prog.set(null, 'Membaca PDF…');
    try {
      const ab = await f.arrayBuffer();
      pages = await call('count', { bytes: ab, name: f.name }, { transfer: [ab] });
      file = f;
      prog.done('');
      info.replaceChildren(
        h('span', {}, h('span', { class: 'name', title: f.name }, f.name), h('span', { class: 'meta' }, ` · ${fmtBytes(f.size)} · ${plural(pages, 'halaman')}`)),
        h('button', { class: 'btn secondary small', type: 'button', onclick: () => { file = null; info.hidden = controls.hidden = true; dz.hidden = false; results.clear(); } }, 'Ganti'));
      info.hidden = controls.hidden = false;
      dz.hidden = true;
      rangeInput.value = `1-${pages}`;
      everyInput.max = pages;
      update();
    } catch (e) {
      prog.done('');
      noteApi.show([e.message]);
    }
  }

  function plan() {
    const mode = root.querySelector('input[name="split-mode"]:checked').value;
    const base = baseName(file.name);
    const w = String(pages).length;
    const pad = (n) => String(n).padStart(w, '0');
    if (mode === 'each') {
      return { outs: Array.from({ length: pages }, (_, i) => ({ idx: [i], name: `${base}_hal-${pad(i + 1)}.pdf` })) };
    }
    if (mode === 'every') {
      const n = Math.floor(+everyInput.value);
      if (!(n >= 1)) return { error: 'Jumlah halaman per file minimal 1.' };
      const outs = [];
      for (let s = 0; s < pages; s += n) {
        const e = Math.min(pages, s + n);
        outs.push({ idx: Array.from({ length: e - s }, (_, k) => s + k), name: `${base}_hal-${pad(s + 1)}-${pad(e)}.pdf` });
      }
      return { outs };
    }
    const r = parseRanges(rangeInput.value, pages);
    if (r.error) return { error: r.error };
    if (perRange.checked) return { outs: r.groups.map((g) => ({ idx: g.idx, name: `${base}_hal-${g.label}.pdf` })) };
    return { outs: [{ idx: r.groups.flatMap((g) => g.idx), name: `${base}_dipilih.pdf` }] };
  }

  function update() {
    if (!file) return;
    const p = plan();
    runBtn.disabled = busy || !!p.error;
    summary.className = 'hint' + (p.error ? ' err' : '');
    summary.textContent = p.error || (p.outs.length === 1 ? `Hasil: 1 file, ${plural(p.outs[0].idx.length, 'halaman')}.` : `Hasil: ${plural(p.outs.length, 'file')} (diunduh sebagai ZIP bila banyak).`);
  }
  controls.addEventListener('input', update);
  controls.addEventListener('change', update);

  runBtn.addEventListener('click', async () => {
    const p = plan();
    if (p.error) return;
    busy = true;
    runBtn.disabled = true;
    results.clear();
    noteApi.show([]);
    const t0 = performance.now();
    try {
      const ab = await file.arrayBuffer();
      const out = await call('split', { bytes: ab, name: file.name, groups: p.outs.map((o) => o.idx) }, {
        transfer: [ab],
        onProgress: (pr) => prog.set(pr.done / Math.max(1, pr.total), `Memisahkan ${pr.done}/${pr.total}…`),
      });
      const blobs = out.map((b, i) => ({ name: p.outs[i].name, blob: new Blob([b], { type: 'application/pdf' }) }));
      results.show(blobs, `Selesai: ${plural(blobs.length, 'file')}, ${fmtTime(performance.now() - t0)}`);
      prog.done('');
    } catch (e) {
      prog.done('');
      noteApi.show([e.message || String(e)]);
    } finally {
      busy = false;
      update();
    }
  });
}

// ---------- alat: konversi ----------
function convertTool(root) {
  let items = [];
  let uid = 0;
  let busy = false;

  const noteBox = h('ul', { class: 'notes', hidden: true });
  const noteApi = notes(noteBox);
  const list = h('ol', { class: 'files', hidden: true });
  const opts = pageOptions();
  const runBtn = h('button', { class: 'btn', type: 'button' }, 'Konversi ke PDF');
  const clearBtn = h('button', { class: 'btn secondary', type: 'button' }, 'Kosongkan');
  const prog = progressBar();
  const resBox = h('div', { class: 'results' });
  const results = resultsView(resBox);
  const controls = h('div', { hidden: true, style: 'display:grid;gap:16px' }, opts.el, h('div', { class: 'actions' }, runBtn, clearBtn));

  const dz = dropzone({
    multiple: true,
    title: 'Pilih file atau tarik ke sini',
    hint: 'Gambar, Word (.docx), Excel, CSV, HTML, Markdown, teks. Tiap file menjadi satu PDF.',
    onFiles: addFiles,
  });
  root.append(dz, noteBox, list, controls, prog.el, resBox);

  async function addFiles(files) {
    if (busy) return;
    const rejected = [];
    for (const f of files) {
      const d = await detect(f);
      if (d.error) rejected.push(`${f.name}: ${d.error}`);
      else if (d.kind === 'pdf') rejected.push(`${f.name}: sudah berupa PDF. Pakai tab Gabung atau Pisah.`);
      else items.push({ id: ++uid, file: f, kind: d.kind, status: '', failed: false });
    }
    noteApi.show(rejected);
    results.clear();
    render();
  }

  function render() {
    list.hidden = controls.hidden = !items.length;
    list.replaceChildren(
      ...items.map((it, i) =>
        h('li', { class: 'file' },
          h('span', { class: 'idx' }, i + 1),
          h('span', { class: 'name', title: it.file.name }, it.file.name),
          h('span', { class: 'row-actions' },
            h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Hapus ${it.file.name}`, disabled: busy, onclick: () => { items = items.filter((x) => x !== it); render(); } }, '×')),
          h('span', { class: 'meta' },
            h('span', { class: 'tag' }, KIND_LABEL[it.kind]),
            fmtBytes(it.file.size),
            it.status ? h('span', { class: it.failed ? 'err' : '' }, ' · ' + it.status) : null))
      )
    );
    runBtn.disabled = busy || !items.length;
    clearBtn.disabled = busy;
  }

  clearBtn.addEventListener('click', () => { items = []; noteApi.show([]); results.clear(); prog.done(''); render(); });

  runBtn.addEventListener('click', async () => {
    busy = true;
    results.clear();
    noteApi.show([]);
    items.forEach((it) => { it.status = ''; it.failed = false; });
    render();
    const t0 = performance.now();
    const outs = [];
    const warnings = [];
    const used = new Set();
    const o = opts.get();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      it.status = 'memproses…';
      render();
      prog.set(i / items.length, `Mengonversi ${i + 1}/${items.length}`);
      await new Promise((r) => setTimeout(r)); // beri kesempatan UI menggambar ulang
      try {
        const r = await convertToPdf(it.file, it.kind, o, (m) => { it.status = m; render(); });
        let name = pdfName(baseName(it.file.name), 'dokumen');
        for (let n = 2; used.has(name); n++) name = pdfName(baseName(it.file.name) + ` (${n})`, 'dokumen');
        used.add(name);
        outs.push({ name, blob: new Blob([r.bytes], { type: 'application/pdf' }) });
        it.status = 'selesai';
        r.warnings.forEach((w) => warnings.push(`${it.file.name}: ${w}`));
      } catch (e) {
        it.failed = true;
        it.status = 'gagal';
        warnings.push(`${it.file.name}: ${e.message || e}`);
        console.error(e);
      }
    }
    prog.done('');
    if (outs.length) results.show(outs, `Selesai: ${plural(outs.length, 'file')} dari ${items.length}, ${fmtTime(performance.now() - t0)}`);
    noteApi.show(warnings, !items.some((x) => x.failed));
    busy = false;
    render();
  });
}

// ---------- alat: perkecil ----------
function shrinkTool(root) {
  let items = [];
  let uid = 0;
  let busy = false;

  const noteBox = h('ul', { class: 'notes', hidden: true });
  const noteApi = notes(noteBox);
  const list = h('ol', { class: 'files', hidden: true });
  const opts = pageOptions();
  const optsWrap = h('div', { hidden: true }, h('p', { class: 'hint' }, 'Pengaturan untuk file non-PDF (dikonversi ke PDF dulu, lalu diperkecil):'), opts.el);
  const radio = (v, checked) => h('input', { type: 'radio', name: 'shrink-pct', value: v, checked });
  const allow = h('input', { type: 'checkbox', checked: true });
  const runBtn = h('button', { class: 'btn', type: 'button' }, 'Perkecil');
  const clearBtn = h('button', { class: 'btn secondary', type: 'button' }, 'Kosongkan');
  const prog = progressBar();
  const resBox = h('div', { class: 'results' });
  const results = resultsView(resBox);
  const controls = h('div', { hidden: true, style: 'display:grid;gap:16px' },
    optsWrap,
    h('fieldset', { class: 'choice' },
      h('legend', {}, 'Kurangi ukuran sebesar'),
      h('label', {}, radio('20'), 'Sekitar 20% — kualitas nyaris sama'),
      h('label', {}, radio('50', true), 'Sekitar 50% — seimbang'),
      h('label', {}, radio('75'), 'Sekitar 75% — paling kecil, kualitas gambar turun')),
    h('label', { class: 'check' }, allow, 'Boleh mengubah halaman menjadi gambar bila target belum tercapai (teks tidak bisa dipilih/dicari lagi)'),
    h('p', { class: 'hint' }, 'Persentase adalah target, bukan jaminan: PDF yang isinya hanya teks sulit diperkecil tanpa menjadikannya gambar. Hasil terkecil yang berhasil dicapai tetap diberikan.'),
    h('div', { class: 'actions' }, runBtn, clearBtn));

  const dz = dropzone({
    multiple: true,
    title: 'Pilih file atau tarik ke sini',
    hint: 'PDF, atau file lain (gambar, Word, Excel, CSV, HTML, Markdown, teks) yang akan dijadikan PDF lalu diperkecil.',
    onFiles: addFiles,
  });
  root.append(dz, noteBox, list, controls, prog.el, resBox);

  async function addFiles(files) {
    if (busy) return;
    const rejected = [];
    for (const f of files) {
      const d = await detect(f);
      if (d.error) rejected.push(`${f.name}: ${d.error}`);
      else items.push({ id: ++uid, file: f, kind: d.kind, status: '', failed: false });
    }
    noteApi.show(rejected);
    results.clear();
    render();
  }

  function render() {
    list.hidden = controls.hidden = !items.length;
    optsWrap.hidden = !items.some((x) => x.kind !== 'pdf');
    list.replaceChildren(
      ...items.map((it, i) =>
        h('li', { class: 'file' },
          h('span', { class: 'idx' }, i + 1),
          h('span', { class: 'name', title: it.file.name }, it.file.name),
          h('span', { class: 'row-actions' },
            h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Hapus ${it.file.name}`, disabled: busy, onclick: () => { items = items.filter((x) => x !== it); render(); } }, '×')),
          h('span', { class: 'meta' },
            h('span', { class: 'tag' }, KIND_LABEL[it.kind] || it.kind),
            fmtBytes(it.file.size),
            it.status ? h('span', { class: it.failed ? 'err' : '' }, ' · ' + it.status) : null))
      )
    );
    runBtn.disabled = busy || !items.length;
    clearBtn.disabled = busy;
  }

  clearBtn.addEventListener('click', () => { items = []; noteApi.show([]); results.clear(); prog.done(''); render(); });

  runBtn.addEventListener('click', async () => {
    busy = true;
    results.clear();
    noteApi.show([]);
    items.forEach((it) => { it.status = ''; it.failed = false; });
    render();
    const t0 = performance.now();
    const percent = +root.querySelector('input[name="shrink-pct"]:checked').value;
    const o = opts.get();
    const outs = [];
    const warnings = [];
    const used = new Set();
    let sumBefore = 0;
    let sumAfter = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const setStatus = (m) => { it.status = m; prog.set(i / items.length, `${i + 1}/${items.length} ${it.file.name}: ${m}`); };
      setStatus('memproses…');
      render();
      await new Promise((r) => setTimeout(r));
      try {
        let bytes;
        if (it.kind === 'pdf') bytes = new Uint8Array(await it.file.arrayBuffer());
        else {
          const r = await convertToPdf(it.file, it.kind, o, setStatus);
          r.warnings.forEach((w) => warnings.push(`${it.file.name}: ${w}`));
          bytes = r.bytes;
        }
        const r = await shrinkPdf(bytes, it.file.name, percent, { allowRaster: allow.checked }, setStatus);
        let name = pdfName(baseName(it.file.name) + '_kecil', 'dokumen_kecil');
        for (let n = 2; used.has(name); n++) name = pdfName(baseName(it.file.name) + `_kecil (${n})`, 'dokumen_kecil');
        used.add(name);
        const cut = Math.round((1 - r.after / r.before) * 100);
        const how = { gambar: 'gambar dikompres ulang', halaman: 'halaman dijadikan gambar', asli: 'tidak bisa diperkecil lagi' }[r.method];
        let note = `${fmtBytes(r.before)} → ${fmtBytes(r.after)} (−${cut}%) · ${how}`;
        if (it.kind !== 'pdf') note = 'dari PDF hasil konversi: ' + note;
        outs.push({ name, blob: new Blob([r.bytes], { type: 'application/pdf' }), note });
        sumBefore += r.before;
        sumAfter += r.after;
        it.status = r.met ? 'selesai' : `target ${percent}% belum tercapai`;
        if (!r.met) {
          warnings.push(`${it.file.name}: target ${percent}% belum tercapai (hasil −${cut}%).${allow.checked ? '' : ' Centang opsi mengubah halaman menjadi gambar untuk hasil lebih kecil.'}`);
        }
      } catch (e) {
        it.failed = true;
        it.status = 'gagal';
        warnings.push(`${it.file.name}: ${e.message || e}`);
        console.error(e);
      }
    }
    prog.done('');
    if (outs.length) {
      const total = Math.round((1 - sumAfter / sumBefore) * 100);
      results.show(outs, `Selesai: ${plural(outs.length, 'file')} dari ${items.length}, ${fmtBytes(sumBefore)} → ${fmtBytes(sumAfter)} (−${total}%), ${fmtTime(performance.now() - t0)}`);
    }
    noteApi.show(warnings, !items.some((x) => x.failed));
    busy = false;
    render();
  });
}

// ---------- tab ----------
const tabs = ['merge', 'split', 'convert', 'shrink', 'edit', 'check'];
const tools = { merge: mergeTool, split: splitTool, convert: convertTool, shrink: shrinkTool };
for (const t of Object.keys(tools)) tools[t](document.getElementById('panel-' + t));

// Alat berat dimuat saat tabnya dibuka pertama kali.
const lazy = {
  edit: ['./editor.js', 'editorTool'],
  check: ['./check.js', 'checkTool'],
};
const started = new Set();
function startLazy(name) {
  if (!lazy[name] || started.has(name)) return;
  started.add(name);
  const panel = document.getElementById('panel-' + name);
  const [file, fn] = lazy[name];
  import(file)
    .then((m) => m[fn](panel, { h, dropzone, progressBar, notes, resultsView, fmtBytes, pdfName, baseName, detect }))
    .catch((e) => {
      started.delete(name);
      panel.replaceChildren(h('p', { class: 'notes' }, 'Gagal memuat: ' + (e.message || e)));
    });
}

function select(name, focus) {
  for (const t of tabs) {
    const tab = document.getElementById('tab-' + t);
    const on = t === name;
    tab.setAttribute('aria-selected', on);
    tab.tabIndex = on ? 0 : -1;
    document.getElementById('panel-' + t).hidden = !on;
    if (on && focus) tab.focus();
  }
  document.querySelector('main').classList.toggle('wide', name === 'edit' && !!document.querySelector('#panel-edit .ed:not([hidden])'));
  startLazy(name);
  history.replaceState(null, '', '#' + name);
}
document.querySelector('.tabs').addEventListener('click', (e) => {
  const tab = e.target.closest('[role="tab"]');
  if (tab) select(tab.id.slice(4));
});
document.querySelector('.tabs').addEventListener('keydown', (e) => {
  const cur = tabs.findIndex((t) => document.getElementById('tab-' + t).getAttribute('aria-selected') === 'true');
  const next = { ArrowRight: cur + 1, ArrowLeft: cur - 1, Home: 0, End: tabs.length - 1 }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  select(tabs[(next + tabs.length) % tabs.length], true);
});
const initial = location.hash.slice(1);
if (tabs.includes(initial)) select(initial);
