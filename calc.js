// HOA accounting rules. No page code here, so the same file runs in the browser and in the tests.
// Amounts are stored in dollars and added up in whole cents.
(function (root) {
  const c = v => Math.round((Number(v) || 0) * 100);
  const d = v => v / 100;
  const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);

  const CATEGORIES = ['Insurance', 'Landscaping', 'Water / sewer', 'Bookkeeping', 'Repairs and maintenance', 'Trash', 'Administrative / other'];

  // units: [{unit, prior, billed, paid}] -> totals that are safe to show to every owner
  function duesTotals(units) {
    const prior = sum(units, u => c(u.prior)), billed = sum(units, u => c(u.billed)), collected = sum(units, u => c(u.paid));
    return { priorOwed: d(prior), billed: d(billed), collected: d(collected), owed: d(prior + billed - collected) };
  }
  const unitBalance = u => d(c(u.prior) + c(u.billed) - c(u.paid));

  // A payment is outstanding at month end if it was issued by then and had not cleared by then.
  const outstandingAt = (payments, month) => payments.filter(p => p.date.slice(0, 7) <= month && !(p.cleared && p.cleared <= month));

  function summarize(id, m, payments, budget) {
    const mine = payments.filter(p => p.date.slice(0, 7) === id).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
    const spent = sum(mine, p => c(p.amount));
    const opEnd = c(m.opStart) + c(m.collected) - spent - c(m.transfer);
    const out = sum(outstandingAt(payments, id), p => c(p.amount));
    const opBank = c(m.opBank) + c(m.opTransit) - out;
    const resEnd = c(m.resStart) + c(m.transfer) + c(m.interest) - c(m.resSpent);
    const known = new Set(CATEGORIES);
    const lines = CATEGORIES.map(name => {
      const actual = sum(mine.filter(p => p.category === name || (name === 'Administrative / other' && !known.has(p.category))), p => c(p.amount));
      const plan = c(budget && budget.lines && budget.lines[name]);
      return { name, budget: d(plan), actual: d(actual), variance: d(actual - plan) };
    });
    const planned = sum(lines, l => c(l.budget));
    return {
      payments: mine, spent: d(spent), lines, planned: d(planned), hasBudget: !!budget,
      income: d(c(m.billed)), net: d(c(m.billed) - spent),
      op: { start: d(c(m.opStart)), collected: d(c(m.collected)), spent: d(spent), transfer: d(c(m.transfer)), end: d(opEnd), bank: d(c(m.opBank)), transit: d(c(m.opTransit)), outstanding: d(out), adjusted: d(opBank), difference: d(opBank - opEnd) },
      res: { start: d(c(m.resStart)), transfer: d(c(m.transfer)), interest: d(c(m.interest)), spent: d(c(m.resSpent)), end: d(resEnd), bank: d(c(m.resBank)), difference: d(c(m.resBank) - resEnd) },
      owed: d(c(m.owed))
    };
  }

  // Double-entry detail. Dues appear as totals, never by unit.
  function ledger(id, m, payments) {
    const last = new Date(Date.UTC(+id.slice(0, 4), +id.slice(5, 7), 0)).toISOString().slice(0, 10);
    const rows = [], post = (date, text, dr, cr, amount) => { if (c(amount)) rows.push({ date, text, account: dr, debit: d(c(amount)), credit: 0 }, { date, text, account: cr, debit: 0, credit: d(c(amount)) }); };
    post(id + '-01', 'Assessments billed', 'Assessments receivable', 'Assessment income', m.billed);
    post(last, 'Assessments received', 'Operating cash', 'Assessments receivable', m.collected);
    payments.filter(p => p.date.slice(0, 7) === id).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0)
      .forEach(p => post(p.date, (p.check ? 'Check ' + p.check + ', ' : '') + p.payee, p.category, 'Operating cash', p.amount));
    post(last, 'Transfer to reserve', 'Reserve contribution', 'Operating cash', m.transfer);
    post(last, 'Transfer from operating', 'Reserve cash', 'Reserve fund contributions', m.transfer);
    post(last, 'Reserve interest', 'Reserve cash', 'Interest income', m.interest);
    post(last, 'Reserve spending', 'Reserve expense', 'Reserve cash', m.resSpent);
    return { rows, debits: d(sum(rows, r => c(r.debit))), credits: d(sum(rows, r => c(r.credit))) };
  }

  const yearTo = (payments, month) => payments.filter(p => p.date.slice(0, 4) === month.slice(0, 4) && p.date.slice(0, 7) <= month);
  function vendorTotals(payments, month) {
    const by = new Map();
    for (const p of yearTo(payments, month)) {
      const v = by.get(p.payee) || { payee: p.payee, categories: [], count: 0, cents: 0, last: '' };
      if (!v.categories.includes(p.category)) v.categories.push(p.category);
      v.count++; v.cents += c(p.amount); if (p.date > v.last) v.last = p.date; by.set(p.payee, v);
    }
    return [...by.values()].sort((a, b) => b.cents - a.cents).map(({ cents, ...v }) => ({ ...v, total: d(cents) }));
  }
  function yearSpending(payments, month) {
    const t = {};
    for (const p of yearTo(payments, month)) { const k = CATEGORIES.includes(p.category) ? p.category : 'Administrative / other'; t[k] = (t[k] || 0) + c(p.amount); }
    return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, d(v)]));
  }

  function nextMonth(id) { let y = +id.slice(0, 4), m = +id.slice(5, 7) + 1; if (m > 12) { m = 1; y++; } return y + '-' + String(m).padStart(2, '0'); }

  root.HOA = { CATEGORIES, duesTotals, unitBalance, outstandingAt, summarize, ledger, nextMonth, vendorTotals, yearSpending };
})(typeof window !== 'undefined' ? window : globalThis);
