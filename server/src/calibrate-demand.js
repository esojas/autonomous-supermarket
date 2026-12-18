import { buildCatalogue } from './catalogue.js';
import { DEMAND_CONFIG as cfg, generateDay } from './demand.js';
import { makeRng } from './rng.js';

const seed = Number(process.argv[2] ?? 1234);
const products = buildCatalogue();
const byId = Object.fromEntries(products.map((p) => [p.product_id, p]));
const rng = makeRng(seed);

const units = Object.fromEntries(products.map((p) => [p.product_id, 0]));
const catUnits = {}, hourly = Array(24).fill(0), missionCount = {};
let wkCust = 0, wkDays = 0, weCust = 0, weDays = 0, totalUnits = 0, totalCents = 0, totalCust = 0;
const events = [], weathers = { mild: 0, hot: 0, rain: 0 };

for (let day = 1; day <= 60; day++) {
  const { context, customers } = generateDay({ day, products, cfg, rng });
  if (context.is_weekend) { weCust += customers.length; weDays++; } else { wkCust += customers.length; wkDays++; }
  weathers[context.weather]++;
  if (context.event_label) events.push(`day ${day} (${customers.length} customers)`);
  for (const c of customers) {
    totalCust++; hourly[c.hour]++;
    missionCount[c.mission] = (missionCount[c.mission] ?? 0) + 1;
    for (const it of c.items) {
      const p = byId[it.product_id];
      units[p.product_id] += it.qty; totalUnits += it.qty;
      totalCents += it.qty * p.unit_price_cents;
      catUnits[p.category] = (catUnits[p.category] ?? 0) + it.qty;
    }
  }
}

console.log(`seed ${seed}`);
console.log(`customers/day: weekday ${(wkCust / wkDays).toFixed(0)}, weekend ${(weCust / weDays).toFixed(0)}`);
console.log(`units/basket ${(totalUnits / totalCust).toFixed(2)}, avg basket A$${(totalCents / totalCust / 100).toFixed(2)}, units/day ${(totalUnits / 60).toFixed(0)}`);
console.log('weather days', weathers, '| event days:', events.join(', ') || 'none');

const expCat = {};
for (const p of products) expCat[p.category] = (expCat[p.category] ?? 0) + p.expected_daily_units;
console.table(Object.keys(catUnits).map((k) => ({
  category: k, expected_per_day: expCat[k], realised_per_day: +(catUnits[k] / 60).toFixed(0),
  ratio: +(catUnits[k] / 60 / expCat[k]).toFixed(2),
})));
console.table(Object.entries(missionCount).map(([m, n]) => ({ mission: m, share: ((100 * n) / totalCust).toFixed(1) + '%' })));
console.log('customers by hour:', hourly.map((n) => Math.round(n / 60)).join(' '));

const off = products.map((p) => ({ id: p.product_id, name: p.name, expected: p.expected_daily_units,
  realised: +(units[p.product_id] / 60).toFixed(1), ratio: +(units[p.product_id] / 60 / p.expected_daily_units).toFixed(2) }))
  .filter((r) => r.ratio < 0.5 || r.ratio > 2);
console.log(off.length ? 'Products far from expected (ratio <0.5 or >2):' : 'No product is far from expected.');
if (off.length) console.table(off);