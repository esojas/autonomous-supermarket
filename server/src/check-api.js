// With the API running in another terminal (npm run dev), run: npm run api:check
const base = process.env.API ?? 'http://localhost:3001/api';
const sum = (rows, k) => rows.reduce((s, r) => s + r[k], 0);
let failed = 0;
const verdict = (label, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  ' + detail : ''}`);
};
async function get(path) {
  const res = await fetch(base + path);
  const body = await res.json();
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${body.error}`);
  return body;
}
const status = async (path, opts) => (await fetch(base + path, opts)).status;

const runs = await get('/runs');
verdict('a Submitted Run is selected', !!runs.submitted_run_id, runs.submitted_run_id ?? '(run: npm run submit -- <RUN_ID>)');
if (!runs.submitted_run_id) process.exit(1);

const biz = await get('/runs/submitted/business');
const ops = await get('/runs/submitted/operations');
const asr = await get('/runs/submitted/assurance');
const decl = await get('/runs/submitted/declaration');

// Each pair below is computed by two different queries; they must agree
verdict('assurance overall PASS', asr.status === 'PASS', `${asr.checks.length} checks`);
verdict('declaration: opening inventory within budget', decl.opening_inventory_cents <= decl.run.inventory_budget_cents);
verdict('inventory value bridge balances', biz.bridge.difference_cents === 0, `difference ${biz.bridge.difference_cents} cents`);
verdict('category revenue = total revenue', sum(biz.categories, 'revenue_cents') === biz.store.revenue_cents);
verdict('category units = total units', sum(biz.categories, 'units') === biz.store.units_sold);
verdict('product revenue = total revenue', sum(biz.products, 'revenue_cents') === biz.store.revenue_cents);
verdict('daily series revenue = total revenue', sum(biz.daily, 'revenue_cents') === biz.store.revenue_cents);
verdict('daily series customers = total customers', sum(biz.daily, 'customers') === biz.store.customers);
verdict('operations lists all 7 event types (zeros included)', ops.events.length === 7);
verdict('write-offs agree (operations vs business)', ops.totals.writeoff_cents === biz.store.writeoff_cents,
  `${ops.totals.writeoff_cents} vs ${biz.store.writeoff_cents}`);
verdict('closing inventory value agrees', ops.closing_inventory.value_cents === biz.store.closing_inventory_cents);
verdict('replenishment spend agrees (orders vs products vs bridge)',
  ops.replenishment.spend_cents === ops.totals.spend_cents && ops.replenishment.spend_cents === biz.bridge.purchases_cents);

// All 60 Daily Reports: each internally consistent, and together they must add up to the 60-day report
const tot = { customers: 0, transactions: 0, units: 0, revenue: 0, cogs: 0, expired: 0 };
const badDays = [];
let last;
for (let d = 1; d <= 60; d++) {
  const r = await get(`/runs/submitted/days/${d}`);
  tot.customers += r.summary.customers;
  tot.transactions += r.summary.transactions;
  tot.units += r.summary.units;
  tot.revenue += r.summary.revenue_cents;
  tot.cogs += r.summary.cogs_cents;
  tot.expired += r.inventory.expired;
  if (r.checks.some((c) => !c.pass)) badDays.push(d);
  last = r;
}
verdict('all 60 daily reports pass their own 3 checks', badDays.length === 0, badDays.length ? `days ${badDays.join(', ')}` : '');
verdict('sum of daily revenue = 60-day revenue', tot.revenue === biz.store.revenue_cents);
verdict('sum of daily customers = total customers', tot.customers === biz.store.customers);
verdict('sum of daily transactions = total transactions', tot.transactions === biz.store.transactions);
verdict('sum of daily units = total units sold', tot.units === biz.store.units_sold);
verdict('sum of daily COGS = 60-day COGS', tot.cogs === biz.store.cogs_cents);
verdict('sum of daily expired units = operations total', tot.expired === ops.totals.expired_units);
verdict('day 60 closing stock = closing inventory position', last.inventory.stock_close === ops.closing_inventory.units);
verdict('day 60 closing cash = report closing cash', last.cash.close_cents === biz.store.closing_cash_cents);

// Product trace
const prod = ops.products.find((p) => p.product_id === 'RTE03') ?? ops.products[0];
const trace = await get(`/runs/submitted/products/${prod.product_id}`);
verdict(`product timeline (${prod.product_id}) covers 60 days and ends at the reported closing stock`,
  trace.timeline.length === 60 && trace.timeline.at(-1).closing === prod.closing_units);

const fnd = await get('/findings');
const chain = ['observation', 'diagnosis', 'implication', 'recommendation'];
const filled = (v) => typeof v === 'string' && v.trim() !== '' && !/^TODO/i.test(v.trim());
verdict('findings were written for the Submitted Run', fnd.matches_submitted_run,
  `findings run: ${fnd.run_id ?? 'none'}`);
verdict('exactly three findings', fnd.findings.length === 3, `${fnd.findings.length} found`);
verdict('each finding has the full Observation → Evidence → Diagnosis → Implication → Recommendation chain',
  fnd.findings.every((f) => chain.every((k) => filled(f[k])) && f.evidence?.length > 0 && f.evidence.every((e) => filled(e.text))));
verdict('at least one finding is a problem, anomaly, trade-off or limitation', fnd.findings.some((f) => f.kind !== 'result'));

const claims = fnd.findings.flatMap((f) => f.evidence).filter((e) => e.verify);
const wrong = claims.filter((e) => !e.verified?.ok);
verdict(`every figure quoted in the findings matches the stored runs (${claims.length} checked)`,
  claims.length > 0 && wrong.length === 0,
  wrong.map((e) => `"${e.text.slice(0, 45)}…" actual ${e.verified?.actual}`).join('; '));

// Error handling and guardrails
verdict('unknown run returns 404', (await status('/runs/NOPE/business')) === 404);
verdict('day 0 and day 61 are rejected (400)',
  (await status('/runs/submitted/days/0')) === 400 && (await status('/runs/submitted/days/61')) === 400);
verdict('stress mode cannot be started from the API (400)',
  (await status('/runs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ brain: 'stress' }) })) === 400);

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll API checks passed');
process.exitCode = failed ? 1 : 0;