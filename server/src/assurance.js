import { HISTORY_TABLES } from './db.js';
import { CLIENT } from './catalogue.js';

const money = (c) => 'A$' + (c / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (x) => x.toLocaleString('en-AU');

export function assuranceReport(db, runId) {
  const run = db.prepare(`SELECT * FROM runs WHERE run_id=?`).get(runId);
  if (!run) throw new Error(`Unknown run ${runId}`);
  const days = JSON.parse(run.config_json).days;

  const bind = { run: runId };
  const n = (sql) => Object.values(db.prepare(sql).get(bind))[0] ?? 0;   // first column of first row
  const rows = (sql) => db.prepare(sql).all(bind);

  const checks = [];
  const add = (group, title, formula, pass, detail) =>
    checks.push({ group, title, formula, status: pass ? 'PASS' : 'FAIL', detail });

  // ---------------- History completeness ----------------
  const G1 = 'History completeness';
  const TABLES = ['customers', 'transactions', 'transaction_items', 'inventory_lots', 'inventory_movements',
    'replenishment_orders', 'cash_ledger', 'brain_events', 'lost_sales', 'daily_conditions'];
  const counts = Object.fromEntries(TABLES.map((t) => [t, n(`SELECT COUNT(*) FROM ${t} WHERE run_id=@run`)]));

  add(G1, 'Run completed', 'status = completed', run.status === 'completed', `${run.run_id} is ${run.status}`);

  const salesDays = n(`SELECT COUNT(DISTINCT day) FROM cash_ledger WHERE run_id=@run AND entry_type='SALES'`);
  add(G1, `${days}/${days} days retained`, 'a day record and a daily cash entry exist for every day',
    counts.daily_conditions === days && salesDays === days,
    `${counts.daily_conditions}/${days} day records, ${salesDays}/${days} daily cash entries`);

  const core = ['customers', 'transactions', 'transaction_items', 'inventory_movements',
    'replenishment_orders', 'cash_ledger', 'brain_events'];
  add(G1, 'Audit records retained', 'every core history table has rows for this run',
    core.every((t) => counts[t] > 0),
    Object.entries(counts).map(([k, v]) => `${k} ${num(v)}`).join(', '));

  const trg = new Set(db.prepare(`SELECT name FROM sqlite_master WHERE type='trigger'`).all().map((r) => r.name));
  const unprotected = HISTORY_TABLES.filter((t) => !trg.has(`${t}_no_update`) || !trg.has(`${t}_no_delete`));
  add(G1, 'History is append-only', 'database triggers block UPDATE/DELETE on every history table',
    unprotected.length === 0 && trg.has('runs_frozen'),
    unprotected.length ? `unprotected: ${unprotected.join(', ')}` : `${HISTORY_TABLES.length} history tables protected; run configuration frozen`);

  // ---------------- Client constraints ----------------
  const G2 = 'Client constraints';
  const openingCost = n(`SELECT COALESCE(SUM(unit_cost_cents * initial_qty),0) FROM run_products WHERE run_id=@run`);
  add(G2, 'Opening inventory within budget', 'Σ unit cost × initial quantity ≤ A$40,000',
    openingCost <= CLIENT.inventoryBudgetCents, `${money(openingCost)} of ${money(CLIENT.inventoryBudgetCents)}`);
  const openingLedger = n(`SELECT COALESCE(SUM(amount_cents),0) FROM cash_ledger WHERE run_id=@run AND entry_type='OPENING'`);
  add(G2, 'Opening operating cash', 'cash ledger opening entry = A$15,000',
    openingLedger === CLIENT.openingCashCents && run.opening_cash_cents === CLIENT.openingCashCents, money(openingLedger));

  // ---------------- Inventory reconciliation ----------------
  const G3 = 'Inventory reconciliation';
  const src = {
    opening:  n(`SELECT COALESCE(SUM(initial_qty),0) FROM run_products WHERE run_id=@run`),
    received: n(`SELECT COALESCE(SUM(ordered_qty),0) FROM replenishment_orders WHERE run_id=@run`),
    sold:     n(`SELECT COALESCE(SUM(qty),0) FROM transaction_items WHERE run_id=@run`),
    expired:  n(`SELECT COALESCE(SUM(json_extract(detail_json,'$.units')),0) FROM brain_events
                 WHERE run_id=@run AND event_type='EXPIRY_WRITEOFF'`),
  };
  const led = db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN movement_type='OPENING' THEN qty_delta END),0)  AS opening,
      COALESCE(SUM(CASE WHEN movement_type='RECEIPT' THEN qty_delta END),0)  AS received,
      COALESCE(-SUM(CASE WHEN movement_type='SALE'   THEN qty_delta END),0)  AS sold,
      COALESCE(-SUM(CASE WHEN movement_type='EXPIRY' THEN qty_delta END),0)  AS expired,
      COALESCE(SUM(qty_delta),0) AS closing
    FROM inventory_movements WHERE run_id=@run`).get(bind);
  const calc = src.opening + src.received - src.sold - src.expired;
  add(G3, 'Opening + received − sold − expired = closing',
    'each term from its own source table, compared with the stock ledger',
    calc === led.closing && ['opening', 'received', 'sold', 'expired'].every((k) => src[k] === led[k]),
    `${num(src.opening)} + ${num(src.received)} − ${num(src.sold)} − ${num(src.expired)} = ${num(calc)}; stock ledger closing = ${num(led.closing)}`);

  const badProducts = n(`SELECT COUNT(*) FROM run_products p WHERE p.run_id=@run AND (
      p.initial_qty
      + COALESCE((SELECT SUM(ordered_qty) FROM replenishment_orders o WHERE o.run_id=p.run_id AND o.product_id=p.product_id),0)
      - COALESCE((SELECT SUM(qty) FROM transaction_items i WHERE i.run_id=p.run_id AND i.product_id=p.product_id),0)
      - COALESCE((SELECT SUM(json_extract(detail_json,'$.units')) FROM brain_events e
                  WHERE e.run_id=p.run_id AND e.product_id=p.product_id AND e.event_type='EXPIRY_WRITEOFF'),0)
    ) != COALESCE((SELECT SUM(qty_delta) FROM inventory_movements m WHERE m.run_id=p.run_id AND m.product_id=p.product_id),0)`);
  add(G3, 'Every product reconciles', 'same equation, one product at a time', badProducts === 0,
    `${badProducts} of ${n(`SELECT COUNT(*) FROM run_products WHERE run_id=@run`)} products fail`);

  const negStock = n(`SELECT COUNT(*) FROM (SELECT SUM(qty_delta) OVER (PARTITION BY product_id ORDER BY movement_id) AS r
                      FROM inventory_movements WHERE run_id=@run) WHERE r < 0`);
  add(G3, 'No negative stock or overselling', 'running stock of every product ≥ 0 after every movement', negStock === 0,
    `${negStock} violations`);

  const expiredSold = n(`SELECT COUNT(*) FROM inventory_movements m
    JOIN inventory_lots l ON l.run_id=m.run_id AND l.lot_id=m.lot_id
    WHERE m.run_id=@run AND m.movement_type='SALE' AND l.expiry_day IS NOT NULL AND m.day >= l.expiry_day`);
  add(G3, 'No expired product sold', 'no sale on or after the lot expiry day', expiredSold === 0, `${expiredSold} violations`);

  const badLead = n(`SELECT COUNT(*) FROM inventory_movements m
    JOIN replenishment_orders o ON o.run_id=m.run_id AND o.order_id=m.ref_order_id
    WHERE m.run_id=@run AND m.movement_type='RECEIPT' AND m.day != o.day_placed + 1`);
  const badReceipts = n(`SELECT COUNT(*) FROM replenishment_orders o WHERE o.run_id=@run AND o.ordered_qty > 0
    AND o.ordered_qty != COALESCE((SELECT SUM(qty_delta) FROM inventory_movements m
        WHERE m.run_id=o.run_id AND m.ref_order_id=o.order_id AND m.movement_type='RECEIPT'),0)`);
  const lateOrders = n(`SELECT COUNT(*) FROM replenishment_orders WHERE run_id=@run AND day_placed >= ${days}`);
  add(G3, 'Replenishment follows the one-day lead time', 'every order arrives the next day, in full; none after Day 60',
    badLead === 0 && badReceipts === 0 && lateOrders === 0,
    `${badLead} late/early receipts, ${badReceipts} quantity mismatches, ${lateOrders} orders after Day ${days - 1}`);

  // ---------------- Revenue reconciliation ----------------
  const G4 = 'Revenue reconciliation';
  const rev = {
    txn:   n(`SELECT COALESCE(SUM(total_cents),0) FROM transactions WHERE run_id=@run`),
    daily: n(`SELECT COALESCE(SUM(amount_cents),0) FROM cash_ledger WHERE run_id=@run AND entry_type='SALES'`),
    lines: n(`SELECT COALESCE(SUM(line_total_cents),0) FROM transaction_items WHERE run_id=@run`),
  };
  const badDays = n(`SELECT COUNT(*) FROM (
      SELECT c.amount_cents AS ledger, COALESCE(t.total,0) AS txn
      FROM cash_ledger c LEFT JOIN (SELECT day, SUM(total_cents) AS total FROM transactions WHERE run_id=@run GROUP BY day) t
        ON t.day = c.day
      WHERE c.run_id=@run AND c.entry_type='SALES') WHERE ledger != txn`);
  add(G4, 'Daily revenue = sum of transaction totals', 'compared for each of the days', badDays === 0 && salesDays === days,
    `${badDays} of ${salesDays} days differ`);
  add(G4, `${days}-day revenue = sum of daily revenue`, 'Σ daily figures vs Σ transaction totals', rev.daily === rev.txn,
    `${money(rev.daily)} vs ${money(rev.txn)}`);
  const badTxns = n(`SELECT COUNT(*) FROM transactions t WHERE t.run_id=@run AND t.total_cents !=
      (SELECT SUM(line_total_cents) FROM transaction_items i WHERE i.run_id=t.run_id AND i.txn_id=t.txn_id)`);
  const badLines = n(`SELECT COUNT(*) FROM transaction_items WHERE run_id=@run AND line_total_cents != qty * unit_price_cents`);
  add(G4, 'Transaction totals = sum of their lines', 'and every line = quantity × unit price',
    badTxns === 0 && badLines === 0 && rev.lines === rev.txn, `${badTxns} bad transactions, ${badLines} bad lines`);

  // ---------------- Operating-cash reconciliation ----------------
  const G5 = 'Operating-cash reconciliation';
  const spent = n(`SELECT COALESCE(SUM(total_cost_cents),0) FROM replenishment_orders WHERE run_id=@run`);
  const lastBal = n(`SELECT balance_after_cents FROM cash_ledger WHERE run_id=@run ORDER BY entry_id DESC LIMIT 1`);
  const expectedCash = run.opening_cash_cents + rev.txn - spent;
  add(G5, 'Closing cash = opening + sales − replenishment', 'from runs, transactions and orders; compared with the ledger',
    expectedCash === lastBal, `${money(run.opening_cash_cents)} + ${money(rev.txn)} − ${money(spent)} = ${money(expectedCash)}; ledger closing = ${money(lastBal)}`);
  const badRun = n(`SELECT COUNT(*) FROM (SELECT amount_cents AS a, balance_after_cents AS b,
      LAG(balance_after_cents, 1, 0) OVER (ORDER BY entry_id) AS prev FROM cash_ledger WHERE run_id=@run) WHERE prev + a != b`);
  add(G5, 'Cash ledger running balance is consistent', 'each balance = previous balance + movement', badRun === 0, `${badRun} broken entries`);
  const overspend = n(`SELECT COUNT(*) FROM cash_ledger WHERE run_id=@run AND entry_type='REPLENISHMENT' AND balance_after_cents < 0`);
  add(G5, 'Spending never exceeded available cash', 'no order left the balance negative', overspend === 0, `${overspend} violations`);
  const unbooked = n(`SELECT COUNT(*) FROM replenishment_orders o WHERE o.run_id=@run AND o.total_cost_cents > 0
      AND NOT EXISTS (SELECT 1 FROM cash_ledger c WHERE c.run_id=o.run_id AND c.ref_order_id=o.order_id
                      AND c.amount_cents = -o.total_cost_cents)`);
  add(G5, 'Every order is booked once in the cash ledger', 'ledger entry = −order cost', unbooked === 0, `${unbooked} unmatched orders`);

  // ---------------- Business outcomes (disclosed, not integrity failures) ----------------
  const ev = Object.fromEntries(rows(`SELECT event_type, COUNT(*) AS c FROM brain_events WHERE run_id=@run GROUP BY event_type`)
    .map((r) => [r.event_type, r.c]));
  const minCash = n(`SELECT MIN(balance_after_cents) FROM cash_ledger WHERE run_id=@run`);
  const business_outcomes = [
    { label: 'Sold-out events (product-days at close)', value: ev.SOLD_OUT ?? 0 },
    { label: 'Low-stock events', value: ev.LOW_STOCK ?? 0 },
    { label: 'Expiry warnings', value: ev.EXPIRY_WARNING ?? 0 },
    { label: 'Expiry write-off events', value: ev.EXPIRY_WRITEOFF ?? 0 },
    { label: 'Slow-mover events', value: ev.SLOW_MOVER ?? 0 },
    { label: 'Cash-constrained orders', value: ev.CASH_CONSTRAINED ?? 0 },
    { label: 'Lowest cash balance', value: money(minCash) },
  ];

  const failures = checks.filter((c) => c.status === 'FAIL');
  return { run_id: runId, status: failures.length ? 'FAIL' : 'PASS', checks, failures, counts, business_outcomes };
}