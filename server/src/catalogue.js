// Client-imposed constraints (cents). Straight from the brief.
export const CLIENT = {
  inventoryBudgetCents: 40_000 * 100,
  openingCashCents: 15_000 * 100,
};

const NON_PERISHABLE_COVER_DAYS = 12;
const FAST_MOVER_COVER_DAYS = 16;
const FAST_MOVER_THRESHOLD = 40;

const COST_FACTOR = 1.3;

// Perishables: hold ~40% of shelf life, but never less than 1 day or more than 7.
// Non-perishables: 12 days, or 16 for fast movers (stockouts there are the most visible).
export function coverDays(shelfLife, dailyUnits) {
  if (shelfLife == null)
    return dailyUnits >= FAST_MOVER_THRESHOLD ? FAST_MOVER_COVER_DAYS : NON_PERISHABLE_COVER_DAYS;
  return Math.min(7, Math.max(1, 0.4 * shelfLife));
}

export const openingStockPolicy = () =>
  `Opening quantity = expected daily units × cover days. Shelf-stable products: ${NON_PERISHABLE_COVER_DAYS} days of cover (${FAST_MOVER_COVER_DAYS} days for products expected to sell ${FAST_MOVER_THRESHOLD}+ units a day). Perishables: 40% of shelf life, between 1 and 7 days. Opening stock is funded by the A$40,000 inventory budget, not by operating cash.`;

// [id, name, category, cost $, price $, shelfLifeDays|null, expectedDailyUnits]
const ROWS = [
  // Pantry
  ['PAN01', 'Spaghetti Pasta 500g', 'Pantry', 1.10, 1.90, null, 18],
  ['PAN02', 'White Rice 1kg', 'Pantry', 1.60, 2.80, null, 12],
  ['PAN03', 'Pasta Sauce 500g', 'Pantry', 1.80, 3.20, null, 15],
  ['PAN04', 'Canned Tomatoes 400g', 'Pantry', 0.80, 1.50, null, 21],
  ['PAN05', 'Canned Tuna 95g', 'Pantry', 1.00, 1.90, null, 24],
  ['PAN06', 'Breakfast Cereal 500g', 'Pantry', 3.20, 5.50, null, 12],
  ['PAN07', 'Instant Noodle Cup 65g', 'Pantry', 1.00, 2.20, null, 42],
  ['PAN08', 'Peanut Butter 375g', 'Pantry', 2.40, 4.20, null, 9],
  ['PAN09', 'Olive Oil 500ml', 'Pantry', 5.50, 9.00, null, 6],
  // Drinks
  ['DRK01', 'Still Water 600ml', 'Drinks', 0.60, 2.00, null, 165],
  ['DRK02', 'Cola 600ml', 'Drinks', 1.40, 3.50, null, 105],
  ['DRK03', 'Orange Juice Chilled 1L', 'Drinks', 2.20, 4.20, 14, 24],
  ['DRK04', 'Sparkling Water 1.25L', 'Drinks', 1.00, 2.50, null, 30],
  ['DRK05', 'Iced Coffee 500ml', 'Drinks', 2.00, 4.30, 21, 60],
  ['DRK06', 'Energy Drink 250ml', 'Drinks', 1.60, 3.80, null, 75],
  ['DRK07', 'Sports Drink 600ml', 'Drinks', 1.50, 3.50, null, 45],
  ['DRK08', 'Instant Coffee 100g', 'Drinks', 4.00, 7.50, null, 9],
  ['DRK09', 'Tea Bags 50pk', 'Drinks', 1.80, 3.50, null, 9],
  // Snacks & Confectionery
  ['SNK01', 'Potato Chips 150g', 'Snacks & Confectionery', 1.80, 3.80, null, 66],
  ['SNK02', 'Chocolate Bar 50g', 'Snacks & Confectionery', 0.90, 2.20, null, 135],
  ['SNK03', 'Muesli Bars 6pk', 'Snacks & Confectionery', 2.20, 4.50, null, 36],
  ['SNK04', 'Salted Peanuts 200g', 'Snacks & Confectionery', 2.00, 4.00, null, 18],
  ['SNK05', 'Lollies 180g', 'Snacks & Confectionery', 1.50, 3.20, null, 36],
  ['SNK06', 'Plain Biscuits 250g', 'Snacks & Confectionery', 1.40, 3.00, null, 30],
  ['SNK07', 'Chewing Gum 14pc', 'Snacks & Confectionery', 0.80, 2.20, null, 42],
  ['SNK08', 'Dark Chocolate Block 100g', 'Snacks & Confectionery', 2.20, 4.50, null, 21],
  // Dairy & Chilled
  ['DAI01', 'Full Cream Milk 2L', 'Dairy & Chilled', 2.00, 3.20, 8, 84],
  ['DAI02', 'Light Milk 1L', 'Dairy & Chilled', 1.10, 2.00, 8, 36],
  ['DAI03', 'Yoghurt Pot 170g', 'Dairy & Chilled', 0.90, 1.90, 14, 54],
  ['DAI04', 'Cheese Slices 250g', 'Dairy & Chilled', 3.00, 5.20, 30, 18],
  ['DAI05', 'Eggs 12pk', 'Dairy & Chilled', 3.60, 6.00, 21, 42],
  ['DAI06', 'Butter 250g', 'Dairy & Chilled', 3.00, 5.00, 45, 15],
  ['DAI07', 'Hummus 200g', 'Dairy & Chilled', 1.80, 3.80, 12, 18],
  ['DAI08', 'Bacon 200g', 'Dairy & Chilled', 3.50, 6.00, 14, 18],
  // Fresh & Bakery
  ['FRE01', 'Sliced Bread 650g', 'Fresh & Bakery', 1.50, 3.00, 5, 60],
  ['FRE02', 'Bananas 1kg', 'Fresh & Bakery', 2.00, 3.90, 5, 72],
  ['FRE03', 'Apples 1kg', 'Fresh & Bakery', 2.50, 4.50, 14, 30],
  ['FRE04', 'Bagged Salad 120g', 'Fresh & Bakery', 1.60, 3.50, 5, 24],
  ['FRE05', 'Croissant', 'Fresh & Bakery', 1.00, 2.80, 2, 36],
  ['FRE06', 'Tomatoes 500g', 'Fresh & Bakery', 1.80, 3.50, 6, 18],
  ['FRE07', 'Avocado each', 'Fresh & Bakery', 1.20, 2.50, 6, 36],
  ['FRE08', 'Chicken Breast 500g', 'Fresh & Bakery', 4.50, 7.50, 4, 15],
  // Ready-to-Eat
  ['RTE01', 'Chicken Sandwich', 'Ready-to-Eat', 2.80, 6.50, 2, 90],
  ['RTE02', 'Ham & Cheese Sandwich', 'Ready-to-Eat', 2.50, 6.00, 2, 66],
  ['RTE03', 'Sushi Pack 8pc', 'Ready-to-Eat', 3.50, 8.00, 1, 54],
  ['RTE04', 'Beef Pie', 'Ready-to-Eat', 2.50, 5.50, 3, 48],
  ['RTE05', 'Pasta Salad Bowl', 'Ready-to-Eat', 3.00, 7.00, 2, 36],
  ['RTE06', 'Fruit Cup 200g', 'Ready-to-Eat', 1.50, 3.50, 3, 42],
  ['RTE07', 'Chilled Butter Chicken Meal 350g', 'Ready-to-Eat', 3.50, 7.00, 7, 36],
  ['RTE08', 'Chicken Caesar Wrap', 'Ready-to-Eat', 2.90, 6.80, 2, 60],
  ['RTE09', 'Vegetarian Wrap', 'Ready-to-Eat', 2.60, 6.20, 2, 36],
  ['RTE10', 'Chicken Salad Bowl', 'Ready-to-Eat', 3.40, 7.50, 2, 36],
  // Household: CBD customers don't do weekly household shops, so a small, low-volume range
  ['HOU01', 'Toilet Paper 8pk', 'Household', 4.00, 7.00, null, 6],
  ['HOU02', 'Dishwashing Liquid 500ml', 'Household', 2.00, 4.00, null, 3],
  ['HOU04', 'Paper Towels 2pk', 'Household', 3.00, 5.50, null, 3],
  ['HOU05', 'Rubbish Bags 30pk', 'Household', 2.00, 4.00, null, 3],
  ['HOU07', 'AA Batteries 4pk', 'Household', 3.50, 7.50, null, 6],
  // Personal & Convenience
  ['PER01', 'Toothpaste 110g', 'Personal & Convenience', 2.00, 4.50, null, 12],
  ['PER02', 'Shampoo 400ml', 'Personal & Convenience', 3.50, 7.00, null, 6],
  ['PER03', 'Deodorant 150ml', 'Personal & Convenience', 3.00, 6.50, null, 6],
  ['PER04', 'Hand Sanitiser 100ml', 'Personal & Convenience', 1.50, 4.00, null, 9],
  ['PER05', 'Tissues Box', 'Personal & Convenience', 1.20, 3.00, null, 15],
  ['PER06', 'USB-C Cable 1m', 'Personal & Convenience', 3.50, 9.00, null, 6],
  ['PER07', 'Compact Umbrella', 'Personal & Convenience', 5.00, 12.00, null, 3],
  ['PER08', 'Breath Mints 30g', 'Personal & Convenience', 0.70, 2.20, null, 36],
  ['PER09', 'Lip Balm', 'Personal & Convenience', 1.00, 3.50, null, 9],
];

