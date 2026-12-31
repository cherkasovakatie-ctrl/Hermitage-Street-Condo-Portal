// Page-independent helpers, shared by the website and the tests.
(function (root) {
  const cents = v => { const t = String(v ?? '').replace(/[$,\s]/g, ''); if (!/^\d+(\.\d{1,2})?$/.test(t)) return null; const [a, b = ''] = t.split('.'); return Number(a) * 100 + Number(b.padEnd(2, '0')); };
  const usd = c => (c < 0 ? '−$' : '$') + (Math.abs(Number(c) || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  // Reads comma-separated text with quoted cells, as Excel and Google Sheets write it.
  function csv(text) {
    const rows = []; let row = [], cell = '', q = false; text = text.replace(/^\ufeff/, '');
    for (let i = 0; i < text.length; i++) { const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c; }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.map(r => r.map(x => x.trim())).filter(r => r.some(Boolean));
  }
  function unitsFromCsv(text) {
    const [head, ...rows] = csv(text); if (!head) return { units: [], errors: ['The file is empty.'] };
    const at = n => head.findIndex(h => h.toLowerCase() === n), u = at('unit'), errors = [], seen = new Set();
    if (u < 0) return { units: [], errors: ['The first row needs a column named Unit. Address, Owner and Email are optional.'] };
    const get = (r, n) => (at(n) < 0 ? '' : r[at(n)] || '');
    const units = rows.map((r, i) => { const x = { label: r[u] || '', address: get(r, 'address'), owner: get(r, 'owner'), email: get(r, 'email').toLowerCase() };
      if (!x.label) errors.push(`Row ${i + 2} has no unit.`); else if (seen.has(x.label)) errors.push(`Unit ${x.label} appears twice.`); seen.add(x.label);
      if (x.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.email)) errors.push(`Row ${i + 2} has an email that does not look right.`); if (x.email && !x.owner) errors.push(`Row ${i + 2} has an email but no owner name.`); return x; });
    return { units, errors };
  }
  // Formula-like text is quoted so a spreadsheet does not run it.
  const cell = v => { let t = String(v ?? ''); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(t)) t = "'" + t; return '"' + t.replace(/"/g, '""') + '"'; };
  const toCsv = rows => '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n');
  const status = (i, today) => i.voided_at ? 'Void' : i.paid_cents >= i.amount_cents ? 'Paid' : i.due_on < today ? 'Past due' : i.paid_cents > 0 ? 'Partly paid' : 'Open';
  root.Logic = { cents, usd, iso, csv, unitsFromCsv, toCsv, status };
})(typeof window !== 'undefined' ? window : globalThis);
