// Reads the text of a PDF or photo inside this browser. The file is not sent to any other service.
(function () {
  const base = new URL('vendor/', document.currentScript.src).href; let pdf, ocr;
  const openPdf = async () => { if (!pdf) { pdf = await import(base + 'pdf.min.mjs'); pdf.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs'; } return pdf; };
  const script = src => new Promise((yes, no) => { const s = document.createElement('script'); s.src = src; s.onload = yes; s.onerror = () => no(new Error('not loaded')); document.head.append(s); });
  // The text reader for photos is about 7 MB, so it is loaded only when a photo or a scan needs it.
  const photo = async image => { ocr ||= (async () => { if (!window.Tesseract) await script(base + 'tesseract.min.js'); return Tesseract.createWorker('eng', 1, { workerPath: base + 'ocr-worker.min.js', corePath: base, langPath: base, workerBlobURL: false, gzip: true }); })(); try { return (await (await ocr).recognize(image)).data.text.split('\n'); } catch (e) { ocr = null; throw e; } };
  // Words on one line of the page stay on one line, and a wide gap between them becomes two spaces.
  function rows(items) { const lines = []; for (const t of items) { if (!t.str.trim()) continue; const x = t.transform[4], y = t.transform[5], l = lines.find(k => Math.abs(k.y - y) < 3); l ? l.w.push([x, t]) : lines.push({ y, w: [[x, t]] }); }
    return lines.sort((a, b) => b.y - a.y).map(l => { let end = null, out = ''; for (const [x, t] of l.w.sort((a, b) => a[0] - b[0])) { out += end === null ? '' : x - end > 8 ? '  ' : x - end > 1 ? ' ' : ''; out += t.str; end = x + t.width; } return out; }); }
  async function read(file) {
    const kind = (file.type || '').split(';')[0], name = (file.name || '').toLowerCase();
    if (/^image\/(png|jpeg)$/.test(kind) || /\.(png|jpe?g)$/.test(name)) { const b = await createImageBitmap(file), k = Math.min(1, 2400 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = b.width * k; c.height = b.height * k; c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); return photo(c); }
    if (kind !== 'application/pdf' && !name.endsWith('.pdf')) return null;
    const doc = await (await openPdf()).getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise; let out = [];
    for (let n = 1; n <= Math.min(doc.numPages, 8); n++) out.push(...rows((await (await doc.getPage(n)).getTextContent()).items));
    // A scan holds pictures instead of text.
    if (out.join('').replace(/\s/g, '').length < 40) { out = []; for (let n = 1; n <= Math.min(doc.numPages, 3); n++) { const page = await doc.getPage(n), v = page.getViewport({ scale: 2 }), c = document.createElement('canvas'); c.width = v.width; c.height = v.height; await page.render({ canvasContext: c.getContext('2d'), viewport: v }).promise; out.push(...await photo(c)); } }
    doc.destroy(); return out;
  }
  window.Reader = { read };
})();
