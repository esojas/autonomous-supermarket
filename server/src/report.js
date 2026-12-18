const EVENT_TYPES = ['LOW_STOCK', 'SOLD_OUT', 'EXPIRY_WARNING', 'EXPIRY_WRITEOFF', 'SLOW_MOVER', 'REPLENISH', 'CASH_CONSTRAINED'];

const httpError = (status, message) => Object.assign(new Error(message), { status });
const sum = (rows, k) => rows.reduce((s, r) => s + (r[k] ?? 0), 0);

export function getRun(db, runId) {
  const row = db.prepare(`SELECT * FROM runs WHERE run_id=?`).get(runId);
  if (!row) throw httpError(404, `Unknown run ${runId}`);
  return { ...row, config: JSON.parse(row.config_json) };
}

function sql(db, runId) {
  return {
    one: (text, p = {}) => db.prepare(text).get({ run: runId, ...p }),
    all: (text, p = {}) => db.prepare(text).all({ run: runId, ...p }),
  };
}

function rollup(rows, keyField, fields) {
  const m = new Map();
  for (const r of rows) {
    const o = m.get(r[keyField]) ?? { [keyField]: r[keyField], products: 0, ...Object.fromEntries(fields.map((f) => [f, 0])) };
    o.products++;
    for (const f of fields) o[f] += r[f];
    m.set(r[keyField], o);
  }
  return [...m.values()];
}

function headline(db, runId) {
  return db.prepare(`SELECT
    (SELECT COALESCE(SUM(total_cents),0) FROM transactions WHERE run_id=@run) AS revenue_cents,
    (SELECT COALESCE(SUM(qty * unit_cost_cents),0) FROM transaction_items WHERE run_id=@run) AS cogs_cents,
    (SELECT COALESCE(SUM(-m.qty_delta * l.unit_cost_cents),0) FROM inventory_movements m
       JOIN inventory_lots l ON l.run_id=m.run_id AND l.lot_id=m.lot_id
       WHERE m.run_id=@run AND m.movement_type='EXPIRY') AS writeoff_cents,
    (SELECT COALESCE(SUM(s.units_lost * (p.unit_price_cents - p.unit_cost_cents)),0) FROM lost_sales s
       JOIN run_products p ON p.run_id=s.run_id AND p.product_id=s.product_id WHERE s.run_id=@run) AS lost_margin_cents,
    (SELECT COALESCE(SUM(s.units_lost * p.unit_price_cents),0) FROM lost_sales s
       JOIN run_products p ON p.run_id=s.run_id AND p.product_id=s.product_id WHERE s.run_id=@run) AS lost_revenue_cents,
    (SELECT COALESCE(SUM(qty_delta),0) FROM inventory_movements WHERE run_id=@run) AS closing_units,
    (SELECT balance_after_cents FROM cash_ledger WHERE run_id=@run ORDER BY entry_id DESC LIMIT 1) AS closing_cash_cents`
  ).get({ run: runId });
}

export function listRuns(db) {
  const submitted = db.prepare(`SELECT run_id FROM submitted_run WHERE id=1`).get()?.run_id ?? null;
  const runs = db.prepare(`SELECT run_id, created_at, status, seed, config_json FROM runs ORDER BY created_at DESC`).all()
    .map((r) => {
      const c = JSON.parse(r.config_json);
      return { run_id: r.run_id, created_at: r.created_at, status: r.status, seed: r.seed,
               label: c.label ?? null, brain: c.brain?.name ?? null, is_submitted: r.run_id === submitted,
               headline: r.status === 'completed' ? headline(db, r.run_id) : null };
    });
  return { submitted_run_id: submitted, runs };
}

