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
  // The board dashboard: one column for each month and one for each year. Months with posted entries show actuals.
  // Later months show an equal share of that year's budget. The forecast assumes owners pay what they are billed.
  function monthly(lines, accounts, received, units, o) {
    const years = Array.from({ length: o.last - o.first + 1 }, (_, i) => o.first + i), n = years.length * 12, base = o.first * 12 + (o.start || 1) - 1, at = d => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1 - base, now = Math.min(n - 1, at(o.today)), fresh = () => new Array(n).fill(0), net = {}, before = {}, info = new Map(accounts.map(a => [a.code, a]));
    let start = Infinity;
    for (const l of lines) { const c = l.account.split(' ')[0], i = at(l.entry_date), v = Number(l.debit_cents) - Number(l.credit_cents); start = Math.min(start, i); if (i < 0) before[c] = (before[c] || 0) + v; else if (i < n) (net[c] = net[c] || fresh())[i] += v; }
    let cut = -1; for (const l of lines) { const i = at(l.entry_date); if (i <= now && i > cut) cut = i; }
    const plan = {}; for (const b of o.budgets || []) { const a = accounts.find(x => x.id === b.account_id), y = b.fiscal_year - o.first; if (a && y >= 0 && y < years.length) (plan[y] = plan[y] || {})[a.code] = Number(b.amount_cents); }
    const ahead = i => i > cut && !!plan[Math.floor(i / 12)], share = (c, i) => { const v = plan[Math.floor(i / 12)][c] || 0, k = i % 12; return Math.round(v * (k + 1) / 12) - Math.round(v * k / 12); };
    for (const a of accounts) if (a.kind === 'income' || a.kind === 'expense') for (let i = cut + 1; i < n; i++) if (ahead(i)) (net[a.code] = net[a.code] || fresh())[i] = (a.kind === 'income' ? -1 : 1) * share(a.code, i);
    const add = l => l.reduce((t, r) => t.map((v, i) => v + r[i]), fresh()), flow = (codes, sign) => add(codes.map(c => (net[c] || fresh()).map(v => sign * v))), codes = f => accounts.filter(f).map(a => a.code);
    const balance = (list, change) => { let run = list.reduce((t, c) => t + (before[c] || 0), 0); const m = flow(list, 1).map((v, i) => { run += ahead(i) ? change(i) : v; return ahead(i) || (i >= start && i <= cut) ? run : null; }); return m; };
    const fundChange = (fund, sign) => { const own = codes(a => (a.kind === 'income' || a.kind === 'expense') && a.fund === fund); return i => sign * share(TRANSFER, i) - own.reduce((t, c) => t + net[c][i], 0); };
    const money = m => years.map((_, y) => { const s = m.slice(y * 12, y * 12 + 12); return { months: s.map((v, i) => !v && !ahead(y * 12 + i) && (y * 12 + i > cut || y * 12 + i < start) ? null : v), year: !s.some(Boolean) && !ahead(y * 12 + 11) && (y * 12 > cut || y * 12 + 11 < start) ? null : s.reduce((t, v) => t + v, 0) }; });
    const held = m => years.map((_, y) => { const s = m.slice(y * 12, y * 12 + 12), k = s.filter(v => v !== null); return { months: s, year: k.length ? k[k.length - 1] : null }; });
    const rows = [], head = (label, sub) => rows.push({ label, head: sub ? 'sub' : 'main' }), line = (label, m, bold) => rows.push({ label, bold: !!bold, years: money(m) }), keep = (label, m, bold) => rows.push({ label, bold: !!bold, years: held(m) });
    const got = (f, planned) => { const m = fresh(); for (const r of received) if (f(r)) { const i = at(r.month); if (i >= 0 && i < n) m[i] += Number(r.amount_cents); } return m.map((v, i) => ahead(i) ? planned(i) : v); }, dues = r => r.kind === 'dues';
    keep('Operating cash', balance(codes(a => a.kind === 'asset' && a.fund === 'operating' && a.code !== '1200'), fundChange('operating', -1))); keep('Reserve fund', balance(codes(a => a.kind === 'asset' && a.fund === 'reserve'), fundChange('reserve', 1)));
    head('Income'); const billed = flow(['4000'], -1), ev = flow(['4310'], -1), re = flow(['4300'], -1), other = flow(codes(a => a.kind === 'income' && !['4000', '4310', '4300'].includes(a.code)), -1);
    line('Assessments billed', billed); if (other.some(Boolean)) line('Interest, fees and other income', other); head('Payments received', 1);
    const part = (u, i) => Math.round(billed[i] * (o.share ? o.share(u) : 1 / units.length)), rest = i => billed[i] - units.reduce((t, u) => t + part(u, i), 0), others = received.some(r => !r.unit_id);
    // Rounding cents go to the last unit, so the units always add up to the total.
    units.forEach((u, k) => line('Unit ' + u.label, got(r => dues(r) && r.unit_id === u.id, i => part(u, i) + (!others && k === units.length - 1 ? rest(i) : 0)))); if (others) line('Other units', got(r => dues(r) && !r.unit_id, rest)); line('Total received', got(dues, i => billed[i]), 1); keep('Balance due', balance(['1200'], () => 0), 1);
    head('Expense reimbursement'); line('EV charger, billed', ev); if (re.some(Boolean)) line('Other reimbursements, billed', re); line('Reimbursements billed', add([ev, re]), 1); line('Reimbursements received', got(r => !dues(r), i => ev[i] + re[i]), 1);
    head('Expenses'); const out = accounts.filter(a => a.kind === 'expense'), group = (s, title) => { const l = out.filter(a => (a.section || '') === s && (s || (net[a.code] || []).some(Boolean))); if (!l.length) return; if (title) head(title, 1); l.forEach(a => line(a.name, flow([a.code], 1))); };
    group('general'); group('maintenance', 'Maintenance and repairs'); group('utilities', 'Utilities'); group('capital', 'Capital improvements'); group('', 'Other expenses');
    const spent = flow(out.map(a => a.code), 1), income = add([billed, ev, re, other]); line('Total expenses', spent, 1); line('Net income or loss', income.map((v, i) => v - spent[i]), 1);
    const kind = i => ahead(i) ? 'Budget' : i >= start && i <= cut ? 'Actual' : '', kinds = Array.from({ length: n }, (_, i) => kind(i));
    return { years, rows, now, kinds, yearKinds: years.map((_, y) => { const k = new Set(kinds.slice(y * 12, y * 12 + 12)); return k.has('Budget') ? (k.has('Actual') ? 'Forecast' : 'Budget') : k.has('Actual') ? 'Actual' : ''; }), months: Array.from({ length: n }, (_, i) => { const k = base + i; return [Math.floor(k / 12), k % 12 + 1]; }) };
  }
  // The years a person chose to see: all, back:N (this year and N earlier ones), or FIRST-LAST.
  function visibleYears(years, choice, withNext, now) {
    const back = /^back:(\d+)$/.exec(choice), span = /^(\d{4})-(\d{4})$/.exec(choice);
    if (span) { const l = years.filter(y => y >= Number(span[1]) && y <= Number(span[2])); return l.length ? l : years; }
    return years.filter(y => (withNext || y <= now) && (!back || y >= now - Number(back[1])));
  }
  root.Logic = { visibleYears, monthly, period, fiscalYear, statements, register, FUNDS, ledger, usual, entryLines, cents, usd, iso, csv, unitsFromCsv, toCsv, status };
})(typeof window !== 'undefined' ? window : globalThis);
