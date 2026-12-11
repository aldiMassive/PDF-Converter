// Worker: pekerjaan berat (merge / split / zip) dijalankan di luar main thread
// supaya UI tidak membeku saat memproses PDF besar.
importScripts('../vendor/pdf-lib.min.js', '../vendor/fflate.js');

const { PDFDocument } = PDFLib;

// Load PDF; PDF terenkripsi dilaporkan dengan pesan yang jelas.
async function load(bytes, name) {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    if (/encrypt/i.test(String(e && e.message))) {
      throw new Error(`"${name}" dilindungi password. Buka proteksinya dulu.`);
    }
    throw new Error(`"${name}" bukan PDF yang valid atau rusak.`);
  }
}

// useObjectStreams:false = save lebih cepat (ukuran sedikit lebih besar).
const SAVE = { useObjectStreams: false };

const handlers = {
  async count({ bytes, name }) {
    const doc = await load(bytes, name);
    return { result: doc.getPageCount() };
  },

  async merge({ files }, progress) {
    const out = await PDFDocument.create();
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      progress(i, files.length, f.name);
      const src = await load(f.bytes, f.name);
      const pages = await out.copyPages(src, src.getPageIndices());
      for (const p of pages) out.addPage(p);
    }
    progress(files.length, files.length, '');
    const pages = out.getPageCount();
    const bytes = await out.save(SAVE);
    return { result: { bytes, pages }, transfer: [bytes.buffer] };
  },

  // groups: [[0,1,2],[5]] -> indeks halaman (0-based) untuk tiap file output
  async split({ bytes, name, groups }, progress) {
    const src = await load(bytes, name);
    const outs = [];
    for (let i = 0; i < groups.length; i++) {
      progress(i, groups.length, '');
      const doc = await PDFDocument.create();
      const pages = await doc.copyPages(src, groups[i]);
      for (const p of pages) doc.addPage(p);
      outs.push(await doc.save(SAVE));
    }
    progress(groups.length, groups.length, '');
    return { result: outs, transfer: outs.map((b) => b.buffer) };
  },

  // PDF sudah terkompres, jadi ZIP cukup "store" (level 0) -> sangat cepat.
  async zip({ files }) {
    const map = {};
    for (const f of files) map[f.name] = new Uint8Array(f.bytes);
    const bytes = fflate.zipSync(map, { level: 0 });
    return { result: bytes, transfer: [bytes.buffer] };
  },
};

self.onmessage = async (e) => {
  const { id, type, payload } = e.data;
  try {
    const progress = (done, total, label) => self.postMessage({ id, progress: { done, total, label } });
    const { result, transfer } = (await handlers[type](payload, progress)) || {};
    self.postMessage({ id, result: result ?? null }, transfer || []);
  } catch (err) {
    self.postMessage({ id, error: err && err.message ? err.message : String(err) });
  }
};