export function modelDeclaration(db, runId) {
  const run = getRun(db, runId);
  const products = db.prepare(`SELECT product_id, name, category, unit_cost_cents, unit_price_cents, initial_qty,
      is_perishable, shelf_life_days, unit_cost_cents * initial_qty AS opening_cost_cents
    FROM run_products WHERE run_id=? ORDER BY category, product_id`).all(runId);
  return {
    run: { run_id: run.run_id, created_at: run.created_at, status: run.status, seed: run.seed,
           opening_cash_cents: run.opening_cash_cents, inventory_budget_cents: run.inventory_budget_cents },
    config: run.config,
    products,
    opening_inventory_cents: sum(products, 'opening_cost_cents'),
  };
}

// ---------------------------------------------------------------- Part 1: business performance
export function businessReport(db, runId) {
  const run = getRun(db, runId);
  const { one, all } = sql(db, runId);

  const store = one(`SELECT
    (SELECT COUNT(*) FROM customers WHERE run_id=@run) AS customers,
    (SELECT COUNT(*) FROM transactions WHERE run_id=@run) AS transactions,
    (SELECT COALESCE(SUM(qty),0) FROM transaction_items WHERE run_id=@run) AS units_sold,
    (SELECT COALESCE(SUM(line_total_cents),0) FROM transaction_items WHERE run_id=@run) AS revenue_cents,
    (SELECT COALESCE(SUM(qty * unit_cost_cents),0) FROM transaction_items WHERE run_id=@run) AS cogs_cents,
    (SELECT COALESCE(SUM(-m.qty_delta * l.unit_cost_cents),0) FROM inventory_movements m
       JOIN inventory_lots l ON l.run_id=m.run_id AND l.lot_id=m.lot_id
       WHERE m.run_id=@run AND m.movement_type='EXPIRY') AS writeoff_cents,
    (SELECT balance_after_cents FROM cash_ledger WHERE run_id=@run ORDER BY entry_id DESC LIMIT 1) AS closing_cash_cents,
    (SELECT COALESCE(SUM(x.q * p.unit_cost_cents),0)
       FROM (SELECT product_id, SUM(qty_delta) AS q FROM inventory_movements WHERE run_id=@run GROUP BY product_id) x
       JOIN run_products p ON p.run_id=@run AND p.product_id=x.product_id) AS closing_inventory_cents`);
  store.gross_profit_cents = store.revenue_cents - store.cogs_cents;
  store.gross_margin_pct = store.revenue_cents ? (100 * store.gross_profit_cents) / store.revenue_cents : 0;
  store.profit_after_writeoffs_cents = store.gross_profit_cents - store.writeoff_cents;
  store.opening_cash_cents = run.opening_cash_cents;

  // Why cash is not profit: inventory at cost must balance (opening + purchases - COGS - write-offs = closing)
  const purchases = one(`SELECT COALESCE(SUM(total_cost_cents),0) AS v FROM replenishment_orders WHERE run_id=@run`).v;
  const openingInv = one(`SELECT COALESCE(SUM(unit_cost_cents * initial_qty),0) AS v FROM run_products WHERE run_id=@run`).v;
  const bridge = {
    opening_inventory_cents: openingInv, purchases_cents: purchases, cogs_cents: store.cogs_cents,
    writeoffs_cents: store.writeoff_cents, closing_inventory_cents: store.closing_inventory_cents,
    difference_cents: openingInv + purchases - store.cogs_cents - store.writeoff_cents - store.closing_inventory_cents,
    cash_change_cents: store.closing_cash_cents - run.opening_cash_cents,
  };

  const daily = all(`
    WITH c AS (SELECT day, COUNT(*) AS customers FROM customers WHERE run_id=@run GROUP BY day),
         t AS (SELECT day, COUNT(*) AS transactions, SUM(total_cents) AS revenue_cents FROM transactions WHERE run_id=@run GROUP BY day),
         u AS (SELECT t.day AS day, SUM(i.qty) AS units FROM transaction_items i
               JOIN transactions t ON t.run_id=i.run_id AND t.txn_id=i.txn_id WHERE i.run_id=@run GROUP BY t.day)
    SELECT d.day, d.weekday, d.is_weekend, d.weather, d.event_label,
           COALESCE(c.customers,0) AS customers, COALESCE(t.transactions,0) AS transactions,
           COALESCE(t.revenue_cents,0) AS revenue_cents, COALESCE(u.units,0) AS units
    FROM daily_conditions d LEFT JOIN c ON c.day=d.day LEFT JOIN t ON t.day=d.day LEFT JOIN u ON u.day=d.day
    WHERE d.run_id=@run ORDER BY d.day`);

  const summarise = (rows) => {
    const n = rows.length || 1;
    const tx = sum(rows, 'transactions');
    return { days: rows.length, avg_customers: sum(rows, 'customers') / n, avg_transactions: tx / n,
      avg_revenue_cents: sum(rows, 'revenue_cents') / n,
      units_per_transaction: tx ? sum(rows, 'units') / tx : 0,
      avg_transaction_value_cents: tx ? sum(rows, 'revenue_cents') / tx : 0 };
  };
  const shoppers = {
    overall: summarise(daily),
    weekday: summarise(daily.filter((d) => !d.is_weekend)),
    weekend: summarise(daily.filter((d) => d.is_weekend)),
  };

  const nWeekday = shoppers.weekday.days || 1, nWeekend = shoppers.weekend.days || 1;
  const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, weekday: 0, weekend: 0 }));
  for (const r of all(`SELECT d.is_weekend, c.hour, COUNT(*) AS n FROM customers c
      JOIN daily_conditions d ON d.run_id=c.run_id AND d.day=c.day
      WHERE c.run_id=@run GROUP BY d.is_weekend, c.hour`)) {
    byHour[r.hour][r.is_weekend ? 'weekend' : 'weekday'] = r.n / (r.is_weekend ? nWeekend : nWeekday);
  }
  const missions = all(`SELECT mission, COUNT(*) AS customers FROM customers WHERE run_id=@run GROUP BY mission ORDER BY customers DESC`);

  const categories = all(`SELECT p.category, SUM(i.qty) AS units, SUM(i.line_total_cents) AS revenue_cents,
      SUM(i.line_total_cents - i.qty * i.unit_cost_cents) AS gross_profit_cents
    FROM transaction_items i JOIN run_products p ON p.run_id=i.run_id AND p.product_id=i.product_id
    WHERE i.run_id=@run GROUP BY p.category ORDER BY revenue_cents DESC`);

  const products = all(`SELECT p.product_id, p.name, p.category, p.is_perishable,
      COALESCE(s.units,0) AS units, COALESCE(s.rev,0) AS revenue_cents, COALESCE(s.gp,0) AS gross_profit_cents
    FROM run_products p LEFT JOIN (
      SELECT product_id, SUM(qty) AS units, SUM(line_total_cents) AS rev, SUM(line_total_cents - qty * unit_cost_cents) AS gp
      FROM transaction_items WHERE run_id=@run GROUP BY product_id) s ON s.product_id=p.product_id
    WHERE p.run_id=@run ORDER BY revenue_cents DESC`);

  return {
    run_id: runId, store, bridge, shoppers, daily, by_hour: byHour, missions, categories, products,
    top_products: products.slice(0, 10),
    weak_products: [...products].sort((a, b) => a.gross_profit_cents - b.gross_profit_cents).slice(0, 10),
    definitions: {
      gross_profit: 'Sales revenue minus cost of goods sold (unit cost of the units actually sold). Write-offs are reported separately.',
      profit_after_writeoffs: 'Gross profit minus the cost of expired stock.',
      weak_products: 'Lowest gross-profit contribution over the run.',
      cash_vs_profit: 'Cash also pays for stock that is still on the shelf at the end, so closing cash is not profit.',
    },
  };
}

