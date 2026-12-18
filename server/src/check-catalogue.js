import { buildCatalogue, validateCatalogue, CLIENT } from './catalogue.js';

const products = buildCatalogue();
const result = validateCatalogue(products);
const dollars = (c) => (c / 100).toFixed(2);

const byCat = {};
for (const p of products) {
  const c = (byCat[p.category] ??= { n: 0, cost: 0, margin: 0 });
  c.n++;
  c.cost += p.unit_cost_cents * p.initial_qty;
  c.margin += (p.unit_price_cents - p.unit_cost_cents) / p.unit_price_cents;
}

console.table(
  Object.entries(byCat).map(([category, c]) => ({
    category,
    products: c.n,
    opening_cost: 'A$' + dollars(c.cost),
    avg_margin: ((100 * c.margin) / c.n).toFixed(0) + '%',
  }))
);
console.log(`Products: ${products.length}`);
console.log(`Opening inventory: A$${dollars(result.totalCents)} of A$${dollars(CLIENT.inventoryBudgetCents)}`);

if (result.ok) console.log('Catalogue OK');
else {
  console.log('PROBLEMS:');
  result.errors.forEach((e) => console.log(' -', e));
  process.exitCode = 1;
}