// Mesin layout sederhana: HTML (hasil parse DOCX / Markdown / HTML), teks polos,
// dan tabel -> halaman PDF vektor memakai pdf-lib. Teks tetap bisa dipilih & dicari.
//
// Font memakai 14 font standar PDF (Helvetica / Courier): tanpa embed font,
// jadi file hasil kecil dan prosesnya cepat. Konsekuensinya hanya karakter
// Latin (WinAnsi) yang tampil; karakter lain diganti '?' dan dilaporkan lewat `lossy`.

const PAGE = { A4: [595.28, 841.89], Letter: [612, 792] };
const BODY = 10.5;
const INK = [0.12, 0.12, 0.12];
const MUTED = [0.4, 0.4, 0.4];
const LINK = [0.05, 0.27, 0.75];
const RULE = [0.78, 0.77, 0.74];
const HEADINGS = { h1: 24, h2: 19, h3: 15.5, h4: 13, h5: 11.5, h6: 10.5 };

const BLOCK = new Set(
  ('address article aside blockquote body caption center details dd div dl dt fieldset figcaption figure ' +
    'footer form h1 h2 h3 h4 h5 h6 header hgroup hr html li main nav ol p pre section summary table ' +
    'tbody tfoot thead tr ul').split(' ')
);
const SKIP = new Set(
  ('script style head noscript template svg canvas iframe object embed video audio button select ' +
    'textarea link meta title map area datalist dialog').split(' ')
);

// Pengganti karakter di luar WinAnsi (code point -> teks pengganti).
const SUBST = new Map([
  [0xa0, ' '], [0x2002, ' '], [0x2003, ' '], [0x2009, ' '], [0x202f, ' '], [0x2028, ' '], [0x2029, ' '],
  [0x2010, '-'], [0x2011, '-'], [0x2012, '-'], [0x2212, '-'], [0x2192, '->'], [0x2190, '<-'],
  [0x2713, 'v'], [0x2714, 'v'], [0x25cf, '•'], [0x25cb, 'o'], [0x25aa, '•'], [0x25a0, '•'],
  [0xad, ''], [0x200b, ''], [0x200c, ''], [0x200d, ''], [0x200e, ''], [0x200f, ''], [0xfeff, ''], [0xfe0f, ''],
]);

const fk = (st) => (st.m ? 'm' : 's') + (st.b ? 'b' : '') + (st.i ? 'i' : '');
const sameStyle = (a, b) =>
  a === b ||
  (fk(a) === fk(b) && a.size === b.size && a.color === b.color && a.bg === b.bg && a.link === b.link &&
    !!a.ul === !!b.ul && !!a.strike === !!b.strike && (a.dy || 0) === (b.dy || 0));

export const BASE = { size: BODY, color: INK };

export function pageMetrics(size, landscape) {
  const [w, h] = PAGE[size] || PAGE.A4;
  return landscape ? [h, w] : [w, h];
}

export async function createWriter(opts = {}) {
  const L = window.PDFLib;
  const pdf = await L.PDFDocument.create();
  const S = L.StandardFonts;
  const fonts = {
    s: await pdf.embedFont(S.Helvetica),
    sb: await pdf.embedFont(S.HelveticaBold),
    si: await pdf.embedFont(S.HelveticaOblique),
    sbi: await pdf.embedFont(S.HelveticaBoldOblique),
    m: await pdf.embedFont(S.Courier),
    mb: await pdf.embedFont(S.CourierBold),
    mi: await pdf.embedFont(S.CourierOblique),
    mbi: await pdf.embedFont(S.CourierBoldOblique),
  };
  return new Writer(L, pdf, fonts, opts);
}

export class Writer {
  constructor(L, pdf, fonts, opts) {
    this.L = L;
    this.pdf = pdf;
    this.fonts = fonts;
    this.opts = opts;
    [this.pw, this.ph] = pageMetrics(opts.size, opts.landscape);
    this.margin = opts.margin ?? 56;
    this.bottom = this.margin;
    this.page = null;
    this.y = 0;
    this.atTop = true;
    this.lossy = 0;
    this.t0 = performance.now();
    this.imgCache = new Map();
    this.wcache = new Map();
    this.ok = new Set(fonts.s.getCharacterSet());
    pdf.setProducer('PDF Tools');
    pdf.setCreator('PDF Tools');
    if (opts.title) pdf.setTitle(opts.title);
  }

  rootCtx() {
    return { x: this.margin, w: this.pw - 2 * this.margin, bars: [], align: 'left', depth: 0 };
  }