// ---------------------------------------------------------------- Part 2: inventory & autonomous operations
export function operationsReport(db, runId) {
  getRun(db, runId);
  const { one, all } = sql(db, runId);

  const count = (t) => `(SELECT COUNT(*) FROM brain_events e WHERE e.run_id=p.run_id AND e.product_id=p.product_id AND e.event_type='${t}')`;
  const products = all(`
    SELECT p.product_id, p.name, p.category, p.is_perishable, p.shelf_life_days,
           p.unit_cost_cents, p.unit_price_cents, p.initial_qty,
      ${count('SOLD_OUT')} AS sold_out_days, ${count('LOW_STOCK')} AS low_stock_days, ${count('SLOW_MOVER')} AS slow_mover_days,
      COALESCE((SELECT SUM(s.units_lost) FROM lost_sales s WHERE s.run_id=p.run_id AND s.product_id=p.product_id),0) AS lost_units,
      (SELECT ROUND(AVG(s.first_hour),1) FROM lost_sales s WHERE s.run_id=p.run_id AND s.product_id=p.product_id) AS avg_runout_hour,
      COALESCE((SELECT SUM(-m.qty_delta) FROM inventory_movements m WHERE m.run_id=p.run_id AND m.product_id=p.product_id AND m.movement_type='EXPIRY'),0) AS expired_units,
      COALESCE((SELECT SUM(o.ordered_qty) FROM replenishment_orders o WHERE o.run_id=p.run_id AND o.product_id=p.product_id),0) AS ordered_units,
      COALESCE((SELECT SUM(o.total_cost_cents) FROM replenishment_orders o WHERE o.run_id=p.run_id AND o.product_id=p.product_id),0) AS spend_cents,
      COALESCE((SELECT SUM(m.qty_delta) FROM inventory_movements m WHERE m.run_id=p.run_id AND m.product_id=p.product_id),0) AS closing_units
    FROM run_products p WHERE p.run_id=@run ORDER BY p.product_id`);
  for (const p of products) {
    p.lost_revenue_cents = p.lost_units * p.unit_price_cents;
    p.lost_margin_cents = p.lost_units * (p.unit_price_cents - p.unit_cost_cents);
    p.writeoff_cents = p.expired_units * p.unit_cost_cents;
    p.closing_value_cents = p.closing_units * p.unit_cost_cents;
  }
  const FIELDS = ['sold_out_days', 'low_stock_days', 'slow_mover_days', 'lost_units', 'lost_revenue_cents', 'lost_margin_cents',
    'expired_units', 'writeoff_cents', 'ordered_units', 'spend_cents', 'closing_units', 'closing_value_cents'];
  const categories = rollup(products, 'category', FIELDS);
  const totals = Object.fromEntries(FIELDS.map((f) => [f, sum(products, f)]));

  const found = Object.fromEntries(all(`SELECT event_type, COUNT(*) AS events, COUNT(DISTINCT product_id) AS products
    FROM brain_events WHERE run_id=@run GROUP BY event_type`).map((r) => [r.event_type, r]));
  const events = EVENT_TYPES.map((type) => ({ type, events: found[type]?.events ?? 0, products: found[type]?.products ?? 0 }));

  const slowMovers = all(`SELECT e.product_id, p.name, COUNT(*) AS days_flagged, MIN(e.day) AS first_day, MAX(e.day) AS last_day,
      ROUND(AVG(json_extract(e.detail_json,'$.cover_days')),1) AS avg_cover_days
    FROM brain_events e JOIN run_products p ON p.run_id=e.run_id AND p.product_id=e.product_id
    WHERE e.run_id=@run AND e.event_type='SLOW_MOVER' GROUP BY e.product_id ORDER BY days_flagged DESC`);

  const replenishment = one(`SELECT COUNT(*) AS orders, COALESCE(SUM(requested_qty),0) AS requested_units,
      COALESCE(SUM(ordered_qty),0) AS ordered_units, COALESCE(SUM(total_cost_cents),0) AS spend_cents,
      COALESCE(SUM(cash_constrained),0) AS cash_constrained_orders FROM replenishment_orders WHERE run_id=@run`);

  const byDay = new Map();
  let minCash = Infinity;
  for (const r of all(`SELECT day, entry_type, amount_cents, balance_after_cents FROM cash_ledger WHERE run_id=@run ORDER BY entry_id`)) {
    const d = byDay.get(r.day) ?? { day: r.day, sales_cents: 0, spend_cents: 0, closing_cash_cents: 0 };
    if (r.entry_type === 'SALES') d.sales_cents += r.amount_cents;
    if (r.entry_type === 'REPLENISHMENT') d.spend_cents -= r.amount_cents;
    d.closing_cash_cents = r.balance_after_cents;
    minCash = Math.min(minCash, r.balance_after_cents);
    byDay.set(r.day, d);
  }

  return {
    run_id: runId, events, totals, categories, slow_movers: slowMovers,
    products,
    replenishment: { ...replenishment, lowest_cash_cents: minCash, by_day: [...byDay.values()] },
    closing_inventory: { units: totals.closing_units, value_cents: totals.closing_value_cents },
    definitions: {
      sold_out_days: 'Product-days on which a product was at zero stock when the store closed.',
      lost_units: 'Units customers wanted but could not buy (recorded when the shelf was empty). Not visible to the Store Brain.',
      lost_margin: 'Lost units × (price − cost): the profit missed, not the revenue.',
      writeoff: 'Expired units at purchase cost.',
    },
  };
}

