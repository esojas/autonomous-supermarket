import { makeRng } from './rng.js';

export const DEMAND_CONFIG = {
  startWeekday: 1,                 // Day 1 = Monday (0 = Sunday ... 6 = Saturday)
  baseCustomersPerDay: 830,        // before weekday/weather/event multipliers
  dayNoiseSd: 0.06,                // ordinary day-to-day wobble (±6%)

  // CBD: busiest midweek, quieter weekends
  weekdayMultiplier: { 0: 0.55, 1: 1.0, 2: 1.05, 3: 1.05, 4: 1.05, 5: 1.0, 6: 0.7 },

  // Relative customer arrivals by hour (normalised in code)
  hourlyProfile: {
    weekday: [0.2,0.2,0.2,0.2,0.2,0.2, 1,3,6,5,3.5,5, 10,9,5,4,5,8, 7,4,3,2,1,0.5],
    weekend: [0.3,0.3,0.3,0.3,0.3,0.3, 0.5,1,2,3,5,7, 8,8,7,6,5,5, 5,4,3,2,1,0.5],
  },

  weatherProbabilities: { mild: 0.6, hot: 0.2, rain: 0.2 },
  weather: {
    mild: {},
    hot:  { traffic: 1.0,  categoryBoost: { Drinks: 1.35 } },
    rain: { traffic: 0.92, productBoost: { PER07: 6 } },   // umbrellas
  },

  event: { probability: 0.05, trafficMultiplier: 1.35, label: 'Town Hall event' },

  // Which mission a customer is on, by hour and weekday/weekend (relative weights)
  missionMix: {
    weekday: [
      { from: 0,  to: 5,  w: { late_night: 1 } },
      { from: 6,  to: 10, w: { commute_breakfast: 6, snack_drink: 2, top_up: 1 } },
      { from: 11, to: 14, w: { lunch: 7, snack_drink: 2, top_up: 1 } },
      { from: 15, to: 16, w: { snack_drink: 5, lunch: 1, top_up: 2 } },
      { from: 17, to: 20, w: { evening_meal: 4, top_up: 3, snack_drink: 2, stock_up: 0.5 } },
      { from: 21, to: 23, w: { late_night: 3, snack_drink: 2, top_up: 1 } },
    ],
    weekend: [
      { from: 0,  to: 5,  w: { late_night: 1 } },
      { from: 6,  to: 10, w: { commute_breakfast: 3, snack_drink: 3, top_up: 2 } },
      { from: 11, to: 14, w: { lunch: 4, snack_drink: 3, top_up: 3, stock_up: 1 } },
      { from: 15, to: 20, w: { snack_drink: 3, evening_meal: 3, top_up: 4, stock_up: 1.5 } },
      { from: 21, to: 23, w: { late_night: 3, snack_drink: 2, top_up: 1 } },
    ],
  },

  // extraItemsMean: basket = 1 + Poisson(mean) item picks. doubleQtyProb: chance an item is x2.
  // categoryAffinity multiplies a product's popularity for this mission (1 = neutral).
  missions: {
    commute_breakfast: { extraItemsMean: 0.8, doubleQtyProb: 0.08,
      categoryAffinity: { Drinks: 1.6, 'Fresh & Bakery': 1.4, 'Ready-to-Eat': 1.0, 'Dairy & Chilled': 0.8,
        'Snacks & Confectionery': 1.2, 'Personal & Convenience': 0.5, Pantry: 0.1, Household: 0.05 } },
    lunch: { extraItemsMean: 1.3, doubleQtyProb: 0.10,
      categoryAffinity: { 'Ready-to-Eat': 5, Drinks: 1.5, 'Snacks & Confectionery': 1.2, 'Fresh & Bakery': 0.7,
        'Dairy & Chilled': 0.3, 'Personal & Convenience': 0.3, Pantry: 0.05, Household: 0.02 } },
    snack_drink: { extraItemsMean: 0.5, doubleQtyProb: 0.10,
      categoryAffinity: { 'Snacks & Confectionery': 3.6, Drinks: 3, 'Personal & Convenience': 0.6,
        'Ready-to-Eat': 0.2, 'Fresh & Bakery': 0.15, 'Dairy & Chilled': 0.1, Pantry: 0.05, Household: 0.05 } },
    evening_meal: { extraItemsMean: 2.5, doubleQtyProb: 0.12,
      categoryAffinity: { 'Fresh & Bakery': 2, Pantry: 1.8, 'Dairy & Chilled': 1.5, 'Ready-to-Eat': 1.5,
        Drinks: 0.8, 'Snacks & Confectionery': 1.0, Household: 0.4, 'Personal & Convenience': 0.4 } },
    top_up: { extraItemsMean: 3.0, doubleQtyProb: 0.15,
      categoryAffinity: { Household: 2.5, 'Dairy & Chilled': 2, 'Personal & Convenience': 2, Pantry: 1.5,
        'Fresh & Bakery': 1.5, Drinks: 0.5, 'Snacks & Confectionery': 0.6, 'Ready-to-Eat': 0.2 } },
    stock_up: { extraItemsMean: 7.0, doubleQtyProb: 0.35,
      categoryAffinity: { Household: 4, Pantry: 3, 'Dairy & Chilled': 2, 'Fresh & Bakery': 2,
        'Personal & Convenience': 2, Drinks: 1, 'Snacks & Confectionery': 0.8, 'Ready-to-Eat': 0.05 } },
    late_night: { extraItemsMean: 0.8, doubleQtyProb: 0.08,
      categoryAffinity: { 'Snacks & Confectionery': 3, Drinks: 3, 'Personal & Convenience': 0.5,
        'Ready-to-Eat': 0.3, 'Dairy & Chilled': 0.1, 'Fresh & Bakery': 0.1, Pantry: 0.1, Household: 0.05 } },
  },
};

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const normalise = (arr) => { const s = arr.reduce((a, b) => a + b, 0); return arr.map((x) => x / s); };

