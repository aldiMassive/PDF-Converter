// Salin build browser dari node_modules ke vendor/ (jalankan: npm run vendor).
// Hasilnya di-commit supaya situs statis bisa langsung di-deploy tanpa build.
const fs = require('fs');
const path = require('path');

const files = {
  'pdf-lib/dist/pdf-lib.min.js': 'pdf-lib.min.js',
  'fflate/umd/index.js': 'fflate.js',
  'marked/lib/marked.umd.js': 'marked.min.js',
  'mammoth/mammoth.browser.min.js': 'mammoth.min.js',
  'xlsx/dist/xlsx.mini.min.js': 'xlsx.mini.min.js',
  'pdfjs-dist/build/pdf.min.js': 'pdf.min.js',
  'pdfjs-dist/build/pdf.worker.min.js': 'pdf.worker.min.js',
};

const out = path.join(__dirname, '..', 'vendor');
fs.mkdirSync(out, { recursive: true });
for (const [from, to] of Object.entries(files)) {
  fs.copyFileSync(path.join(__dirname, '..', 'node_modules', from), path.join(out, to));
  console.log('vendor/' + to);
}