// ---------------------------------------------------------------- Daily Report
export function dailyReport(db, runId, day) {
  const run = getRun(db, runId);
  if (!Number.isInteger(day) || day < 1 || day > run.config.days) throw httpError(400, `Day must be between 1 and ${run.config.days}`);
  const { one, all } = sql(db, runId);
  const p = { day };

  const conditions = one(`SELECT day, weekday, is_weekend, weather, event_label, traffic_multiplier, expected_customers
    FROM daily_conditions WHERE run_id=@run AND day=@day`, p);
  const customers = one(`SELECT COUNT(*) AS n FROM customers WHERE run_id=@run AND day=@day`, p).n;
  const sales = one(`SELECT COUNT(*) AS transactions, COALESCE(SUM(total_cents),0) AS revenue_cents
    FROM transactions WHERE run_id=@run AND day=@day`, p);
  const lines = one(`SELECT COALESCE(SUM(i.qty),0) AS units, COALESCE(SUM(i.qty * i.unit_cost_cents),0) AS cogs_cents
    FROM transaction_items i JOIN transactions t ON t.run_id=i.run_id AND t.txn_id=i.txn_id
    WHERE i.run_id=@run AND t.day=@day`, p);

  const inv = one(`SELECT
      COALESCE(SUM(CASE WHEN day < @day THEN qty_delta END),0) AS stock_start,
      COALESCE(SUM(CASE WHEN day = @day AND movement_type IN ('OPENING','RECEIPT') THEN qty_delta END),0) AS received,
      COALESCE(-SUM(CASE WHEN day = @day AND movement_type = 'SALE' THEN qty_delta END),0) AS sold,
      COALESCE(-SUM(CASE WHEN day = @day AND movement_type = 'EXPIRY' THEN qty_delta END),0) AS expired,
      COALESCE(SUM(CASE WHEN day <= @day THEN qty_delta END),0) AS stock_close
    FROM inventory_movements WHERE run_id=@run`, p);
  const stockValue = one(`SELECT COALESCE(SUM(x.q * pr.unit_cost_cents),0) AS v
    FROM (SELECT product_id, SUM(qty_delta) AS q FROM inventory_movements WHERE run_id=@run AND day <= @day GROUP BY product_id) x
    JOIN run_products pr ON pr.run_id=@run AND pr.product_id=x.product_id`, p).v;

  const cashOpen = one(`SELECT balance_after_cents AS v FROM cash_ledger WHERE run_id=@run
    AND (day < @day OR (day = @day AND entry_type='OPENING')) ORDER BY entry_id DESC LIMIT 1`, p).v;
  const flow = one(`SELECT COALESCE(SUM(CASE WHEN entry_type='SALES' THEN amount_cents END),0) AS sales_cents,
      COALESCE(-SUM(CASE WHEN entry_type='REPLENISHMENT' THEN amount_cents END),0) AS spend_cents
    FROM cash_ledger WHERE run_id=@run AND day=@day`, p);
  const cashClose = one(`SELECT balance_after_cents AS v FROM cash_ledger WHERE run_id=@run AND day <= @day ORDER BY entry_id DESC LIMIT 1`, p).v;

  const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, customers: 0 }));
  for (const r of all(`SELECT hour, COUNT(*) AS n FROM customers WHERE run_id=@run AND day=@day GROUP BY hour`, p)) hourly[r.hour].customers = r.n;

  const orderCols = `o.order_id, o.product_id, pr.name, o.requested_qty, o.ordered_qty, o.total_cost_cents, o.cash_constrained`;
  const orders = (d) => all(`SELECT ${orderCols} FROM replenishment_orders o JOIN run_products pr ON pr.run_id=o.run_id AND pr.product_id=o.product_id
    WHERE o.run_id=@run AND o.day_placed=@d ORDER BY o.order_id`, { d });

  const brainEvents = all(`SELECT e.event_id, e.event_type, e.product_id, pr.name, e.detail_json, e.action_taken
    FROM brain_events e LEFT JOIN run_products pr ON pr.run_id=e.run_id AND pr.product_id=e.product_id
    WHERE e.run_id=@run AND e.day=@day ORDER BY e.event_id`, p)
    .map(({ detail_json, ...e }) => ({ ...e, detail: JSON.parse(detail_json) }));

  const checks = [
    { title: 'Revenue: transaction totals = daily cash-ledger SALES entry', pass: sales.revenue_cents === flow.sales_cents,
      detail: `${sales.revenue_cents} vs ${flow.sales_cents} cents` },
    { title: 'Inventory: start + received − sold − expired = close', pass: inv.stock_start + inv.received - inv.sold - inv.expired === inv.stock_close,
      detail: `${inv.stock_start} + ${inv.received} − ${inv.sold} − ${inv.expired} = ${inv.stock_close}` },
    { title: 'Cash: open + sales − replenishment = close', pass: cashOpen + flow.sales_cents - flow.spend_cents === cashClose,
      detail: `${cashOpen} + ${flow.sales_cents} − ${flow.spend_cents} = ${cashClose} cents` },
  ];

  return {
    run_id: runId, day, days: run.config.days, conditions,
    summary: { customers, ...sales, units: lines.units, cogs_cents: lines.cogs_cents, gross_profit_cents: sales.revenue_cents - lines.cogs_cents },
    inventory: { ...inv, closing_value_cents: stockValue },
    cash: { open_cents: cashOpen, sales_cents: flow.sales_cents, replenishment_cents: flow.spend_cents, close_cents: cashClose },
    hourly,
    missions: all(`SELECT mission, COUNT(*) AS customers FROM customers WHERE run_id=@run AND day=@day GROUP BY mission ORDER BY customers DESC`, p),
    top_products: all(`SELECT i.product_id, pr.name, SUM(i.qty) AS units, SUM(i.line_total_cents) AS revenue_cents
      FROM transaction_items i JOIN transactions t ON t.run_id=i.run_id AND t.txn_id=i.txn_id
      JOIN run_products pr ON pr.run_id=i.run_id AND pr.product_id=i.product_id
      WHERE i.run_id=@run AND t.day=@day GROUP BY i.product_id ORDER BY units DESC LIMIT 10`, p),
    lost_sales: all(`SELECT s.product_id, pr.name, s.units_lost, s.first_hour, s.units_lost * pr.unit_price_cents AS lost_revenue_cents
      FROM lost_sales s JOIN run_products pr ON pr.run_id=s.run_id AND pr.product_id=s.product_id
      WHERE s.run_id=@run AND s.day=@day ORDER BY lost_revenue_cents DESC`, p),
    received_this_morning: day > 1 ? orders(day - 1) : [],
    orders_placed: orders(day),
    brain_events: brainEvents,
    checks,
  };
}

