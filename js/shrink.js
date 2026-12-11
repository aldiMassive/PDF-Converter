// Perkecil ukuran PDF di browser, bertahap dari yang paling halus:
//   1) gambar di dalam PDF dikompres ulang (teks tetap teks),
//   2) bila target belum tercapai dan diizinkan: tiap halaman dijadikan gambar JPEG.
// Berhenti di tahap pertama yang memenuhi target.
import { libs } from './lib.js';

const IMAGE_STEPS = [
  { scale: 1, q: 0.85 },
  { scale: 0.8, q: 0.7 },
  { scale: 0.6, q: 0.55 },
  { scale: 0.45, q: 0.4 },
];
const PAGE_STEPS = [
  { dpi: 130, q: 0.72 },
  { dpi: 100, q: 0.62 },
  { dpi: 80, q: 0.52 },
  { dpi: 64, q: 0.42 },
];
const FIRST_STEP = { 20: 0, 50: 1, 75: 2 };
const MIN_IMAGE_BYTES = 12000;
const MAX_PAGE_PX = 4096;

const tick = () => new Promise((r) => setTimeout(r));

const canvasBlob = (canvas, q) =>
  new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Gagal menyandikan gambar.'))), 'image/jpeg', q));

async function loadDoc(bytes, name) {
  try {
    return await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    if (/encrypt/i.test(String(e && e.message))) throw new Error(`"${name}" dilindungi password. Buka proteksinya dulu.`);
    throw new Error(`"${name}" bukan PDF yang valid atau rusak.`);
  }
}

// ---------- tahap 1: kompres ulang gambar ----------
function filterName(dict) {
  const { PDFName, PDFArray } = PDFLib;
  let f = dict.lookup(PDFName.of('Filter'));
  if (f instanceof PDFArray) {
    if (f.size() !== 1) return null;
    f = f.lookup(0);
  }
  return f instanceof PDFName ? f.decodeText() : null;
}

function componentCount(dict) {
  const { PDFName, PDFArray, PDFStream } = PDFLib;
  const cs = dict.lookup(PDFName.of('ColorSpace'));
  if (cs instanceof PDFName) {
    const n = cs.decodeText();
    return n === 'DeviceRGB' ? 3 : n === 'DeviceGray' ? 1 : n === 'DeviceCMYK' ? 4 : 0;
  }
  if (cs instanceof PDFArray && cs.size() === 2) {
    const kind = cs.lookup(0);
    const prof = cs.lookup(1);
    if (kind instanceof PDFName && kind.decodeText() === 'ICCBased' && prof instanceof PDFStream) {
      const n = prof.dict.lookup(PDFName.of('N'));
      return n && n.asNumber ? n.asNumber() : 0;
    }
  }
  return 0;
}

// Balikkan filter prediktor PNG (Predictor 10-15) pada data Flate.
function unfilterPng(raw, rowBytes, rows, bpp) {
  const out = new Uint8Array(rowBytes * rows);
  for (let y = 0; y < rows; y++) {
    const ft = raw[y * (rowBytes + 1)];
    const src = y * (rowBytes + 1) + 1;
    const dst = y * rowBytes;
    const prev = dst - rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const a = x >= bpp ? out[dst + x - bpp] : 0;
      const b = y > 0 ? out[prev + x] : 0;
      const c = y > 0 && x >= bpp ? out[prev + x - bpp] : 0;
      let v = raw[src + x];
      if (ft === 1) v += a;
      else if (ft === 2) v += b;
      else if (ft === 3) v += (a + b) >> 1;
      else if (ft === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[dst + x] = v & 255;
    }
  }
  return out;
}

// Decode gambar Flate 8-bit RGB/Gray menjadi canvas. null bila bentuknya tidak didukung.
function flateToCanvas(stream, w, h, comps) {
  const { PDFName, PDFDict } = PDFLib;
  const d = stream.dict;
  if (comps !== 1 && comps !== 3) return null;
  if (d.lookup(PDFName.of('Decode'))) return null;
  const bpc = d.lookup(PDFName.of('BitsPerComponent'));
  if (!bpc || bpc.asNumber() !== 8) return null;
  const parms = d.lookup(PDFName.of('DecodeParms'));
  let pred = 1;
  if (parms) {
    if (!(parms instanceof PDFDict)) return null;
    const p = parms.lookup(PDFName.of('Predictor'));
    pred = p ? p.asNumber() : 1;
    const cols = parms.lookup(PDFName.of('Columns'));
    const colors = parms.lookup(PDFName.of('Colors'));
    if (pred > 1 && ((cols && cols.asNumber() !== w) || (colors && colors.asNumber() !== comps))) return null;
  }
  if (pred !== 1 && pred < 10) return null;
  let data;
  try {
    data = fflate.unzlibSync(stream.contents);
  } catch (e) {
    return null;
  }
  const rowBytes = w * comps;
  if (pred >= 10) {
    if (data.length < (rowBytes + 1) * h) return null;
    data = unfilterPng(data, rowBytes, h, comps);
  } else if (data.length < rowBytes * h) return null;
  const img = new ImageData(w, h);
  const px = img.data;
  if (comps === 3) {
    for (let i = 0, j = 0, n = w * h; i < n; i++, j += 4) {
      px[j] = data[i * 3];
      px[j + 1] = data[i * 3 + 1];
      px[j + 2] = data[i * 3 + 2];
      px[j + 3] = 255;
    }
  } else {
    for (let i = 0, j = 0, n = w * h; i < n; i++, j += 4) {
      px[j] = px[j + 1] = px[j + 2] = data[i];
      px[j + 3] = 255;
    }
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d').putImageData(img, 0, 0);
  return c;
}

async function reencodeImage(stream, { scale, q }) {
  const { PDFName, PDFBool, PDFNumber, PDFRawStream } = PDFLib;
  const d = stream.dict;
  const num = (k) => {
    const v = d.lookup(PDFName.of(k));
    return v && v.asNumber ? v.asNumber() : 0;
  };
  if (d.lookup(PDFName.of('ImageMask')) === PDFBool.True || d.lookup(PDFName.of('Mask'))) return null;
  const w = num('Width');
  const h = num('Height');
  if (!w || !h || stream.contents.length < MIN_IMAGE_BYTES) return null;
  const comps = componentCount(d);
  const f = filterName(d);

  let source;
  if (f === 'DCTDecode') {
    if (comps === 4 || d.lookup(PDFName.of('Decode'))) return null;
    const blob = new Blob([stream.contents], { type: 'image/jpeg' });
    try {
      source = await createImageBitmap(blob, { imageOrientation: 'none' });
    } catch (e) {
      try {
        source = await createImageBitmap(blob);
      } catch (e2) {
        return null;
      }
    }
  } else if (f === 'FlateDecode') {
    source = flateToCanvas(stream, w, h, comps);
  }
  if (!source) return null;

  const s = Math.min(1, scale);
  const nw = Math.max(1, Math.round(w * s));
  const nh = Math.max(1, Math.round(h * s));
  const c = document.createElement('canvas');
  c.width = nw;
  c.height = nh;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, nw, nh);
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, 0, 0, nw, nh);
  if (source.close) source.close();
  const bytes = new Uint8Array(await (await canvasBlob(c, q)).arrayBuffer());
  c.width = c.height = 0;
  if (bytes.length > stream.contents.length * 0.9) return null;

  const nd = d.clone();
  nd.set(PDFName.of('Width'), PDFNumber.of(nw));
  nd.set(PDFName.of('Height'), PDFNumber.of(nh));
  nd.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
  nd.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
  nd.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
  nd.delete(PDFName.of('DecodeParms'));
  nd.delete(PDFName.of('Decode'));
  return PDFRawStream.of(nd, bytes);
}