// Cumulative weight table per mission, so picking a product is a fast binary search.
function buildProductTables(cfg, products, weather) {
  const wx = cfg.weather[weather];
  const tables = {};
  for (const mission of Object.keys(cfg.missions)) {
    const ids = [];
    const cum = [];
    let total = 0;
    for (const p of products) {
      total += p.expected_daily_units
        * (cfg.missions[mission].categoryAffinity[p.category] ?? 0.1)
        * (wx.categoryBoost?.[p.category] ?? 1)
        * (wx.productBoost?.[p.product_id] ?? 1);
      ids.push(p.product_id);
      cum.push(total);
    }
    tables[mission] = { ids, cum, total };
  }
  return tables;
}

function pickProduct(table, rng) {
  const r = rng.next() * table.total;
  let lo = 0, hi = table.cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (table.cum[mid] < r) lo = mid + 1; else hi = mid;
  }
  return table.ids[lo];
}

function buildBasket(cfg, mission, table, rng) {
  const m = cfg.missions[mission];
  const picks = 1 + rng.poisson(m.extraItemsMean);
  const basket = new Map();                       // picking the same product twice = qty up
  for (let i = 0; i < picks; i++) {
    const id = pickProduct(table, rng);
    const qty = 1 + (rng.next() < m.doubleQtyProb ? 1 : 0);
    basket.set(id, (basket.get(id) ?? 0) + qty);
  }
  return [...basket].map(([product_id, qty]) => ({ product_id, qty }));
}

// One day of WANTED demand. Knows nothing about stock; that's Part 4's job.
export function generateDay({ day, products, cfg, rng }) {
  const weekday = (cfg.startWeekday + day - 1) % 7;
  const isWeekend = weekday === 0 || weekday === 6;

  const weather = rng.pickKey(cfg.weatherProbabilities);
  const event = rng.next() < cfg.event.probability ? cfg.event.label : null;
  const dayFactor = clamp(1 + cfg.dayNoiseSd * rng.gauss(), 0.85, 1.15);

  const traffic = cfg.weekdayMultiplier[weekday]
    * (cfg.weather[weather].traffic ?? 1)
    * (event ? cfg.event.trafficMultiplier : 1)
    * dayFactor;
  const expectedCustomers = cfg.baseCustomersPerDay * traffic;

  const hourShare = normalise(isWeekend ? cfg.hourlyProfile.weekend : cfg.hourlyProfile.weekday);
  const bands = isWeekend ? cfg.missionMix.weekend : cfg.missionMix.weekday;
  const tables = buildProductTables(cfg, products, weather);

  const customers = [];
  for (let hour = 0; hour < 24; hour++) {
    const n = rng.poisson(expectedCustomers * hourShare[hour]);
    const mix = bands.find((b) => hour >= b.from && hour <= b.to).w;
    for (let i = 0; i < n; i++) {
      const mission = rng.pickKey(mix);
      customers.push({ hour, mission, items: buildBasket(cfg, mission, tables[mission], rng) });
    }
  }

  return {
    context: {
      day, weekday, is_weekend: isWeekend ? 1 : 0, weather, event_label: event,
      traffic_multiplier: traffic, expected_customers: expectedCustomers,
    },
    customers,   // already in time order
  };
}