  // ---------- util ----------
  rgb(c) {
    return this.L.rgb(c[0], c[1], c[2]);
  }

  async tick() {
    if (performance.now() - this.t0 > 30) {
      await new Promise((r) => setTimeout(r, 0));
      this.t0 = performance.now();
    }
  }

  clean(s) {
    let out = '';
    for (const ch of s) {
      const cp = ch.codePointAt(0);
      if (cp < 32 || cp === 127) {
        if (cp === 9) out += '    ';
        continue;
      }
      if (this.ok.has(cp)) { out += ch; continue; }
      const sub = SUBST.get(cp);
      if (sub !== undefined) { out += sub; continue; }
      if (cp >= 0x300 && cp <= 0x36f) continue; // tanda diakritik gabungan
      const base = ch.normalize('NFD')[0];
      if (base && base !== ch && this.ok.has(base.codePointAt(0))) { out += base; continue; }
      out += '?';
      this.lossy++;
    }
    return out;
  }

  measure(text, st) {
    const key = fk(st) + st.size + '|' + text;
    let w = this.wcache.get(key);
    if (w === undefined) {
      w = this.fonts[fk(st)].widthOfTextAtSize(text, st.size);
      if (this.wcache.size > 100000) this.wcache.clear();
      this.wcache.set(key, w);
    }
    return w;
  }

  newPage() {
    if (this.page && this.atTop) return;
    this.page = this.pdf.addPage([this.pw, this.ph]);
    this.y = this.ph - this.margin;
    this.atTop = true;
  }

  forcePage() {
    this.atTop = false;
    this.newPage();
  }

  gap(h) {
    if (this.page && !this.atTop) this.y -= h;
  }

  async finish() {
    if (this.pdf.getPageCount() === 0) this.pdf.addPage([this.pw, this.ph]);
    return this.pdf.save({ useObjectStreams: false });
  }

  // ---------- inline ----------
  styleFor(el, st) {
    const tag = el.tagName.toLowerCase();
    let s = st;
    const set = (o) => { s = { ...s, ...o }; };
    switch (tag) {
      case 'b': case 'strong': case 'th': set({ b: true }); break;
      case 'i': case 'em': case 'cite': case 'dfn': case 'var': set({ i: true }); break;
      case 'u': case 'ins': set({ ul: true }); break;
      case 's': case 'strike': case 'del': set({ strike: true }); break;
      case 'code': case 'kbd': case 'samp': case 'tt':
        if (!s.m) set({ m: true, size: s.size * 0.92, bg: s.bg || [0.93, 0.93, 0.91] });
        break;
      case 'mark': set({ bg: [1, 0.95, 0.55] }); break;
      case 'sub': set({ size: s.size * 0.75, dy: -s.size * 0.12 }); break;
      case 'sup': set({ size: s.size * 0.75, dy: s.size * 0.35 }); break;
      case 'small': set({ size: s.size * 0.85 }); break;
      case 'big': set({ size: s.size * 1.15 }); break;
      case 'a': {
        const href = (el.getAttribute('href') || '').trim();
        if (/^(https?:|mailto:)/i.test(href)) set({ color: LINK, ul: true, link: href });
        break;
      }
      case 'font': {
        const c = parseColor(el.getAttribute('color'));
        if (c) set({ color: c });
        break;
      }
    }
    const style = el.getAttribute('style');
    if (style) {
      const css = parseStyle(style);
      if (css['font-weight'] && /^(bold|bolder|[6-9]00)$/.test(css['font-weight'])) set({ b: true });
      if (css['font-style'] && /italic|oblique/.test(css['font-style'])) set({ i: true });
      const td = css['text-decoration'] || css['text-decoration-line'] || '';
      if (/underline/.test(td)) set({ ul: true });
      if (/line-through/.test(td)) set({ strike: true });
      const c = parseColor(css.color);
      if (c) set({ color: c });
      const fs = /^([\d.]+)(pt|px)$/.exec(css['font-size'] || '');
      if (fs && el.tagName !== 'TABLE') {
        const pt = fs[2] === 'px' ? parseFloat(fs[1]) * 0.75 : parseFloat(fs[1]);
        if (pt >= 5 && pt <= 60) set({ size: pt });
      }
    }
    return s;
  }

