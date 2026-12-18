import { openDb } from './db.js';
import { buildCatalogue } from './catalogue.js';
import { runSimulation } from './engine.js';
import { getBrain } from './brains.js';
import { assuranceReport } from './assurance.js';


const seed = Number(process.argv[2] ?? 1234);
const mode = process.argv[3] ?? 'brain';   // brain | baseline | stress
const brain = getBrain(mode);
const label = process.argv[4] ?? mode;


const db = openDb();
const t0 = Date.now();
const res = runSimulation(db, { seed, products: buildCatalogue(), brain, label });
console.log(`${res.runId} (${mode}) completed in ${Date.now() - t0} ms\n`);

const one = (sql) => db.prepare(sql).get(res.runId, res.runId, res.runId);
const dollars = (c) => 'A$' + (c / 100).toFixed(2);
const verdict = (label, ok, detail) => console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  ${detail}`);


// Headline numbers
const h = one(`SELECT
  (SELECT COUNT(*) FROM customers WHERE run_id=?) AS customers,
  (SELECT COUNT(*) FROM transactions WHERE run_id=?) AS txns,
  (SELECT SUM(total_cents) FROM transactions WHERE run_id=?) AS revenue`);
console.log(`customers ${h.customers}, transactions ${h.txns}, revenue ${dollars(h.revenue)}`);
const x = db.prepare(`SELECT
  (SELECT COALESCE(SUM(-qty_delta),0) FROM inventory_movements WHERE run_id=? AND movement_type='EXPIRY') AS expired_units,
  (SELECT COALESCE(SUM(units_lost),0) FROM lost_sales WHERE run_id=?) AS lost_units,
  (SELECT COUNT(*) FROM replenishment_orders WHERE run_id=? AND cash_constrained=1) AS constrained`)
  .get(res.runId, res.runId, res.runId);
console.log(`expired units ${x.expired_units}, lost units ${x.lost_units}, cash-constrained orders ${x.constrained}\n`);

const w = db.prepare(`SELECT COALESCE(SUM(-m.qty_delta * l.unit_cost_cents),0) AS v FROM inventory_movements m
  JOIN inventory_lots l ON l.run_id=m.run_id AND l.lot_id=m.lot_id
  WHERE m.run_id=? AND m.movement_type='EXPIRY'`).get(res.runId).v;
const ls = db.prepare(`SELECT COALESCE(SUM(s.units_lost * p.unit_price_cents),0) AS v FROM lost_sales s
  JOIN run_products p ON p.run_id=s.run_id AND p.product_id=s.product_id WHERE s.run_id=?`).get(res.runId).v;
console.log(`write-offs ${dollars(w)}, lost-sales revenue ${dollars(ls)}, closing stock ${res.onHandTotal} units`);
const lm = db.prepare(`SELECT COALESCE(SUM(s.units_lost * (p.unit_price_cents - p.unit_cost_cents)),0) AS v
  FROM lost_sales s JOIN run_products p ON p.run_id=s.run_id AND p.product_id=s.product_id WHERE s.run_id=?`).get(res.runId).v;
console.log(`lost-sales MARGIN ${dollars(lm)}  |  write-offs + lost margin = ${dollars(w + lm)}`);
console.table(db.prepare(`SELECT event_type, COUNT(*) AS events, COUNT(DISTINCT product_id) AS products
  FROM brain_events WHERE run_id=? GROUP BY event_type ORDER BY events DESC`).all(res.runId));

const rep = assuranceReport(db, res.runId);
console.log(`\nAssurance: ${rep.status} (${rep.checks.filter((c) => c.status === 'PASS').length}/${rep.checks.length} checks passed)`);
for (const f of rep.failures) console.log(`  FAIL ${f.title}: ${f.detail}`);