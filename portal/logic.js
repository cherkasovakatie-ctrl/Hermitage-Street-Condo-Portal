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
  // A date as YYYY-MM-DD, '' when the cell is empty, or null when it is not a real date.
  function moveIn(s) { if (!s) return ''; const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s), u = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s), [y, mo, d] = m ? m.slice(1) : u ? [u[3], u[1], u[2]] : []; if (!y) return null; const v = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`, t = new Date(v + 'T12:00'); return !isNaN(t) && iso(t) === v ? v : null; }
  function unitsFromCsv(text) {
    const [head, ...rows] = csv(text); if (!head) return { units: [], errors: ['The file is empty.'] };
    const at = n => head.findIndex(h => h.toLowerCase() === n), u = at('unit'), errors = [], seen = new Set();
    if (u < 0) return { units: [], errors: ['The first row needs a column named Unit. Address, Owner, Email and Move-in are optional.'] };
    const get = (r, n) => (at(n) < 0 ? '' : r[at(n)] || '');
    const units = rows.map((r, i) => { const x = { label: r[u] || '', address: get(r, 'address'), owner: get(r, 'owner'), email: get(r, 'email').toLowerCase(), movedIn: moveIn(get(r, 'move-in')) }; if (x.movedIn === null) errors.push(`Row ${i + 2} has a move-in date that does not look right. Write it as 2014-07-01 or 7/1/2014.`);
      if (!x.label) errors.push(`Row ${i + 2} has no unit.`); else if (seen.has(x.label)) errors.push(`Unit ${x.label} appears twice.`); seen.add(x.label);
      if (x.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.email)) errors.push(`Row ${i + 2} has an email that does not look right.`); if (x.email && !x.owner) errors.push(`Row ${i + 2} has an email but no owner name.`); return x; });
    return { units, errors };
  }
  // Formula-like text is quoted so a spreadsheet does not run it.
  const cell = v => { let t = String(v ?? ''); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(t)) t = "'" + t; return '"' + t.replace(/"/g, '""') + '"'; };
  const toCsv = rows => '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n');
  // Use over the last 12 months for one meter. Bills count back from the newest one, and days covered by two bills count once.
  function yearUse(bills) {
    const l = bills.filter(b => b.starts_on && b.ends_on && b.usage != null).sort((a, b) => a.starts_on.localeCompare(b.starts_on)); if (!l.length) return null;
    const n = d => Math.round(Date.parse(d + 'T00:00Z') / 864e5), last = Math.max(...l.map(b => n(b.ends_on))), used = l.filter(b => n(b.starts_on) >= last - 372); if (!used.length) return null;
    const days = new Set(), sum = k => used.reduce((t, b) => t + Number(b[k] || 0), 0); let twice = false, end = -Infinity;
    for (const b of used) { if (n(b.starts_on) < end) twice = true; end = Math.max(end, n(b.ends_on)); for (let d = n(b.starts_on); d <= n(b.ends_on); d++) days.add(d); }
    return { from: used[0].starts_on, to: used.reduce((t, b) => b.ends_on > t ? b.ends_on : t, ''), bills: used.length, days: days.size, usage: Math.round(sum('usage') * 100) / 100, cost: used.every(b => b.cost_cents != null) ? sum('cost_cents') : null, full: days.size >= 350, twice };
  }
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
    const plan = new Map(budgets.map(b => [b.account_id, b])), first = Number(p.from.slice(5, 7)), line = (a, actual, up) => { const b = plan.get(a.id), annual = Number(b?.amount_cents || 0), toDate = Array.from({ length: p.months }, (_, k) => portion(annual, b?.months, k, first)).reduce((t, v) => t + v, 0), diff = up ? actual - toDate : toDate - actual; return { code: a.code, name: a.name, annual, toDate, actual, diff, pct: toDate ? diff / toDate : null }; };
    const group = (title, kind, f) => { const r = accounts.filter(a => a.kind === kind && a.fund === f && a.code !== TRANSFER).map(a => line(a, (kind === 'income' ? -1 : 1) * (t[a.code] || 0), kind === 'income')).filter(x => x.annual || x.actual), s = k => r.reduce((n, x) => n + x[k], 0), toDate = s('toDate'), diff = s('diff'); return { title, rows: r, total: { annual: s('annual'), toDate, actual: s('actual'), diff, pct: toDate ? diff / toDate : null } }; };
    const tr = by.get(TRANSFER), budget = [group('Operating income', 'income', 'operating'), group('Operating expenses', 'expense', 'operating'), ...(tr && (moved.reserve || plan.get(tr.id)) ? [(x => ({ title: 'Transfer to reserves', rows: [x], total: x }))(line({ ...tr, name: 'Transfer to reserves' }, moved.reserve, true))] : []), group('Reserve income', 'income', 'reserve'), group('Reserve expenses', 'expense', 'reserve')].filter(g => g.rows.length);
    return { balance, income, moved, budget, balanced: !unknown && now.transfers.total === (-(net('', p.to)[TRANSFER] || 0)) };
  }
  // Every line in the cash accounts, oldest first, with a running balance for each account.
  function register(lines, accounts, p) {
    const cash = accounts.filter(a => a.is_cash);
    return cash.map(a => { const mine = lines.filter(l => l.account.split(' ')[0] === a.code && l.entry_date <= p.to).map((l, i) => [l, i]).sort(([x, i], [y, j]) => x.entry_date.localeCompare(y.entry_date) || i - j).map(([l]) => l), amount = l => Number(l.debit_cents) - Number(l.credit_cents); let run = mine.filter(l => l.entry_date < p.from).reduce((n, l) => n + amount(l), 0); const opening = run;
      return { code: a.code, name: a.name, opening, rows: mine.filter(l => l.entry_date >= p.from).map(l => ({ ...l, balance: run += amount(l) })), closing: run }; }).filter(a => a.opening || a.rows.length);
  }
  // The part of a yearly budget that falls in one month. k counts fiscal months from 0. months lists the calendar months it is due, or is empty for every month.
  function portion(annual, months, k, start = 1) { const due = months && months.length ? months.map(m => (m - start + 12) % 12).sort((a, b) => a - b) : Array.from({ length: 12 }, (_, i) => i), p = due.indexOf(k); return p < 0 ? 0 : Math.round(annual * (p + 1) / due.length) - Math.round(annual * p / due.length); }
  const code = l => l.account.split(' ')[0], signed = l => Number(l.debit_cents) - Number(l.credit_cents);
  // Turns ledger entries into money actually received and paid. A bill entered before it was paid counts on the day it is paid.
  // Returns [{ date, code, cents }]: code is an expense or income account, DUES for owner money posted by hand, OTHER for loans, prepaid items and the like, or EQUITY for opening balances.
  function cashEntries(lines, accounts) {
    const by = new Map(accounts.map(a => [a.code, a])), groups = new Map(), out = [], bills = [];
    for (const l of lines) if (l.source === undefined || l.source === 'entry') { const id = l.source_id ?? `${l.entry_date}|${l.entry}|${l.reference}`; if (!groups.has(id)) groups.set(id, { date: l.entry_date, ref: l.reference || '', lines: [] }); groups.get(id).lines.push(l); }
    const all = [...groups.values()].map(g => { const t = { cash: 0, owed: 0, due: 0, other: 0, equity: 0, cost: [], income: [] }; for (const l of g.lines) { const a = by.get(code(l)), v = signed(l); if (!a) t.other += v; else if (a.is_cash) t.cash += v; else if (a.code === '1200') t.due += v; else if (a.kind === 'asset') t.other += v; else if (a.kind === 'liability') t.owed += v; else if (a.kind === 'equity') t.equity += v; else if (a.kind === 'expense') t.cost.push([a.code, v]); else if (a.kind === 'income') t.income.push([a.code, v]); } return { ...g, ...t }; });
    // On the same day, bills come before payments.
    all.sort((a, b) => a.date.localeCompare(b.date) || a.owed - b.owed);
    const put = (date, c, cents) => { if (cents) out.push({ date, code: c, cents }); };
    for (const e of all) {
      const cost = e.cost.reduce((t, [, v]) => t + v, 0), income = e.income.reduce((t, [, v]) => t + v, 0);
      if (!e.cash && !e.owed) { if (cost + income === 0) [...e.cost, ...e.income].forEach(([c, v]) => put(e.date, c, v)); continue; }
      const unpaid = e.owed < 0 && cost > 0 ? Math.min(-e.owed, cost) : 0; let left = unpaid;
      const later = e.cost.map(([c, v], k) => { const x = k === e.cost.length - 1 ? left : Math.round(unpaid * v / (cost || 1)); left -= x; return [c, x]; });
      if (unpaid) bills.push({ ref: e.ref, total: unpaid, parts: later.filter(([, v]) => v) });
      e.cost.forEach(([c, v], k) => put(e.date, c, v - later[k][1])); if (e.cash) { e.income.forEach(([c, v]) => put(e.date, c, v)); put(e.date, 'DUES', e.due); put(e.date, 'OTHER', e.other); put(e.date, 'EQUITY', e.equity); }
      if (e.owed < 0 && e.cash) put(e.date, 'OTHER', e.owed + unpaid);
      // Which bill was paid: the same number, then the same amount, then the oldest.
      let pay = e.cash ? Math.max(0, e.owed) : 0;
      while (pay > 0 && bills.length) { const b = bills.find(x => e.ref && x.ref === e.ref) || bills.find(x => x.total === pay) || bills[0], use = Math.min(pay, b.total); let rest = use;
        b.parts = b.parts.map(([c, v], k) => { const x = k === b.parts.length - 1 ? rest : Math.round(use * v / b.total); rest -= x; put(e.date, c, x); return [c, v - x]; }); b.total -= use; pay -= use; if (!b.total) bills.splice(bills.indexOf(b), 1); }
      put(e.date, 'OTHER', pay);
    }
    return out;
  }
  // The board dashboard, on the cash basis: one column for each month and one for each year. Months with money in or out show actuals.
  // Later months show that year's budget. The forecast assumes owners pay what they are billed.
  function monthly(lines, accounts, received, units, o) {
    const years = Array.from({ length: o.last - o.first + 1 }, (_, i) => o.first + i), n = years.length * 12, start0 = o.start || 1, base = o.first * 12 + start0 - 1, at = d => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1 - base, now = Math.min(n - 1, at(o.today)), fresh = () => new Array(n).fill(0), by = new Map(accounts.map(a => [a.code, a])), codes = f => accounts.filter(f).map(a => a.code);
    const net = {}, before = {}, moved = {}; let start = Infinity, cut = -1, seen = -1;
    for (const l of lines) { const c = code(l), i = at(l.entry_date), v = signed(l); start = Math.min(start, i); if (i <= now) { seen = Math.max(seen, i); if (by.get(c)?.is_cash) cut = Math.max(cut, i); } if (i < 0) before[c] = (before[c] || 0) + v; else if (i < n) (net[c] = net[c] || fresh())[i] += v; }
    for (const e of cashEntries(lines, accounts)) { const i = at(e.date); if (i >= 0 && i < n) (moved[e.code] = moved[e.code] || fresh())[i] += e.cents; }
    const plan = {}; for (const b of o.budgets || []) { const a = accounts.find(x => x.id === b.account_id), y = b.fiscal_year - o.first; if (a && y >= 0 && y < years.length) (plan[y] = plan[y] || {})[a.code] = b; }
    const ahead = i => i > cut && !!plan[Math.floor(i / 12)], share = (c, i) => { const b = plan[Math.floor(i / 12)][c]; return b ? portion(Number(b.amount_cents), b.months, i % 12, start0) : 0; };
    const add = l => l.reduce((t, r) => t.map((v, i) => v + r[i]), fresh()), mix = (m, planned) => m.map((v, i) => ahead(i) ? planned(i) : v), planned = list => i => list.reduce((t, c) => t + share(c, i), 0);
    const flow = (list, sign) => mix(add(list.map(c => (moved[c] || fresh()).map(v => sign * v))), planned(list)), extra = c => (moved[c] || fresh()).map((v, i) => ahead(i) ? 0 : v);
    const balance = (list, change) => { let run = list.reduce((t, c) => t + (before[c] || 0), 0); return add(list.map(c => net[c] || fresh())).map((v, i) => { run += ahead(i) ? change(i) : v; return ahead(i) || (i >= start && i <= seen) ? run : null; }); };
    const fundChange = (fund, sign) => { const own = kind => codes(a => a.kind === kind && a.fund === fund); return i => sign * share(TRANSFER, i) + planned(own('income'))(i) - planned(own('expense'))(i); };
    const money = m => years.map((_, y) => { const s = m.slice(y * 12, y * 12 + 12); return { months: s.map((v, i) => !v && !ahead(y * 12 + i) && (y * 12 + i > seen || y * 12 + i < start) ? null : v), year: !s.some(Boolean) && !ahead(y * 12 + 11) && (y * 12 > seen || y * 12 + 11 < start) ? null : s.reduce((t, v) => t + v, 0) }; });
    const held = m => years.map((_, y) => { const s = m.slice(y * 12, y * 12 + 12), k = s.filter(v => v !== null); return { months: s, year: k.length ? k[k.length - 1] : null }; });
    const rows = [], head = (label, sub) => rows.push({ label, head: sub ? 'sub' : 'main' }), line = (label, m, bold) => rows.push({ label, bold: !!bold, years: money(m) }), keep = (label, m, bold) => rows.push({ label, bold: !!bold, years: held(m) });
    const got = (f, plannedPart) => { const m = fresh(); for (const r of received) if (f(r)) { const i = at(r.month); if (i >= 0 && i < n) m[i] += Number(r.amount_cents); } return mix(m, plannedPart); }, dues = r => r.kind === 'dues', nothing = () => 0;
    keep('Operating cash', balance(codes(a => a.is_cash && a.fund === 'operating'), fundChange('operating', -1))); keep('Reserve fund', balance(codes(a => a.is_cash && a.fund === 'reserve'), fundChange('reserve', 1)));
    head('Income'); const billed = mix((net['4000'] || fresh()).map(v => -v), planned(['4000'])), expected = i => ahead(i) ? billed[i] : 0;
    line('Assessments billed', billed); head('Payments received', 1);
    const part = (u, i) => Math.round(expected(i) * (o.share ? o.share(u) : 1 / units.length)), rest = i => expected(i) - units.reduce((t, u) => t + part(u, i), 0), others = received.some(r => !r.unit_id);
    // Rounding cents go to the last unit, so the units always add up to the total.
    units.forEach((u, k) => line('Unit ' + u.label, got(r => dues(r) && r.unit_id === u.id, i => part(u, i) + (!others && k === units.length - 1 ? rest(i) : 0)))); if (others) line('Other units', got(r => dues(r) && !r.unit_id, rest));
    const unnamed = add([extra('DUES'), extra('4000')]).map(v => -v || 0); if (unnamed.some(Boolean)) line('Not assigned to a unit', unnamed);
    const total = add([got(dues, expected), unnamed]); line('Total received', total, 1); keep('Balance due', balance(['1200'], nothing), 1);
    const special = add([got(r => r.kind === 'special_assessment', planned(['4010'])), extra('4010').map(v => -v)]), reCodes = ['4310', '4300'], ev = add([got(r => r.kind === 'ev_charging', planned(['4310'])), extra('4310').map(v => -v)]), re = add([got(r => r.kind === 'reimbursement', planned(['4300'])), extra('4300').map(v => -v)]), back = add([ev, re]);
    head('Expense reimbursement'); line('EV charger', ev); if (re.some(Boolean)) line('Other reimbursements', re); line('Total expense reimbursement', back, 1);
    const more = codes(a => a.kind === 'income' && !['4000', '4010'].includes(a.code) && !reCodes.includes(a.code)), other = flow(more, -1).map((v, i) => ahead(i) ? planned(more)(i) : v); if (other.some(Boolean)) line('Interest and other income', other, 1);
    head('Operating expenses'); const costs = accounts.filter(a => a.kind === 'expense'), paid = c => flow([c], 1), group = (s, title) => { const l = costs.filter(a => (a.section || '') === s && (s || paid(a.code).some(Boolean))); if (!l.length) return; if (title) head(title, 1); l.forEach(a => line(a.name, paid(a.code))); };
    group('general'); group('maintenance', 'Maintenance and repairs'); group('utilities', 'Utilities'); group('', 'Other expenses');
    const rest2 = extra('OTHER'); if (rest2.some(Boolean)) line('Other payments, such as prepaid items or loans', rest2);
    const spent = add([flow(costs.filter(a => a.section !== 'capital').map(a => a.code), 1), rest2]), capex = flow(costs.filter(a => a.section === 'capital').map(a => a.code), 1), operating = add([total, back, other]).map((v, i) => v - spent[i]);
    line('Total operating expenses', spent, 1); line('Net before CapEx', operating, 1); head('CapEx'); costs.filter(a => a.section === 'capital').forEach(a => line(a.name, paid(a.code))); line('Total CapEx', capex, 1); line('Special assessments received', special, 1); const result = operating.map((v, i) => v - capex[i] + special[i]); line('Net income or loss', result, 1);
    // Proof against the ledger: what came in minus what went out must equal the change in the bank accounts, month by month.
    const bank = add(codes(a => a.is_cash).map(c => net[c] || fresh())), opened = moved.EQUITY || fresh(), gaps = result.map((v, i) => i <= seen && !ahead(i) && bank[i] !== v - opened[i] ? i : -1).filter(i => i >= 0);
    const kinds = Array.from({ length: n }, (_, i) => ahead(i) ? 'Budget' : i >= start && i <= seen ? 'Actual' : '');
    return { years, rows, now, kinds, gaps, yearKinds: years.map((_, y) => { const k = new Set(kinds.slice(y * 12, y * 12 + 12)); return k.has('Budget') ? (k.has('Actual') ? 'Forecast' : 'Budget') : k.has('Actual') ? 'Actual' : ''; }), months: Array.from({ length: n }, (_, i) => { const k = base + i; return [Math.floor(k / 12), k % 12 + 1]; }) };
  }
  // The dashboard lines in short: each expense section is one line, which can be opened to its accounts.
  function overview(rows) {
    const find = l => rows.find(r => !r.head && r.label === l), plus = (a, b) => a === null ? b : b === null ? a : a + b, short = (l, label, bold) => { const r = find(l); return r ? [{ label, bold: !!bold, years: r.years }] : []; }, used = r => r.years.some(y => y.year);
    const from = rows.findIndex(r => r.head && r.label === 'Operating expenses'), groups = []; for (const r of rows.slice(from + 1)) { if (r.label === 'Total operating expenses') break; if (r.head) groups.push({ label: r.label, lines: [] }); else (groups.length ? groups : (groups.push({ label: 'General expenses', lines: [] }), groups)).at(-1).lines.push(r); }
    const sum = l => l[0].years.map((_, y) => ({ months: l[0].years[y].months.map((_, k) => l.reduce((t, r) => plus(t, r.years[y].months[k]), null)), year: l.reduce((t, r) => plus(t, r.years[y].year), null) }));
    return [...short('Operating cash', 'Operating cash'), ...short('Reserve fund', 'Reserve fund'), ...short('Balance due', 'Owed by owners'), ...short('Total received', 'Monthly dues received'), ...short('Total expense reimbursement', 'Reimbursements'), ...short('Interest and other income', 'Interest and other'),
      ...groups.filter(g => g.lines.some(used)).map(g => ({ label: g.label, bold: false, lines: g.lines.filter(used).map(r => ({ label: r.label, years: r.years })), years: sum(g.lines) })), ...short('Total operating expenses', 'Total operating expenses', 1), ...short('Net before CapEx', 'Net before CapEx', 1), ...short('Total CapEx', 'CapEx'), ...short('Special assessments received', 'Special assessments'), ...short('Net income or loss', 'Net income or loss', 1)];
  }
  // The years a person chose to see: all, back:N (this year and N earlier ones), or FIRST-LAST.
  function visibleYears(years, choice, withNext, now) {
    const back = /^back:(\d+)$/.exec(choice), span = /^(\d{4})-(\d{4})$/.exec(choice);
    if (span) { const l = years.filter(y => y >= Number(span[1]) && y <= Number(span[2])); return l.length ? l : years; }
    return years.filter(y => (withNext || y <= now) && (!back || y >= now - Number(back[1])));
  }
  // ---------- board review ----------
  const book = (lines, accountCode, to) => lines.filter(l => code(l) === accountCode && l.entry_date <= to).reduce((n, l) => n + signed(l), 0);
  // Unpaid assessments at the end of a period, by how many days they were late then.
  const LATE = [30, 60, 90, Infinity], DUES_KINDS = ['regular_assessment', 'special_assessment', 'opening_balance'];
  function aging(invoices, payments, allocations, to) {
    const got = new Map(payments.filter(p => !p.voided_at && p.received_on <= to).map(p => [p.id, 1])), paid = {}, units = {};
    for (const x of allocations) if (got.has(x.payment_id)) paid[x.invoice_id] = (paid[x.invoice_id] || 0) + Number(x.amount_cents);
    for (const i of invoices) { if (i.voided_at || i.due_on >= to || !DUES_KINDS.includes(i.kind)) continue; const owed = Number(i.amount_cents) - (paid[i.id] || 0); if (owed <= 0) continue; const days = Math.round((new Date(to + 'T12:00') - new Date(i.due_on + 'T12:00')) / 864e5), u = units[i.unit_id] ||= [0, 0, 0, 0, 0]; u[LATE.findIndex(n => days <= n)] += owed; u[4] += owed; }
    return units;
  }
  // Civil Code 5501: every director reviews it, or the treasurer and at least one other director do.
  const reviewed = (signers, treasurers, size) => { const n = new Set(signers).size; return !!size && n >= size || n >= 2 && signers.some(s => treasurers.includes(s)); };
  // US numbers are typed as (818) 555-0142 and stored as 10 digits. A number that starts with + keeps its country code.
  const usDigits = s => { const d = String(s ?? '').replace(/\D/g, ''); return d.length > 10 && d[0] === '1' ? d.slice(1) : d; };
  function phoneMask(s) { s = String(s ?? '').trim(); if (s[0] === '+') return '+' + s.replace(/\D/g, '').slice(0, 15); const d = usDigits(s).slice(0, 10); return d.length < 4 ? (d ? '(' + d : '') : `(${d.slice(0, 3)}) ${d.slice(3, 6)}${d.length > 6 ? '-' + d.slice(6) : ''}`; }
  // Returns the number to store, '' for an empty box, or null when the number is incomplete.
  function phoneValue(s) { s = String(s ?? '').trim(); if (!s) return ''; if (s[0] === '+') { const v = '+' + s.replace(/\D/g, ''); if (/^\+1[2-9]\d{2}[2-9]\d{6}$/.test(v)) return v.slice(2); return /^\+(?!1)[1-9]\d{7,14}$/.test(v) ? v : null; } const d = usDigits(s); return /^[2-9]\d{2}[2-9]\d{6}$/.test(d) ? d : null; }
  // ---------- imports ----------
  // A signed amount in cents, from forms such as 1,234.50, $45, (45.00), -45 or 45.00-. Null when it is not an amount.
  const toCents = v => { const t = String(v ?? '').replace(/[$,\s]/g, '').replace(/−/g, '-'); if (!t) return null; const neg = /^\(.*\)$/.test(t) || /^-|-$/.test(t), n = t.replace(/[()\-+]/g, ''); if (!/^(\d+(\.\d*)?|\.\d+)$/.test(n)) return null; const c = Math.round(Number(n) * 100); return neg ? -c : c; };
  // Reads 2026-12-31, 12/31/2026, 12/31/26, 20261231 and the day numbers Excel stores. Null when it is not a date.
  function anyDate(v) { const s = String(v ?? '').trim(), n = Number(s); let m;
    if (/^\d{5}(\.\d+)?$/.test(s) && n > 20000 && n < 80000) return new Date(Math.round((Math.floor(n) - 25569) * 864e5)).toISOString().slice(0, 10);
    if ((m = /^(\d{4})(\d\d)(\d\d)/.exec(s)) && /^\d{8}/.test(s)) return moveIn(`${m[1]}-${m[2]}-${m[3]}`) || null;
    if ((m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/.exec(s))) return moveIn(`${m[1]}/${m[2]}/${m[3].length === 2 ? '20' + m[3] : m[3]}`) || null;
    return moveIn(s.slice(0, 10)) || null; }
  // Long numbers, such as account numbers in bank descriptions, keep only their last four digits.
  const hideNumbers = t => String(t || '').replace(/\d(?:[ -]?\d){8,}/g, x => '…' + x.replace(/\D/g, '').slice(-4)).replace(/\s+/g, ' ').trim();
  // Finds the column for each need in the first rows, which may hold a report title instead of headings.
  const COLUMN = { entry_no: [/^(entry|journal|journal entry|je|trans|transaction|trx)\.? ?(no\.?|number|#|id)$/], date: [/^post(ing|ed)? date$/, /^date$/, /^(transaction|entry|effective|gl|trans) date$/], text: [/^(entry|description|memo\/description|entry description|transaction description)$/, /^(memo|payee|comments?|details?|particulars)$/], name: [/^(name|payee|vendor)$/],
    ref: [/^(ref|reference|num|number|no\.?|doc|document|check|check or slip|cheque)\.? ?(#|no\.?|number)?$/], account: [/^(distribution )?account( name| full name)?$/, /^(gl|ledger) account$/, /^category$/], debit: [/^debits?( amount)?$/, /^(withdrawals?|money out|paid out|payments?)( amount)?$/], credit: [/^credits?( amount)?$/, /^(deposits?|money in|paid in)( amount)?$/], balance: [/^(running |ending |available )?bal(ance|\.)?$/], amount: [/^(transaction )?amount( \(?usd\)?)?$/] };
  function columns(rows) { for (let n = 0; n < Math.min(rows.length, 25); n++) { const h = rows[n].map(c => String(c).toLowerCase().trim()), at = {}; for (const k in COLUMN) for (const r of COLUMN[k]) { const i = h.findIndex(c => r.test(c)); if (i >= 0) { at[k] = i; break; } } if (at.date != null && (at.amount != null || at.debit != null || at.credit != null)) return { at, from: n + 1 }; } return null; }
  // Turns a ledger file into balanced entries. Lines belong together by entry number, then by date, reference and text.
  function ledgerFromRows(rows) {
    const c = columns(rows); if (!c) return { entries: [], errors: ['The file needs columns named Date, Account, Debit and Credit.'] };
    const { at } = c, get = (r, k) => at[k] == null ? '' : String(r[at[k]] ?? '').trim(), lines = [], errors = []; let account = '', last = {}, skipped = 0;
    if (at.account == null && (at.debit == null || at.credit == null)) return { entries: [], errors: ['The file needs an Account column, or separate Debit and Credit columns.'] };
    rows.slice(c.from).forEach((r, i) => { const first = String(r.find(x => String(x).trim()) ?? '').trim(), filled = r.filter(x => String(x).trim()).length;
      if (/^(grand )?totals?\b/i.test(first) || /^(net change|beginning balance|ending balance|opening balance)/i.test(first) || r.some(x => /^(beginning|ending|opening) balance$/i.test(String(x).trim()))) { if (/balance/i.test(r.join(' '))) skipped++; return; }
      const raw = get(r, 'date'), d = anyDate(raw); if (at.account == null && !d) { if (filled <= 2) account = first; return; }
      const acc = at.account == null ? account : get(r, 'account'), dr = toCents(get(r, 'debit')) || 0, cr = toCents(get(r, 'credit')) || 0, am = at.debit == null && at.credit == null ? toCents(get(r, 'amount')) || 0 : 0, net = dr - cr + am;
      if (raw && !d) { errors.push(`Row ${c.from + i + 1} has a date that does not look right: ${raw}.`); return; } if (!net) return; if (!acc) { if (raw) errors.push(`Row ${c.from + i + 1} has no account.`); return; }
      // A journal report writes the date and number only on the first line of each entry.
      if (d) last = { d, no: get(r, 'entry_no'), ref: get(r, 'ref'), what: '' }; if (!last.d) { errors.push(`Row ${c.from + i + 1} has no date.`); return; }
      const name = at.name === at.text ? '' : get(r, 'name'), text = get(r, 'text'), what = hideNumbers([name, text].filter(Boolean).join(': ')); last.what ||= what;
      lines.push({ on: last.d, no: last.no, ref: hideNumbers(get(r, 'ref') || last.ref), what: what || last.what, account: acc, net }); });
    let open = lines; const entries = [], combined = [];
    for (const key of [l => l.no && [l.no, l.on], l => [l.on, l.ref, l.what], l => l.ref && [l.on, l.ref], l => [l.on]]) { const m = new Map(), rest = []; for (const l of open) { const k = key(l); if (!k) { rest.push(l); continue; } const s = JSON.stringify(k); m.has(s) ? m.get(s).push(l) : m.set(s, [l]); }
      for (const g of m.values()) { if (g.reduce((t, l) => t + l.net, 0) || g.length < 2) { rest.push(...g); continue; } const e = { on: g[0].on, ref: g.find(l => l.ref)?.ref || '', what: g.find(l => l.what)?.what || 'Imported entry', lines: g.map(l => ({ account: l.account, debit: Math.max(l.net, 0), credit: Math.max(-l.net, 0) })) }; if (key(g[0]).length === 1) combined.push(e.on); entries.push(e); } open = rest; }
    const bad = {}; for (const l of open) bad[l.on] = (bad[l.on] || 0) + l.net; const days = Object.entries(bad); if (days.length) errors.push(`Debits and credits are not equal on ${days.length} ${days.length === 1 ? 'day' : 'days'}: ${days.slice(0, 4).map(([d, n]) => `${d} (${usd(n)})`).join(', ')}.`);
    if (!entries.length && !errors.length) errors.push('The file has no entries.'); entries.sort((a, b) => a.on.localeCompare(b.on)); return { entries, errors, combined: combined.length, skipped };
  }
  // Turns a bank download into transactions. Money in is positive.
  function bankFromRows(rows) {
    let c = columns(rows); const first = rows[0] || [];
    if (!c && anyDate(first[0]) && toCents(first[1]) != null) c = { at: { date: 0, amount: 1, text: first.length - 1 }, from: 0 };
    if (!c) return { lines: [], errors: ['The file needs columns named Date, Description and Amount.'] }; const { at } = c, get = (r, k) => at[k] == null ? '' : String(r[at[k]] ?? '').trim(), lines = [], errors = [], kept = [];
    rows.slice(c.from).forEach((r, i) => { const raw = get(r, 'date'), d = anyDate(raw); if (!raw) return; const a = toCents(get(r, 'amount')), n = a != null ? a : Math.abs(toCents(get(r, 'credit')) || 0) - Math.abs(toCents(get(r, 'debit')) || 0); if (!n) return; if (!d) { errors.push(`Row ${c.from + i + 1} has a date that does not look right: ${raw}.`); return; }
      const ref = get(r, 'ref'), held = toCents(get(r, 'balance')); if (held != null) kept.push([d, held]); const text = [get(r, 'text'), at.name === at.text ? '' : get(r, 'name')].filter(Boolean).join(' '); lines.push({ on: d, what: hideNumbers([text || 'Bank transaction', /^\d{1,8}$/.test(ref) && Number(ref) && !text.includes(ref) ? '#' + ref : ''].filter(Boolean).join(' ')).slice(0, 300), amount: n }); });
    if (!lines.length && !errors.length) errors.push('The file has no transactions.');
    // The newest balance is on the first row when the bank lists the newest transaction first.
    const end = kept.length ? kept[0][0] > kept.at(-1)[0] ? kept[0] : kept.at(-1) : null, last = lines.reduce((t, l) => l.on > t ? l.on : t, ''); return { lines, errors, balance: end && end[0] === last ? end[1] : null, last };
  }
  function bankFromOfx(text) { const lines = text.split(/<STMTTRN>/i).slice(1).map(b => { const t = k => unxml((new RegExp(`<${k}>([^<\\r\\n]*)`, 'i').exec(b) || [])[1] || '').trim(), no = t('CHECKNUM'); return { on: anyDate(t('DTPOSTED')), amount: toCents(t('TRNAMT')), what: hideNumbers([...new Set([t('NAME'), t('MEMO')])].filter(Boolean).join(' ') + (no && Number(no) ? ' #' + no : '')).slice(0, 300) || 'Bank transaction' }; }).filter(l => l.on && l.amount); return { lines, errors: lines.length ? [] : ['The file has no transactions.'], balance: toCents(/<LEDGERBAL>[\s\S]*?<BALAMT>([^<\r\n]*)/i.exec(text)?.[1]), last: lines.reduce((t, l) => l.on > t ? l.on : t, '') }; }
  // Reads the first sheet of an Excel workbook. An .xlsx file is a zip archive of XML files.
  const unxml = s => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(d)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  async function xlsx(buffer) {
    const v = new DataView(buffer), at = {}; let e = v.byteLength - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('not a workbook');
    for (let n = v.getUint16(e + 10, true), p = v.getUint32(e + 16, true); n > 0; n--) { const len = v.getUint16(p + 28, true); at[new TextDecoder().decode(new Uint8Array(buffer, p + 46, len))] = [v.getUint16(p + 10, true), v.getUint32(p + 20, true), v.getUint32(p + 42, true)]; p += 46 + len + v.getUint16(p + 30, true) + v.getUint16(p + 32, true); }
    const read = async name => { if (!at[name]) return ''; const [how, size, o] = at[name], d = new Uint8Array(buffer, o + 30 + v.getUint16(o + 26, true) + v.getUint16(o + 28, true), size); return how ? new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text() : new TextDecoder().decode(d); };
    const text = x => unxml([...x.replace(/<rPh\b.*?<\/rPh>/gs, '').matchAll(/<t\b[^>]*?(?:\/>|>(.*?)<\/t>)/gs)].map(m => m[1] || '').join('')), strings = [...(await read('xl/sharedStrings.xml')).matchAll(/<si>(.*?)<\/si>/gs)].map(m => text(m[1]));
    const book = await read('xl/workbook.xml'), id = /<sheet\b[^>]*?r:id="([^"]+)"/.exec(book)?.[1], rel = [...(await read('xl/_rels/workbook.xml.rels')).matchAll(/<Relationship\b[^>]*>/g)].map(m => m[0]).find(r => r.includes(`Id="${id}"`)), target = /Target="([^"]+)"/.exec(rel || '')?.[1]?.replace(/^\//, '');
    const sheet = await read(target ? (target.startsWith('xl/') ? target : 'xl/' + target) : 'xl/worksheets/sheet1.xml'), col = r => [...r.replace(/\d/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
    return [...sheet.matchAll(/<row\b[^>]*?(?:\/>|>(.*?)<\/row>)/gs)].map(m => { const row = []; let next = 0; for (const x of (m[1] || '').matchAll(/<c\b([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) { const r = /\br="([A-Z]+)\d+"/.exec(x[1]), i = r ? col(r[1]) : next, t = /\bt="(\w+)"/.exec(x[1])?.[1], b = x[2] || '', w = /<v>(.*?)<\/v>/s.exec(b)?.[1]; next = i + 1; row[i] = (t === 's' ? strings[w] : t === 'inlineStr' ? text(b) : unxml(w || '')) || ''; } return Array.from(row, c => (c ?? '').trim()); }).filter(r => r.some(Boolean));
  }
  // Two descriptions are the same payee when their first words agree, ignoring dates, numbers and codes.
  const payee = t => String(t).toLowerCase().replace(/\b(ach|debit|credit|online|payment|pmt|purchase|pos|checkcard|withdrawal|deposit|transfer|to|from|the)\b/g, ' ').replace(/[^a-z ]/g, ' ').trim().split(/\s+/).filter(w => w.length > 2).slice(0, 2).join(' ');
  // For one bank line: the record already in the portal it most likely is, and the account the same payee was last posted to.
  function suggest(line, code, ledger, taken, days = 10) {
    const near = new Map(), gap = d => Math.abs(Date.parse(d) - Date.parse(line.posted_on)) / 864e5, k = payee(line.description); let acct = null;
    for (const l of ledger) { const c = l.account.split(' ')[0]; if (l.source !== 'invoice' && l.source_id && !taken.has(l.source_id) && c === code && gap(l.entry_date) <= days) { const x = near.get(l.source_id) || { l, net: 0 }; x.net += Number(l.debit_cents) - Number(l.credit_cents); near.set(l.source_id, x); } else if (k && l.source === 'entry' && !acct && c !== code && payee(l.entry) === k && Number(l.debit_cents) > 0 === line.amount_cents < 0) acct = l.account; }
    return { found: [...near.values()].filter(x => x.net === Number(line.amount_cents)).sort((a, b) => gap(a.l.entry_date) - gap(b.l.entry_date)).slice(0, 5).map(x => x.l), account: acct };
  }
  // The bank's own register. Balances are worked out from the newest statement balance, and two balances that disagree show a gap.
  function bankBook(lines, anchors, p) {
    const l = [...lines].sort((a, b) => a.posted_on.localeCompare(b.posted_on) || b.amount_cents - a.amount_cents), sum = (from, to) => l.reduce((t, x) => x.posted_on > from && x.posted_on <= to ? t + x.amount_cents : t, 0), known = anchors.filter(a => a.balance_cents != null).sort((a, b) => a.balance_on.localeCompare(b.balance_on)), end = known.at(-1), at = d => !end ? null : d <= end.balance_on ? end.balance_cents - sum(d, end.balance_on) : end.balance_cents + sum(end.balance_on, d);
    const before = new Date(p.from + 'T12:00'); before.setDate(before.getDate() - 1); const opening = at(iso(before)); let run = opening; const rows = l.filter(x => x.posted_on >= p.from && x.posted_on <= p.to).map(x => ({ ...x, balance: run === null ? null : run += x.amount_cents }));
    return { opening, closing: run, rows, gaps: known.slice(1).filter((a, i) => a.balance_cents - known[i].balance_cents !== sum(known[i].balance_on, a.balance_on)).map(a => [known[known.indexOf(a) - 1].balance_on, a.balance_on]) };
  }
  // ---------- details read from a document ----------
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'], BRANDS = ['Lennox', 'Bradford White', 'Rheem', 'Ruud', 'A. O. Smith', 'State Water Heaters', 'Navien', 'Rinnai', 'Noritz', 'Trane', 'Carrier', 'Goodman', 'Bryant', 'York', 'Daikin', 'Mitsubishi Electric', 'American Standard', 'Amana', 'Milgard', 'Andersen', 'Pella', 'Jeld-Wen', 'Simonton', 'ChargePoint', 'Tesla', 'Whirlpool', 'Samsung', 'LG', 'Bosch', 'GE Appliances', 'Kohler', 'Moen'];
  // Every date in a line, in order. A date printed with the time beside it is when the page was printed, so it is left out.
  function datesIn(t) { const out = [], put = (m, y, mo, d) => { if (/^,? \d{1,2}:\d\d/.test(t.slice(m.index + m[0].length))) return; const v = moveIn(`${mo}/${d}/${String(y).length === 2 ? '20' + y : y}`); if (v && v > '1970') out.push([m.index, v]); };
    for (const m of t.matchAll(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})\b/g)) put(m, m[3], m[1], m[2]); for (const m of t.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) put(m, m[1], m[2], m[3]);
    for (const m of t.matchAll(/\b([A-Z][a-z]{2})[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})\b/gi)) { const k = MONTHS.indexOf(m[1].toLowerCase()); if (k >= 0) put(m, m[3], k + 1, m[2]); } for (const m of t.matchAll(/\b(\d{1,2}) ([A-Z][a-z]{2})[a-z]*\.? (\d{4})\b/gi)) { const k = MONTHS.indexOf(m[2].toLowerCase()); if (k >= 0) put(m, m[3], k + 1, m[1]); }
    return out.sort((a, b) => a[0] - b[0]).map(x => x[1]); }
  const later = (d, years, months = 0) => { const [y, m, n] = d.split('-').map(Number), last = new Date(y + years, m - 1 + months + 1, 0).getDate(), v = new Date(y + years, m - 1 + months, Math.min(n, last)); return iso(v); };
  function readFacts(text) {
    const l = (text || []).map(t => t.replace(/\u00a0/g, ' ').trim()).filter(Boolean), all = l.join('\n'), near = re => { for (let i = 0; i < l.length; i++) { const m = re.exec(l[i]); if (!m) continue; const d = datesIn(l[i].slice(m.index))[0] || datesIn(l[i + 1] || '')[0] || datesIn(l[i + 2] || '')[0]; if (d) return d; } return null; };
    const money = t => [...t.matchAll(/\$ ?(\d[\d,]*(?:\.\d{2})?)(?!\d)|(?<![\d.,])(\d{1,3}(?:,\d{3})*\.\d{2})(?!\d)/g)].map(m => toCents(m[1] || m[2])).filter(c => c > 0);
    let total = null; for (const re of [/\b(grand|invoice|order|job|contract) total\b/i, /^\W*total\b(?! (savings|items|qty|hours))/i, /\b(total (due|paid|charged|amount)|amount (paid|charged|due))\b/i, /\b(?<!sub-?\s?)total\b/i]) { for (let i = 0; i < l.length && total === null; i++) if (re.test(l[i]) && !/sub-? ?total|savings|financ|tax\b.*total|total.*\btax/i.test(l[i])) total = money(l[i]).at(-1) ?? (/^[\W\d$,.]+$/.test(l[i + 1] || '') ? money(l[i + 1])[0] : null) ?? null; if (total !== null) break; }
    const top = l.slice(0, 25).join('\n'), estimate = /\b(estimate|quote|quotation|proposal)\b/i.test(top) && !/\b(invoice|receipt)\b/i.test(top), brand = BRANDS.find(b => new RegExp(`(?<![\\w@.])${b.replace(/\. ?/g, '\\.? ?')}(?![\\w@])`, b.length < 4 ? '' : 'i').test(all)) || null;
    const company = l.map(t => /^(?:dealer|contractor|installer|installed by)\s*:\s*([^:]{4,59})$/i.exec(t)?.[1].trim()).find(Boolean) || l.slice(0, 20).flatMap(t => t.split(/ {2,}/)).map(t => t.trim()).find(t => t.length > 3 && t.length < 60 && !/^['"‘“]/.test(t) && /\b(LLC|Inc|Corp|Company|Services?|Plumbing|Heating|Electric|Construction|Roofing|Windows|Depot|Lowe['’]?s|Costco|Best Buy|Hardware|Mechanical|Contractors?)\b\.?/i.test(t) && !/[@:$•]|\b(bill|ship|job|description|dear|thank|qty|service address)\b/i.test(t) && !/^(services?|windows|heating|electric|company)$/i.test(t)) || null;
    const code = t => (t && /\d/.test(t) && /[A-Z]/i.test(t) ? t.replace(/[.,]$/, '') : null), h = l.findIndex(t => /serial/i.test(t) && /model/i.test(t) && !/\d{4}/.test(t)), cells = h >= 0 ? (l[h + 1] || '').split(/\s+/).filter(t => /^[A-Z0-9-]{6,}$/.test(t) && /\d/.test(t) && /[A-Z]/.test(t)) : [];
    const serial = code(/\bserial\s*(?:#|no\.?|number)?\s*[:#]?\s*([A-Z0-9-]{6,})/i.exec(all)?.[1]) || cells.find(t => !t.includes('-')) || null, model = code(/\bmodel\s*(?:#|no\.?|number)?\s*[:#]+\s*([A-Z0-9][A-Z0-9-]{4,})/i.exec(all)?.[1]) || cells.find(t => t !== serial) || null;
    const found = near(/\b(install(ation|ed)?|complet(ed|ion)|invoice|service|order|purchase|sale|receipt|transaction|estimate|issued?) date\b/i) || (total !== null ? near(/\bdate\b/i) || datesIn(all)[0] || null : null), years = Math.max(0, ...l.filter((t, i) => /warrant/i.test(t) || /warrant/i.test(l[i - 1] || '')).flatMap(t => [...t.matchAll(/\b(\d{1,2})[ -]*(?:years?|yrs?)\b/gi)].map(m => Number(m[1]))).filter(n => n <= 50));
    const date = found && found <= new Date().toISOString().slice(0, 10) ? found : null, warranty = near(/\bwarranty (expir\w*|ends?|until|through)\b/i) || (years && date ? later(date, years) : null);
    // An insurance policy runs for exactly six or twelve months, which finds its dates on any form.
    let start = null, end = null; if (/\b(polic(y|ies)|insur(ance|ed|er))\b/i.test(all)) { const d = [...new Set(l.flatMap(datesIn))].sort(); for (const a of d) { const b = [later(a, 1), later(a, 0, 6)].find(x => d.includes(x)); if (b) { start = a; end = b; } } end ||= near(/\bexpir\w*|policy end/i); start ||= end && near(/\beffective|policy (start|period)/i); if (start && end && start >= end) start = null; }
    return { total, estimate, date, brand, company, model, serial, warranty, warrantyYears: years || null, start, end };
  }
  // A usual lifespan for common work, to start from.
  const usualLife = t => ([[/tankless/i, 20], [/water heater/i, 10], [/hvac|furnace|air condition|\bac\b|heat pump|heating/i, 15], [/window/i, 25], [/flat roof|roof coat/i, 10], [/roof/i, 20], [/stucco/i, 50], [/exterior paint|building paint/i, 8], [/paint/i, 7], [/dishwasher|disposal|microwave/i, 10], [/refrigerator|washer|dryer|range|oven|stove/i, 13], [/carpet/i, 10], [/hardwood/i, 50], [/laminate|vinyl floor/i, 20], [/ev charger|charging/i, 10], [/garage door/i, 20]].find(([r]) => r.test(t)) || [])[1] || null;
  // When a yearly filing is due, moved to Monday when it falls on a weekend. The Statement of Information depends on the registration date, so it has no date here.
  // The next date for repeating work, counted from the day it was done. Short months keep their last day.
  const nextDue = (done, months, monthOnly) => { const [y, m, d] = done.split('-').map(Number), t = y * 12 + m - 1 + months, a = Math.floor(t / 12), b = t % 12 + 1; return `${a}-${String(b).padStart(2, '0')}-${String(monthOnly ? 1 : Math.min(d, new Date(a, b, 0).getDate())).padStart(2, '0')}`; };
  // Equal monthly payments in whole cents. The last payment takes up the rounding.
  const amortize = (cents, rate, months, first) => {
    const i = rate / 1200, payment = Math.round(i ? cents * i / (1 - (1 + i) ** -months) : cents / months), rows = []; let left = cents;
    for (let n = 1; n <= months && left > 0; n++) { const interest = Math.round(left * i), principal = n === months ? left : Math.min(left, payment - interest); left -= principal; rows.push({ n, on: nextDue(first, n - 1), payment: interest + principal, interest, principal, left }); }
    const sum = k => rows.reduce((t, r) => t + r[k], 0); return { payment, rows, interest: sum('interest'), total: sum('payment'), ends: rows.at(-1).on };
  };
  const filingDue = (kind, year, startMonth = 1) => {
    const end = startMonth - 1 || 12, y = startMonth === 1 ? year : year + 1, d = kind === '1099' ? new Date(Date.UTC(year + 1, 0, 31)) : ['federal', 'state'].includes(kind) ? new Date(Date.UTC(y, end + 3, 15)) : null; if (!d) return null;
    const w = d.getUTCDay(); d.setUTCDate(d.getUTCDate() + (w === 6 ? 2 : w === 0 ? 1 : 0)); return d.toISOString().slice(0, 10);
  };
  // What a tax form is and the year it covers, from its own words.
  const taxFacts = lines => {
    const t = [].concat(lines).join(' '), filing = /statement of information|\bSI-?100\b|\bSI-?CID\b/i.test(t) ? 'sos' : /california form\s*(100|199|109)|franchise tax board/i.test(t) ? 'state' : /\b1120(-?H)?\b/i.test(t) ? 'federal' : /1099-?(NEC|MISC)/i.test(t) ? '1099' : null; if (!filing) return {};
    const y = filing === 'sos' ? null : (/(?:calendar|taxable|tax) year\D{0,15}(20\d\d)/i.exec(t) || /\b(20\d\d)\b/.exec(t) || [])[1]; return { filing, for_year: y ? Number(y) : null };
  };
  root.Logic = { yearUse, amortize, nextDue, filingDue, taxFacts, readFacts, datesIn, usualLife, later, toCents, anyDate, hideNumbers, ledgerFromRows, bankFromRows, bankFromOfx, bankBook, xlsx, payee, suggest, overview, book, aging, reviewed, monthEnd, phoneMask, phoneValue, portion, cashEntries, visibleYears, monthly, period, fiscalYear, statements, register, FUNDS, ledger, usual, entryLines, cents, usd, iso, csv, unitsFromCsv, toCsv, status };
})(typeof window !== 'undefined' ? window : globalThis);
