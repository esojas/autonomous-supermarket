import { openDb } from './db.js';

const db = openDb();
const run = process.argv[2]
  ?? db.prepare(`SELECT run_id FROM runs WHERE status='completed' ORDER BY created_at DESC LIMIT 1`).get()?.run_id;

const s = db.prepare(`SELECT
  (SELECT COALESCE(SUM(total_cents),0) FROM transactions WHERE run_id=@run) AS revenue,
  (SELECT COALESCE(SUM(-m.qty_delta * l.unit_cost_cents),0) FROM inventory_movements m
     JOIN inventory_lots l ON l.run_id=m.run_id AND l.lot_id=m.lot_id
     WHERE m.run_id=@run AND m.movement_type='EXPIRY') AS writeoffs,
  (SELECT COALESCE(SUM(x.units_lost * (p.unit_price_cents - p.unit_cost_cents)),0) FROM lost_sales x
     JOIN run_products p ON p.run_id=x.run_id AND p.product_id=x.product_id WHERE x.run_id=@run) AS lost_margin`).get({ run });
const d = (c) => 'A$' + (c / 100).toFixed(2);
console.log(`${run}\nrevenue ${d(s.revenue)} | write-offs ${d(s.writeoffs)} | lost margin ${d(s.lost_margin)} | write-offs + lost margin = ${d(s.writeoffs + s.lost_margin)}`);
const show = (title, sql) => { console.log('\n' + title); console.table(db.prepare(sql).all({ run })); };

show('Slow-mover alerts by product', `
  SELECT e.product_id, p.name, COUNT(*) AS days_flagged, MIN(e.day) AS first_day, MAX(e.day) AS last_day,
         ROUND(AVG(json_extract(e.detail_json,'$.cover_days')),1) AS avg_cover_days
  FROM brain_events e JOIN run_products p ON p.run_id=e.run_id AND p.product_id=e.product_id
  WHERE e.run_id=@run AND e.event_type='SLOW_MOVER'
  GROUP BY e.product_id ORDER BY days_flagged DESC LIMIT 10`);

show('Biggest lost sales', `
  SELECT p.product_id, p.name, COUNT(*) AS days_short, SUM(s.units_lost) AS units_lost,
         ROUND(SUM(s.units_lost * p.unit_price_cents) / 100.0, 0) AS lost_revenue_aud
  FROM lost_sales s JOIN run_products p ON p.run_id=s.run_id AND p.product_id=s.product_id
  WHERE s.run_id=@run GROUP BY p.product_id ORDER BY lost_revenue_aud DESC LIMIT 8`);

show('Biggest write-offs', `
  SELECT p.product_id, p.name, SUM(-m.qty_delta) AS units,
         ROUND(SUM(-m.qty_delta * l.unit_cost_cents) / 100.0, 0) AS cost_aud
  FROM inventory_movements m
  JOIN inventory_lots l ON l.run_id=m.run_id AND l.lot_id=m.lot_id
  JOIN run_products p ON p.run_id=m.run_id AND p.product_id=m.product_id
  WHERE m.run_id=@run AND m.movement_type='EXPIRY'
  GROUP BY p.product_id ORDER BY cost_aud DESC LIMIT 8`);