// Dollars -> cents happens ONLY here, at the boundary. Everything after is integers.
export function buildCatalogue() {
  return ROWS.map(([id, name, category, cost, price, shelfLife, daily]) => ({
    product_id: id,
    name,
    category,
    unit_cost_cents: Math.round(cost * COST_FACTOR * 100),
    unit_price_cents: Math.round(price * 100),
    is_perishable: shelfLife == null ? 0 : 1,
    shelf_life_days: shelfLife,
    initial_qty: Math.ceil(daily * coverDays(shelfLife, daily)),
    // NOT a DB column. This goes into the frozen demand config in Part 3.
    expected_daily_units: daily,
  }));
}

export function validateCatalogue(products) {
  const errors = [];
  const ids = new Set();
  let totalCents = 0;
  for (const p of products) {
    if (ids.has(p.product_id)) errors.push(`duplicate id ${p.product_id}`);
    ids.add(p.product_id);
    if (p.unit_price_cents <= p.unit_cost_cents)
      errors.push(`${p.product_id}: price must exceed cost`);
    if (p.is_perishable && !(p.shelf_life_days >= 1))
      errors.push(`${p.product_id}: perishable needs shelf life`);
    if (!Number.isInteger(p.initial_qty) || p.initial_qty <= 0)
      errors.push(`${p.product_id}: bad initial_qty`);
    totalCents += p.unit_cost_cents * p.initial_qty;
  }
  if (totalCents > CLIENT.inventoryBudgetCents)
    errors.push(`opening inventory exceeds the A$40,000 budget`);
  return { ok: errors.length === 0, errors, totalCents };
}