export function dayTransactions(db, runId, day, limit = 50, offset = 0) {
  getRun(db, runId);
  const { all } = sql(db, runId);
  return all(`SELECT t.txn_id, t.customer_id, t.hour, c.mission, t.total_cents,
      GROUP_CONCAT(pr.name || ' x' || i.qty, '; ') AS items
    FROM transactions t
    JOIN customers c ON c.run_id=t.run_id AND c.customer_id=t.customer_id
    JOIN transaction_items i ON i.run_id=t.run_id AND i.txn_id=t.txn_id
    JOIN run_products pr ON pr.run_id=i.run_id AND pr.product_id=i.product_id
    WHERE t.run_id=@run AND t.day=@day GROUP BY t.txn_id ORDER BY t.txn_id LIMIT @limit OFFSET @offset`,
    { day, limit: Math.min(Math.max(limit, 1), 200), offset: Math.max(offset, 0) });
}

// ---------------------------------------------------------------- product trace
export function productTimeline(db, runId, productId) {
  const run = getRun(db, runId);
  const { one, all } = sql(db, runId);
  const product = one(`SELECT * FROM run_products WHERE run_id=@run AND product_id=@pid`, { pid: productId });
  if (!product) throw httpError(404, `Unknown product ${productId}`);

  const rows = Array.from({ length: run.config.days }, (_, i) => ({
    day: i + 1, received: 0, sold: 0, expired: 0, closing: 0, lost_units: 0, first_runout_hour: null, order: null, events: [],
  }));
  for (const m of all(`SELECT day, movement_type AS t, SUM(qty_delta) AS q FROM inventory_movements
      WHERE run_id=@run AND product_id=@pid GROUP BY day, movement_type`, { pid: productId })) {
    const r = rows[m.day - 1];
    if (m.t === 'OPENING' || m.t === 'RECEIPT') r.received += m.q;
    if (m.t === 'SALE') r.sold -= m.q;
    if (m.t === 'EXPIRY') r.expired -= m.q;
  }
  for (const l of all(`SELECT day, units_lost, first_hour FROM lost_sales WHERE run_id=@run AND product_id=@pid`, { pid: productId })) {
    rows[l.day - 1].lost_units = l.units_lost;
    rows[l.day - 1].first_runout_hour = l.first_hour;
  }
  for (const o of all(`SELECT order_id, day_placed, requested_qty, ordered_qty, total_cost_cents, cash_constrained
      FROM replenishment_orders WHERE run_id=@run AND product_id=@pid`, { pid: productId })) {
    rows[o.day_placed - 1].order = { order_id: o.order_id, requested: o.requested_qty, ordered: o.ordered_qty,
      cost_cents: o.total_cost_cents, cash_constrained: !!o.cash_constrained, arrives_day: o.day_placed + 1 };
  }
  for (const e of all(`SELECT day, event_type, detail_json, action_taken FROM brain_events
      WHERE run_id=@run AND product_id=@pid ORDER BY event_id`, { pid: productId })) {
    rows[e.day - 1].events.push({ type: e.event_type, action: e.action_taken, detail: JSON.parse(e.detail_json) });
  }
  let stock = 0;
  for (const r of rows) { stock += r.received - r.sold - r.expired; r.closing = stock; }

  // One worked example: first sold-out alert -> action taken -> what happened next
  const first = rows.find((r) => r.events.some((e) => e.type === 'SOLD_OUT'));
  const chain = first ? {
    condition: first.events.find((e) => e.type === 'SOLD_OUT'),
    condition_day: first.day,
    action: first.order,
    outcome_day: rows[first.day] ?? null,
  } : null;

  return { run_id: runId, product, timeline: rows, chain };
}