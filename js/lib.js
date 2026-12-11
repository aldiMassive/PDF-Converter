// Muat library vendor hanya saat dibutuhkan (mammoth & xlsx cukup besar).
const loaded = new Map();

export function loadScript(name) {
  if (!loaded.has(name)) {
    const url = new URL('../vendor/' + name, import.meta.url).href;
    loaded.set(
      name,
      new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = url;
        s.onload = resolve;
        s.onerror = () => {
          loaded.delete(name);
          reject(new Error('Gagal memuat ' + name));
        };
        document.head.appendChild(s);
      })
    );
  }
  return loaded.get(name);
}

export const libs = {
  pdf: () => loadScript('pdf-lib.min.js'),
  marked: () => loadScript('marked.min.js'),
  mammoth: () => loadScript('mammoth.min.js'),
  xlsx: () => loadScript('xlsx.mini.min.js'),
  fflate: () => loadScript('fflate.js'),
  pdfjs: () => loadScript('pdf.min.js'),
};