async function shrinkImages(src, name, step, onStatus) {
  const { PDFName, PDFRawStream } = PDFLib;
  const doc = await loadDoc(src, name);
  const imgs = doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && o.dict.lookup(PDFName.of('Subtype')) === PDFName.of('Image'));
  let changed = 0;
  for (let i = 0; i < imgs.length; i++) {
    onStatus(`Mengompres gambar ${i + 1}/${imgs.length}`);
    await tick();
    const [ref, stream] = imgs[i];
    let next = null;
    try {
      next = await reencodeImage(stream, step);
    } catch (e) {
      next = null;
    }
    if (next) {
      doc.context.assign(ref, next);
      changed++;
    }
  }
  return { bytes: await doc.save({ useObjectStreams: true }), images: imgs.length, changed };
}

// ---------- tahap 2: halaman jadi gambar ----------
export async function loadPdfjs() {
  await libs.pdfjs();
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.js', import.meta.url).href;
  return pdfjsLib;
}

export async function rasterizePages(src, name, step, onStatus) {
  await libs.pdf();
  await loadPdfjs();
  const pdf = await pdfjsLib.getDocument({ data: src.slice() }).promise;
  try {
    const out = await PDFLib.PDFDocument.create();
    for (let i = 1; i <= pdf.numPages; i++) {
      onStatus(`Merender halaman ${i}/${pdf.numPages}`);
      await tick();
      const page = await pdf.getPage(i);
      const v1 = page.getViewport({ scale: 1 });
      const scale = Math.min(step.dpi / 72, MAX_PAGE_PX / Math.max(v1.width, v1.height));
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(vp.width));
      canvas.height = Math.max(1, Math.ceil(vp.height));
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: g, viewport: vp }).promise;
      const jpg = await out.embedJpg(new Uint8Array(await (await canvasBlob(canvas, step.q)).arrayBuffer()));
      const p = out.addPage([v1.width, v1.height]);
      p.drawImage(jpg, { x: 0, y: 0, width: v1.width, height: v1.height });
      canvas.width = canvas.height = 0;
      page.cleanup();
    }
    return await out.save({ useObjectStreams: true });
  } finally {
    pdf.destroy();
  }
}

// bytes: Uint8Array PDF. percent: 20 | 50 | 75.
// Hasil: { bytes, method: 'gambar' | 'halaman' | 'asli', met, before, after }
export async function shrinkPdf(bytes, name, percent, { allowRaster = true } = {}, onStatus = () => {}) {
  await libs.pdf();
  await libs.fflate();
  const before = bytes.length;
  const goal = before * (1 - percent / 100);
  let best = { bytes, method: 'asli' };
  const consider = (b, method) => {
    if (b.length < best.bytes.length) best = { bytes: b, method };
    return b.length <= goal;
  };
  const done = () => ({ ...best, before, after: best.bytes.length, met: best.bytes.length <= goal });

  for (let i = FIRST_STEP[percent] ?? 0; i < IMAGE_STEPS.length; i++) {
    const r = await shrinkImages(bytes, name, IMAGE_STEPS[i], (m) => onStatus(`Tahap gambar ${i + 1}/${IMAGE_STEPS.length}: ${m}`));
    if (consider(r.bytes, 'gambar')) return done();
    if (!r.changed) break;
  }
  if (allowRaster) {
    for (let i = 0; i < PAGE_STEPS.length; i++) {
      const b = await rasterizePages(bytes, name, PAGE_STEPS[i], (m) => onStatus(`Tahap halaman ${i + 1}/${PAGE_STEPS.length}: ${m}`));
      if (consider(b, 'halaman') || b.length > before * 6) break;
    }
  }
  return done();
}
