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
  // Filters and sorts general ledger lines. A total order keeps the two sides of an entry together.
  function ledger(lines, g) {
    const q = g.q.trim().toLowerCase(), lo = g.min.trim() ? cents(g.min) : null, hi = g.max.trim() ? cents(g.max) : null, amt = l => Number(l.debit_cents) + Number(l.credit_cents);
    const key = { date: l => l.entry_date, entry: l => l.entry.toLowerCase(), account: l => l.account.toLowerCase(), amount: amt }[g.key], cmp = (a, b) => (typeof a === 'number' ? a - b : a.localeCompare(b, 'en', { numeric: true }));
    return lines.map((l, i) => [l, i]).filter(([l]) => (!q || (l.entry + ' ' + l.reference).toLowerCase().includes(q)) && (!g.account || l.account === g.account) && (!g.from || l.entry_date >= g.from) && (!g.to || l.entry_date <= g.to) && (lo === null || amt(l) >= lo) && (hi === null || amt(l) <= hi) && (!g.backup || (g.backup === 'yes') === (l.backup > 0)))
      .sort(([a, i], [b, j]) => g.dir * cmp(key(a), key(b)) || i - j).map(([l]) => l);
  }
  // The amounts a unit is usually charged each time, combined by kind, to pre-fill a split payment.
  const usual = recurring => Object.entries(recurring.reduce((t, r) => ({ ...t, [r.kind]: (t[r.kind] || 0) + Number(r.amount_cents) }), {})).sort(([a], [b]) => (b === 'regular_assessment') - (a === 'regular_assessment'));
  const entryLines = (main, side, splits) => { const total = splits.reduce((t, r) => t + r.c, 0), line = (account, c, debit) => ({ account, debit: debit ? c : 0, credit: debit ? 0 : c }); return [...splits.map(r => line(r.k, r.c, side === 'credit')), line(main, total, side === 'debit')]; };
  // ---------- financial statements ----------
  const pad = n => String(n).padStart(2, '0'), monthEnd = (y, m) => `${y}-${pad(m)}-${pad(new Date(y, m, 0).getDate())}`;
  // A fiscal year is named for the calendar year it starts in. n is how many of its months are included.
  function period(year, n, startMonth = 1) { const m = startMonth + n - 1; return { from: `${year}-${pad(startMonth)}-01`, to: monthEnd(year + Math.floor((m - 1) / 12), (m - 1) % 12 + 1), months: n }; }
  const fiscalYear = (date, startMonth = 1) => Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < startMonth ? 1 : 0);
  const FUNDS = ['operating', 'reserve'], TRANSFER = '3900', add = (a, b) => ({ operating: a.operating + b.operating, reserve: a.reserve + b.reserve, total: a.total + b.total }), zero = { operating: 0, reserve: 0, total: 0 };
  // Every figure comes from the posted ledger, so the statements always agree with it.
  function statements(lines, accounts, budgets, p) {
    const by = new Map(accounts.map(a => [a.code, a])), unknown = lines.filter(l => !by.has(l.account.split(' ')[0])).length;
    const net = (from, to) => { const t = {}; for (const l of lines) if ((!from || l.entry_date >= from) && l.entry_date <= to) { const c = l.account.split(' ')[0]; t[c] = (t[c] || 0) + Number(l.debit_cents) - Number(l.credit_cents); } return t; };
    const rows = (t, kind, sign) => accounts.filter(a => a.kind === kind && a.code !== TRANSFER && t[a.code]).map(a => ({ code: a.code, name: a.name, ...zero, [a.fund]: sign * t[a.code], total: sign * t[a.code] })), sum = r => r.reduce(add, zero), minus = (a, b) => add(a, { operating: -b.operating, reserve: -b.reserve, total: -b.total });
    const result = t => { const income = rows(t, 'income', -1), expense = rows(t, 'expense', 1), totalIncome = sum(income), totalExpense = sum(expense); return { income, expense, totalIncome, totalExpense, net: minus(totalIncome, totalExpense) }; };
    const position = to => { const t = net('', to), assets = rows(t, 'asset', 1), liabilities = rows(t, 'liability', -1), equity = rows(t, 'equity', -1), totalAssets = sum(assets), totalLiabilities = sum(liabilities), earned = result(t).net;
      // Cash moved from one fund to the other is what keeps each fund in balance on its own.
      const transfers = minus(totalAssets, add(add(totalLiabilities, sum(equity)), earned)); return { assets, liabilities, equity, totalAssets, totalLiabilities, earned, transfers }; };
    const before = new Date(p.from + 'T12:00'); before.setDate(before.getDate() - 1); const now = position(p.to), was = position(iso(before)), t = net(p.from, p.to), income = result(t), fund = r => minus(add(r.equity.reduce(add, zero), add(r.earned, r.transfers)), zero);
    const moved = minus(now.transfers, was.transfers), balance = { ...now, prior: minus(now.earned, income.net), current: income.net, totalFunds: fund(now) };
    const plan = new Map(budgets.map(b => [b.account_id, Number(b.amount_cents)])), line = (a, actual, up) => { const annual = plan.get(a.id) || 0, toDate = Math.round(annual * p.months / 12), diff = up ? actual - toDate : toDate - actual; return { code: a.code, name: a.name, annual, toDate, actual, diff, pct: toDate ? diff / toDate : null }; };
    const group = (title, kind, f) => { const r = accounts.filter(a => a.kind === kind && a.fund === f && a.code !== TRANSFER).map(a => line(a, (kind === 'income' ? -1 : 1) * (t[a.code] || 0), kind === 'income')).filter(x => x.annual || x.actual), s = k => r.reduce((n, x) => n + x[k], 0), toDate = s('toDate'), diff = s('diff'); return { title, rows: r, total: { annual: s('annual'), toDate, actual: s('actual'), diff, pct: toDate ? diff / toDate : null } }; };
    const tr = by.get(TRANSFER), budget = [group('Operating income', 'income', 'operating'), group('Operating expenses', 'expense', 'operating'), ...(tr && (moved.reserve || plan.get(tr.id)) ? [(x => ({ title: 'Transfer to reserves', rows: [x], total: x }))(line({ ...tr, name: 'Transfer to reserves' }, moved.reserve, true))] : []), group('Reserve income', 'income', 'reserve'), group('Reserve expenses', 'expense', 'reserve')].filter(g => g.rows.length);
    return { balance, income, moved, budget, balanced: !unknown && now.transfers.total === (-(net('', p.to)[TRANSFER] || 0)) };
  }
  // Every line in the cash accounts, oldest first, with a running balance for each account.
  function register(lines, accounts, p) {
    const cash = accounts.filter(a => a.kind === 'asset' && a.code !== '1200');
    return cash.map(a => { const mine = lines.filter(l => l.account.split(' ')[0] === a.code && l.entry_date <= p.to).map((l, i) => [l, i]).sort(([x, i], [y, j]) => x.entry_date.localeCompare(y.entry_date) || i - j).map(([l]) => l), amount = l => Number(l.debit_cents) - Number(l.credit_cents); let run = mine.filter(l => l.entry_date < p.from).reduce((n, l) => n + amount(l), 0); const opening = run;
      return { code: a.code, name: a.name, opening, rows: mine.filter(l => l.entry_date >= p.from).map(l => ({ ...l, balance: run += amount(l) })), closing: run }; }).filter(a => a.opening || a.rows.length);
  }
  root.Logic = { period, fiscalYear, statements, register, FUNDS, ledger, usual, entryLines, cents, usd, iso, csv, unitsFromCsv, toCsv, status };
})(typeof window !== 'undefined' ? window : globalThis);