  // Kumpulkan token inline (kata / spasi / baris baru) dari sebuah node.
  collect(node, st, out) {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) {
        const text = n.nodeValue.replace(/[ \t\n\r\f]+/g, ' ');
        const parts = text.match(/[^ ]+| /g);
        if (!parts) continue;
        for (const p of parts) {
          if (p === ' ') out.push({ t: 'sp', st });
          else {
            const c = this.clean(p);
            if (c) out.push({ t: 'w', s: c, st });
          }
        }
      } else if (n.nodeType === 1) {
        const tag = n.tagName.toLowerCase();
        if (SKIP.has(tag) || isHidden(n)) continue;
        if (tag === 'br') { out.push({ t: 'br', st }); continue; }
        if (tag === 'img') {
          const alt = (n.getAttribute('alt') || '').trim();
          if (alt) this.collectText('[' + alt + ']', st, out);
          continue;
        }
        if (tag === 'input') {
          const type = (n.getAttribute('type') || '').toLowerCase();
          if (type === 'checkbox' || type === 'radio') this.collectText(n.hasAttribute('checked') ? '[x]' : '[ ]', st, out);
          continue;
        }
        const s2 = this.styleFor(n, st);
        const isBlock = BLOCK.has(tag);
        if (isBlock) out.push({ t: 'br', st, soft: true });
        if (tag === 'li') {
          this.collectText('•', s2, out);
          out.push({ t: 'sp', st: s2 });
        }
        this.collect(n, s2, out);
        if (tag === 'td' || tag === 'th') out.push({ t: 'sp', st: s2 });
        if (isBlock) out.push({ t: 'br', st, soft: true });
      }
    }
    return out;
  }

  collectText(text, st, out) {
    const c = this.clean(text);
    if (c) out.push({ t: 'w', s: c, st });
  }

  // Pecah token menjadi baris-baris sesuai lebar.
  layout(tokens, width, align = 'left') {
    width += 0.05; // toleransi pembulatan: kata yang pas selebar kolom tidak ikut terpotong
    const lines = [];
    let items = [];
    let w = 0;
    let lastSt = BASE;

    const push = (force) => {
      while (items.length && items[items.length - 1].sp) w -= items.pop().w;
      if (!items.length && !force) return;
      const runs = [];
      let size = 0;
      let lh = 0;
      for (const it of items) {
        const last = runs[runs.length - 1];
        if (last && sameStyle(last.st, it.st)) {
          last.text += it.text;
          last.w += it.w;
        } else runs.push({ text: it.text, st: it.st, w: it.w });
        size = Math.max(size, it.st.size);
        lh = Math.max(lh, it.st.size * (it.st.m ? 1.3 : 1.4));
      }
      if (!items.length) { size = lastSt.size; lh = lastSt.size * 1.4; }
      lines.push({ runs, w, lh, size, align, maxW: width - 0.05 });
      items = [];
      w = 0;
    };

    for (const tok of tokens) {
      lastSt = tok.st;
      if (tok.t === 'br') {
        // jeda "lunak" (batas blok) tidak membuat baris kosong; <br> asli membuatnya
        if (tok.soft) push(false);
        else push(true);
        continue;
      }
      if (tok.t === 'sp') {
        if (!items.length || items[items.length - 1].sp) continue;
        const sw = this.measure(' ', tok.st);
        if (w + sw > width) { push(false); continue; }
        items.push({ sp: true, text: ' ', st: tok.st, w: sw });
        w += sw;
        continue;
      }
      const ww = this.measure(tok.s, tok.st);
      if (w + ww > width && items.length) {
        push(false);
      }
      if (ww <= width) {
        items.push({ text: tok.s, st: tok.st, w: ww });
        w += ww;
        continue;
      }
      // kata lebih lebar dari baris: potong per karakter
      let rest = tok.s;
      while (rest) {
        const room = width - w;
        let k = 0;
        let acc = 0;
        for (const ch of rest) {
          const cw = this.measure(ch, tok.st);
          if (acc + cw > room) break;
          acc += cw;
          k += ch.length;
        }
        if (k === 0) {
          if (items.length) { push(false); continue; }
          k = [...rest][0].length;
          acc = this.measure(rest.slice(0, k), tok.st);
        }
        items.push({ text: rest.slice(0, k), st: tok.st, w: acc });
        w += acc;
        rest = rest.slice(k);
        if (rest) push(false);
      }
    }
    push(false);
    while (lines.length && !lines[lines.length - 1].runs.length) lines.pop();
    return lines;
  }

  measureTokens(tokens) {
    let mn = 0;
    let mx = 0;
    let cur = 0;
    for (const t of tokens) {
      if (t.t === 'br') { mx = Math.max(mx, cur); cur = 0; }
      else if (t.t === 'sp') cur += this.measure(' ', t.st);
      else {
        const w = this.measure(t.s, t.st);
        mn = Math.max(mn, w);
        cur += w;
      }
    }
    return { mn, mx: Math.max(mx, cur) };
  }

  drawRuns(ln, x0, base) {
    const page = this.page;
    let x = x0 + (ln.align === 'center' ? (ln.maxW - ln.w) / 2 : ln.align === 'right' ? ln.maxW - ln.w : 0);
    for (const r of ln.runs) {
      const st = r.st;
      if (st.bg) {
        page.drawRectangle({ x, y: base - st.size * 0.22, width: r.w, height: st.size * 1.2, color: this.rgb(st.bg) });
      }
      if (r.text.trim()) {
        page.drawText(r.text, { x, y: base + (st.dy || 0), size: st.size, font: this.fonts[fk(st)], color: this.rgb(st.color) });
      }
      if (st.ul) {
        page.drawLine({ start: { x, y: base - st.size * 0.14 }, end: { x: x + r.w, y: base - st.size * 0.14 }, thickness: Math.max(0.5, st.size / 18), color: this.rgb(st.color) });
      }
      if (st.strike) {
        page.drawLine({ start: { x, y: base + st.size * 0.3 }, end: { x: x + r.w, y: base + st.size * 0.3 }, thickness: Math.max(0.5, st.size / 18), color: this.rgb(st.color) });
      }
      if (st.link) this.addLink(x, base - st.size * 0.25, r.w, st.size * 1.2, st.link);
      x += r.w;
    }
  }

  addLink(x, y, w, h, url) {
    const ctx = this.pdf.context;
    let uri;
    try { uri = encodeURI(decodeURI(url)); } catch { uri = encodeURI(url); }
    const ref = ctx.register(
      ctx.obj({
        Type: 'Annot', Subtype: 'Link', Rect: [x, y, x + w, y + h], Border: [0, 0, 0],
        A: { Type: 'Action', S: 'URI', URI: this.L.PDFString.of(uri) },
      })
    );
    this.page.node.addAnnot(ref);
  }

  async drawLines(lines, ctx, after = 0) {
    let chunkTop = null;
    const flush = (bottomY) => {
      if (chunkTop === null) return;
      for (const bx of ctx.bars) {
        this.page.drawLine({ start: { x: bx, y: chunkTop }, end: { x: bx, y: bottomY }, thickness: 1.6, color: this.rgb(RULE) });
      }
      chunkTop = null;
    };
    for (const ln of lines) {
      if (!this.page || (this.y - ln.lh < this.bottom && !this.atTop)) {
        flush(this.y);
        this.forcePage();
      }
      if (chunkTop === null) chunkTop = this.y;
      const base = this.y - ln.lh / 2 - ln.size * 0.35;
      if (ctx.marker && !ctx.marker.done) {
        ctx.marker.done = true;
        const mst = { size: ln.size, color: INK };
        const mw = this.measure(ctx.marker.text, mst);
        this.page.drawText(ctx.marker.text, { x: ctx.x - 6 - mw, y: base, size: ln.size, font: this.fonts.s, color: this.rgb(INK) });
      }
      this.drawRuns(ln, ctx.x, base);
      this.y -= ln.lh;
      this.atTop = false;
    }
    flush(Math.max(this.y - after, this.bottom));
    this.y -= after;
  }

  async paragraph(tokens, ctx, gap) {
    let a = 0;
    let b = tokens.length;
    while (a < b && tokens[a].t !== 'w' && !(tokens[a].t === 'br' && !tokens[a].soft)) a++;
    while (b > a && tokens[b - 1].t !== 'w' && !(tokens[b - 1].t === 'br' && !tokens[b - 1].soft)) b--;
    const slice = tokens.slice(a, b);
    if (!slice.some((t) => t.t === 'w')) return;
    const size = slice[0].st.size;
    const lines = this.layout(slice, ctx.w, ctx.align);
    await this.drawLines(lines, ctx, gap ?? (ctx.tight ? 2 : size * 0.55));
  }

  // ---------- blok ----------
  // Teks monospace apa adanya (file .txt, blok kode).
  async pre(text, ctx, o = {}) {
    const size = o.size || 9;
    const lh = size * 1.3;
    const pad = o.bg ? 6 : 0;
    const cols = Math.max(8, Math.floor((ctx.w - 2 * pad) / (0.6 * size)));
    const rows = [];
    for (const raw of text.split(/\r\n|\r|\n/)) {
      const line = this.clean(expandTabs(raw));
      if (line.length <= cols) rows.push(line);
      else for (let i = 0; i < line.length; i += cols) rows.push(line.slice(i, i + cols));
    }
    while (rows.length && rows[rows.length - 1] === '') rows.pop();
    if (!rows.length) return;
    const font = this.fonts.m;
    const color = this.rgb(INK);
    if (!this.page) this.newPage();
    if (o.bg) this.gap(2);
    let i = 0;
    let first = true;
    while (i < rows.length) {
      const extraTop = o.bg && first ? pad : 0;
      let fit = Math.floor((this.y - this.bottom - extraTop) / lh);
      if (fit < 1) {
        if (this.atTop) fit = 1;
        else { this.forcePage(); continue; }
      }
      const n = Math.min(fit, rows.length - i);
      const last = i + n >= rows.length;
      if (o.bg) {
        const h = n * lh + extraTop + (last ? pad : 0);
        this.page.drawRectangle({ x: ctx.x, y: this.y - h, width: ctx.w, height: h, color: this.rgb([0.95, 0.95, 0.93]) });
      }
      this.y -= extraTop;
      for (let k = 0; k < n; k++) {
        const row = rows[i + k];
        if (row.trim()) {
          this.page.drawText(row, { x: ctx.x + pad, y: this.y - lh / 2 - size * 0.35, size, font, color });
        }
        this.y -= lh;
      }
      this.atTop = false;
      i += n;
      first = false;
      if (last) { this.y -= o.bg ? pad : 0; break; }
      this.forcePage();
    }
    this.y -= o.bg ? 8 : 0;
    await this.tick();
  }

  rule(ctx) {
    this.gap(6);
    if (!this.page) this.newPage();
    if (this.y - 6 < this.bottom) this.forcePage();
    this.page.drawLine({ start: { x: ctx.x, y: this.y }, end: { x: ctx.x + ctx.w, y: this.y }, thickness: 0.7, color: this.rgb(RULE) });
    this.y -= 8;
    this.atTop = false;
  }

  async embedImage(src) {
    if (this.imgCache.has(src)) return this.imgCache.get(src);
    let emb = null;
    try {
      const r = this.opts.loadImage ? await this.opts.loadImage(src) : null;
      if (r) emb = r.kind === 'png' ? await this.pdf.embedPng(r.bytes) : await this.pdf.embedJpg(r.bytes);
    } catch { emb = null; }
    this.imgCache.set(src, emb);
    return emb;
  }

  async image(emb, ctx) {
    const maxH = this.ph - 2 * this.margin;
    let w = emb.width * 0.75;
    let h = emb.height * 0.75;
    const k = Math.min(1, ctx.w / w, maxH / h);
    w *= k; h *= k;
    if (!this.page) this.newPage();
    if (this.y - h < this.bottom && !this.atTop) this.forcePage();
    const x = ctx.x + (ctx.align === 'center' ? (ctx.w - w) / 2 : 0);
    this.page.drawImage(emb, { x, y: this.y - h, width: w, height: h });
    this.y -= h + 6;
    this.atTop = false;
  }

  // Satu halaman berisi satu gambar (konversi gambar -> PDF).
  imagePage(emb, o = {}) {
    let w = emb.width;
    let h = emb.height;
    if (o.size === 'fit') {
      let pw = w * 0.75;
      let ph = h * 0.75;
      const k = Math.min(1, 14000 / Math.max(pw, ph));
      pw *= k; ph *= k;
      const page = this.pdf.addPage([pw, ph]);
      page.drawImage(emb, { x: 0, y: 0, width: pw, height: ph });
      return;
    }
    let [pw, ph] = PAGE[o.size] || PAGE.A4;
    if (w > h) [pw, ph] = [ph, pw];
    const m = o.margin ?? 0;
    const k = Math.min((pw - 2 * m) / w, (ph - 2 * m) / h);
    w *= k; h *= k;
    const page = this.pdf.addPage([pw, ph]);
    page.drawImage(emb, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
  }

  // ---------- HTML ----------
  async renderHTML(root, ctx = this.rootCtx(), st = BASE) {
    await this.walk(root, ctx, st);
  }

  async walk(parent, ctx, st) {
    let buf = [];
    const flush = async () => {
      if (buf.some((t) => t.t === 'w')) await this.paragraph(buf, ctx);
      buf = [];
    };
    for (const n of parent.childNodes) {
      await this.tick();
      if (n.nodeType === 3) { this.collect({ childNodes: [n] }, st, buf); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.tagName.toLowerCase();
      if (SKIP.has(tag) || isHidden(n)) continue;
      if (tag === 'img') {
        await flush();
        const emb = await this.embedImage(n.getAttribute('src') || '');
        if (emb) await this.image(emb, ctx);
        else {
          const alt = (n.getAttribute('alt') || '').trim();
          const toks = [];
          if (alt) this.collectText('[' + alt + ']', st, toks);
          await this.paragraph(toks, ctx);
        }
        continue;
      }
      if (BLOCK.has(tag)) {
        await flush();
        await this.block(n, tag, ctx, st);
        continue;
      }
      if (tag === 'br') { buf.push({ t: 'br', st }); continue; }
      const s2 = this.styleFor(n, st);
      if (n.querySelector('img,p,div,table,ul,ol,pre,blockquote,h1,h2,h3,h4,h5,h6,hr')) {
        await flush();
        await this.walk(n, ctx, s2);
      } else {
        const one = [];
        this.collect({ childNodes: [n] }, st, one);
        buf.push(...one);
      }
    }
    await flush();
  }

  async block(el, tag, ctx, st) {
    const align = blockAlign(el) || (tag === 'center' ? 'center' : null);
    if (align) ctx = { ...ctx, align };
    const s2 = this.styleFor(el, st);

    if (HEADINGS[tag]) {
      const size = HEADINGS[tag];
      const toks = this.collect(el, { ...s2, b: true, size }, []);
      if (!toks.some((t) => t.t === 'w')) return;
      const lines = this.layout(toks, ctx.w, ctx.align);
      const need = lines.reduce((a, l) => a + l.lh, 0) + BODY * 4;
      this.gap(size * 0.7);
      if (this.page && !this.atTop && this.y - need < this.bottom) this.forcePage();
      await this.drawLines(lines, ctx, size * 0.35);
      return;
    }

    switch (tag) {
      case 'p': {
        await this.walk(el, ctx, s2);
        return;
      }
      case 'ul': case 'ol': {
        const depth = ctx.depth || 0;
        let n = parseInt(el.getAttribute('start') || '1', 10);
        if (!Number.isFinite(n)) n = 1;
        for (const li of el.children) {
          if (li.tagName.toLowerCase() !== 'li' || isHidden(li)) continue;
          const marker = { text: tag === 'ol' ? n + '.' : depth % 2 ? '-' : '•', done: false, ordered: tag === 'ol' };
          n++;
          const c2 = { ...ctx, x: ctx.x + 20, w: ctx.w - 20, depth: depth + 1, tight: true, marker };
          await this.walk(li, c2, this.styleFor(li, s2));
        }
        if (depth === 0) this.gap(5);
        return;
      }
      case 'blockquote': {
        const c2 = { ...ctx, x: ctx.x + 14, w: ctx.w - 14, bars: [...ctx.bars, ctx.x + 3] };
        await this.walk(el, c2, { ...s2, color: MUTED });
        return;
      }
      case 'pre': {
        let text = el.textContent || '';
        text = text.replace(/^\r?\n/, '');
        await this.pre(text, ctx, { bg: true });
        return;
      }
      case 'hr': this.rule(ctx); return;
      case 'table': {
        const model = tableModel(this, el);
        this.gap(4);
        await this.table(model, ctx);
        this.gap(8);
        return;
      }
      case 'dt': await this.walk(el, ctx, { ...s2, b: true }); return;
      case 'dd': await this.walk(el, { ...ctx, x: ctx.x + 20, w: ctx.w - 20 }, s2); return;
      case 'figcaption': await this.walk(el, ctx, { ...s2, i: true, size: s2.size * 0.9, color: MUTED }); return;
      default:
        await this.walk(el, ctx, s2);
    }
  }

  // ---------- tabel ----------
  // model: { rows: [{ head, cells: [{ tok(style) -> token[], colspan, rowspan, th, align, bg }] }] }
  async table(model, ctx, o = {}) {
    const rows = model.rows;
    if (!rows.length) return;
    const occ = [];
    const placed = [];
    let ncols = 0;
    rows.forEach((row, r) => {
      occ[r] = occ[r] || new Set();
      placed[r] = [];
      let c = 0;
      for (const cell of row.cells) {
        while (occ[r].has(c)) c++;
        const cs = Math.max(1, Math.min(cell.colspan || 1, 100));
        const rs = Math.max(1, Math.min(cell.rowspan || 1, 100));
        placed[r].push({ c, cs, cell });
        for (let rr = r; rr < Math.min(rows.length, r + rs); rr++) {
          occ[rr] = occ[rr] || new Set();
          for (let cc = c; cc < c + cs; cc++) occ[rr].add(cc);
        }
        c += cs;
      }
      while (occ[r].has(c)) c++;
      ncols = Math.max(ncols, c);
    });
    if (!ncols) return;

    const fs = o.fontSize || (ncols > 12 ? 6.5 : ncols > 8 ? 7.5 : ncols > 5 ? 8.5 : 9.5);
    const pad = 4;
    const cellStyle = (cell) => ({ ...BASE, size: fs, b: !!(cell.th || cell.b) });

    const minW = new Array(ncols).fill(0);
    const maxW = new Array(ncols).fill(0);
    const sample = Math.min(rows.length, 300);
    for (let r = 0; r < sample; r++) {
      for (const p of placed[r]) {
        if (p.cs !== 1) continue;
        const { mn, mx } = this.measureTokens(p.cell.tok(cellStyle(p.cell)));
        minW[p.c] = Math.max(minW[p.c], mn);
        maxW[p.c] = Math.max(maxW[p.c], mx);
      }
    }
    const floor = 2 * pad + 6;
    for (let c = 0; c < ncols; c++) {
      minW[c] = Math.max(floor, minW[c] + 2 * pad);
      maxW[c] = Math.max(minW[c], maxW[c] + 2 * pad);
    }
    const avail = ctx.w;
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    let widths;
    if (sum(maxW) <= avail) widths = maxW;
    else if (sum(minW) >= avail) {
      const k = avail / sum(minW);
      widths = minW.map((w) => w * k);
    } else {
      const extra = avail - sum(minW);
      const need = sum(maxW) - sum(minW);
      widths = minW.map((w, c) => w + (extra * (maxW[c] - minW[c])) / need);
    }
    const xs = [0];
    for (const w of widths) xs.push(xs[xs.length - 1] + w);

    const layoutRow = (r) =>
      placed[r].map((p) => {
        const w = xs[p.c + p.cs] - xs[p.c];
        const toks = p.cell.tok(cellStyle(p.cell));
        return {
          x: ctx.x + xs[p.c], w,
          lines: this.layout(toks, w - 2 * pad, p.cell.align || 'left'),
          bg: p.cell.bg || (p.cell.th ? [0.93, 0.93, 0.91] : null),
        };
      });

    let headCount = 0;
    while (headCount < rows.length && rows[headCount].head) headCount++;
    if (headCount === rows.length) headCount = 0;
    const headCells = [];
    for (let r = 0; r < headCount; r++) headCells.push(layoutRow(r));
    const minH = fs * 1.4 + 2 * pad;
    const rep = headCount
      ? async () => { for (const hc of headCells) await this.drawRow(hc, pad, minH, null, true); }
      : null;

    for (let r = 0; r < rows.length; r++) {
      await this.tick();
      if (r < headCount) await this.drawRow(headCells[r], pad, minH, null, true);
      else await this.drawRow(layoutRow(r), pad, minH, rep, false);
    }
  }

  async drawRow(cells, pad, minH, rep, isHead) {
    const ptr = cells.map(() => 0);
    const pending = () => cells.some((c, i) => ptr[i] < c.lines.length);
    const border = this.rgb(RULE);
    let first = true;
    let guard = 0;
    if (!this.page) this.newPage();
    while (first || pending()) {
      first = false;
      const avail = this.y - this.bottom;
      const inner = avail - 2 * pad;
      let take = cells.map((c, i) => {
        let n = 0;
        let h = 0;
        while (ptr[i] + n < c.lines.length && h + c.lines[ptr[i] + n].lh <= inner) {
          h += c.lines[ptr[i] + n].lh;
          n++;
        }
        return { n, h };
      });
      const need = pending();
      const any = take.some((t) => t.n > 0);
      let rowH = Math.max(minH, Math.max(...take.map((t) => t.h)) + 2 * pad);
      if (((need && !any) || rowH > avail) && !this.atTop && guard++ < 3) {
        this.forcePage();
        if (rep && !isHead) await rep();
        first = true;
        continue;
      }
      if (need && !any) {
        take = cells.map((c, i) => (ptr[i] < c.lines.length ? { n: 1, h: c.lines[ptr[i]].lh } : { n: 0, h: 0 }));
        rowH = Math.max(minH, Math.max(...take.map((t) => t.h)) + 2 * pad);
      }
      const top = this.y;
      cells.forEach((c, i) => {
        const opts = { x: c.x, y: top - rowH, width: c.w, height: rowH, borderColor: border, borderWidth: 0.5 };
        if (c.bg) opts.color = this.rgb(c.bg);
        this.page.drawRectangle(opts);
        let ly = top - pad;
        for (let k = 0; k < take[i].n; k++) {
          const ln = c.lines[ptr[i] + k];
          const base = ly - ln.lh / 2 - ln.size * 0.35;
          this.drawRuns(ln, c.x + pad, base);
          ly -= ln.lh;
        }
        ptr[i] += take[i].n;
      });
      this.y -= rowH;
      this.atTop = false;
      if (pending()) {
        this.forcePage();
        if (rep && !isHead) await rep();
      }
    }
  }
}

// ---------- helper tabel dari DOM ----------
function tableModel(w, el) {
  const rows = [];
  for (const tr of el.rows) {
    const cells = [];
    let allTh = tr.cells.length > 0;
    for (const td of tr.cells) {
      const th = td.tagName.toLowerCase() === 'th';
      if (!th) allTh = false;
      const css = parseStyle(td.getAttribute('style') || '');
      const bg = parseColor(td.getAttribute('bgcolor') || css['background-color'] || css.background);
      cells.push({
        th,
        colspan: parseInt(td.getAttribute('colspan') || '1', 10) || 1,
        rowspan: parseInt(td.getAttribute('rowspan') || '1', 10) || 1,
        align: blockAlign(td),
        bg: bg && lum(bg) > 0.55 ? bg : null,
        tok: (s) => w.collect(td, w.styleFor(td, { ...s, size: s.size }), []),
      });
    }
    const inHead = tr.parentElement && tr.parentElement.tagName.toLowerCase() === 'thead';
    rows.push({ head: inHead || allTh, cells });
  }
  return { rows };
}

// Model tabel dari array 2D string (CSV / Excel).
export function gridModel(w, data, { header = true } = {}) {
  const num = /^[\s$€£Rp.,%()+\-\d]*\d[\d.,%\s)]*$/;
  return {
    rows: data.map((row, r) => ({
      head: header && r === 0,
      cells: row.map((v) => {
        const text = v == null ? '' : String(v);
        return {
          th: header && r === 0,
          align: r > 0 && text.length < 24 && num.test(text) ? 'right' : 'left',
          tok: (st) => rawTokens(w, text, st),
        };
      }),
    })),
  };
}

function rawTokens(w, text, st) {
  const out = [];
  text.split(/\r\n|\r|\n/).forEach((line, i) => {
    if (i) out.push({ t: 'br', st });
    for (const p of line.replace(/[ \t\f]+/g, ' ').match(/[^ ]+| /g) || []) {
      if (p === ' ') out.push({ t: 'sp', st });
      else {
        const c = w.clean(p);
        if (c) out.push({ t: 'w', s: c, st });
      }
    }
  });
  return out;
}

// ---------- parsing kecil ----------
function expandTabs(line) {
  if (line.indexOf('\t') < 0) return line;
  let out = '';
  for (const ch of line) out += ch === '\t' ? ' '.repeat(4 - (out.length % 4)) : ch;
  return out;
}

function parseStyle(s) {
  const o = {};
  for (const part of s.split(';')) {
    const i = part.indexOf(':');
    if (i > 0) o[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim().toLowerCase();
  }
  return o;
}

function isHidden(el) {
  if (el.hasAttribute('hidden')) return true;
  const s = el.getAttribute('style');
  return !!s && /display\s*:\s*none|visibility\s*:\s*hidden/i.test(s);
}

function blockAlign(el) {
  const a = (el.getAttribute('align') || parseStyle(el.getAttribute('style') || '')['text-align'] || '').toLowerCase();
  return a === 'center' || a === 'right' ? a : null;
}

function lum(c) { return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]; }

function parseColor(v) {
  if (!v) return null;
  v = v.trim().toLowerCase();
  let c = null;
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v);
  if (m) {
    let h = m[1];
    if (h.length === 3) h = h.replace(/./g, (x) => x + x);
    c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  } else if ((m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(v))) {
    c = [m[1], m[2], m[3]].map((x) => Math.min(255, +x) / 255);
  } else {
    const named = { black: [0, 0, 0], red: [0.8, 0, 0], blue: [0, 0, 0.8], green: [0, 0.5, 0], gray: [0.5, 0.5, 0.5], grey: [0.5, 0.5, 0.5], orange: [0.9, 0.5, 0], purple: [0.5, 0, 0.5], navy: [0, 0, 0.5], maroon: [0.5, 0, 0] };
    c = named[v] || null;
  }
  // abaikan warna yang hampir putih (tidak terbaca di kertas putih)
  return c && lum(c) < 0.88 ? c : null;
}
