import { makeRng } from './rng.js';
import { generateDay, DEMAND_CONFIG } from './demand.js';
import { CLIENT, validateCatalogue, openingStockPolicy } from './catalogue.js';

export const DAYS = 60;

export function runSimulation(db, opts) {
  const { seed, products, brain, demandCfg = DEMAND_CONFIG,
          openingCashCents = CLIENT.openingCashCents, days = DAYS } = opts;

  const check = validateCatalogue(products);
  if (!check.ok) throw new Error('Catalogue invalid: ' + check.errors.join('; '));

  const runId = `RUN-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}-S${seed}`;
  const byId = Object.fromEntries(products.map((p) => [p.product_id, p]));

  // Everything that defines the run. Frozen in the DB; this is the Model Declaration's source.
  const config = {
    days,
    label: opts.label ?? 'unlabelled',
    lead_time_days: 1,
    demand: demandCfg,
    product_popularity: Object.fromEntries(products.map((p) => [p.product_id, p.expected_daily_units])),
    brain: brain.describe(),
    rules: {
      expiry: 'A unit received on day r with shelf life S is sellable on days r..r+S-1 and written off at the start of day r+S. Opening stock arrives at the start of Day 1.',
      stock_issue: 'FIFO (oldest lot first).',
      stockout: 'Unavailable units are skipped (no substitution) and recorded in lost_sales.',
      supplier_cost: 'Unit purchase cost is constant for the whole run.',
      cash: 'Orders are trimmed to available cash when placed; no order is placed after Day 60.',
      opening_stock: openingStockPolicy(),
      limitations: [
        'Demand does not respond to price, promotions or competitors, and no markdowns are modelled.',
        'No substitution: a customer who finds an item out of stock does not buy it, and no loss of future custom is modelled.',
        'Supplier prices are constant, with no minimum order quantities, delivery fees or volume discounts.',
        'Stock losses other than expiry (theft, damage) are not modelled.',
        'Premises, rent, fit-out, utilities, insurance, hardware and overheads are outside the model boundary, so closing cash overstates a real store.',
        'Arrival rates, mission mixes, basket sizes and weather effects are assumed, not calibrated to real data. Real operating data is needed for validation.',
      ],
    },
  };

  db.prepare(`INSERT INTO runs VALUES (?,?,?,?,?,?,?)`).run(
    runId, new Date().toISOString(), 'running', seed,
    openingCashCents, CLIENT.inventoryBudgetCents, JSON.stringify(config));

  const st = {
    product:  db.prepare(`INSERT INTO run_products VALUES (?,?,?,?,?,?,?,?,?)`),
    lot:      db.prepare(`INSERT INTO inventory_lots VALUES (?,?,?,?,?,?)`),
    move:     db.prepare(`INSERT INTO inventory_movements
                (run_id, day, product_id, lot_id, movement_type, qty_delta, ref_txn_id, ref_order_id)
                VALUES (?,?,?,?,?,?,?,?)`),
    customer: db.prepare(`INSERT INTO customers VALUES (?,?,?,?,?)`),
    txn:      db.prepare(`INSERT INTO transactions VALUES (?,?,?,?,?,?)`),
    item:     db.prepare(`INSERT INTO transaction_items VALUES (?,?,?,?,?,?,?)`),
    order:    db.prepare(`INSERT INTO replenishment_orders VALUES (?,?,?,?,?,?,?,?,?)`),
    cash:     db.prepare(`INSERT INTO cash_ledger VALUES (?,?,?,?,?,?,?)`),
    lost:     db.prepare(`INSERT INTO lost_sales VALUES (?,?,?,?,?)`),
    cond:     db.prepare(`INSERT INTO daily_conditions VALUES (?,?,?,?,?,?,?,?)`),
    event:    db.prepare(`INSERT INTO brain_events VALUES (?,?,?,?,?,?,?)`),
  };

  // ---- in-memory mirror of state (the DB ledger is the source of truth) ----
  const seq = { lot: 0, customer: 0, txn: 0, order: 0, cash: 0, event: 0 };
  const lots = new Map(products.map((p) => [p.product_id, []]));      // FIFO queues
  const onHand = new Map(products.map((p) => [p.product_id, 0]));
  const salesHistory = new Map(products.map((p) => [p.product_id, []])); // units sold per day
  const pending = [];                                                   // ordered yesterday, arrive this morning
  let cash = 0;
  const rng = makeRng(seed);                                            // demand only

  function cashEntry(day, type, amount, orderId = null) {
    cash += amount;
    st.cash.run(runId, ++seq.cash, day, type, amount, cash, orderId);
  }
  
  function logEvent(day, productId, type, detail, action) {
    st.event.run(runId, ++seq.event, day, productId, type, JSON.stringify(detail), action);
  }

  function receive(day, p, qty, type, orderId = null) {
    const lotId = ++seq.lot;
    const expiry = p.is_perishable ? day + p.shelf_life_days : null;
    st.lot.run(runId, lotId, p.product_id, day, expiry, p.unit_cost_cents);
    st.move.run(runId, day, p.product_id, lotId, type, qty, null, orderId);
    lots.get(p.product_id).push({ lotId, expiry, qty });
    onHand.set(p.product_id, onHand.get(p.product_id) + qty);
  }

  function expireStock(day) {
    const out = [];
    for (const p of products) {
      if (!p.is_perishable) continue;
      const q = lots.get(p.product_id);
      let qty = 0;
      while (q.length && q[0].expiry <= day) {
        const lot = q.shift();
        if (lot.qty > 0) {
          st.move.run(runId, day, p.product_id, lot.lotId, 'EXPIRY', -lot.qty, null, null);
          qty += lot.qty;
        }
      }
      if (qty) {
        onHand.set(p.product_id, onHand.get(p.product_id) - qty);
        out.push({ product_id: p.product_id, qty, value_cents: qty * p.unit_cost_cents });
      }
    }
    return out;
  }

  // Sells what's available; returns the transaction total (cents) or 0 if nothing sold.
  function sellBasket(day, hour, customerId, basket, lostToday, soldToday) {
    const lines = [];
    for (const { product_id, qty } of basket) {
      const take = Math.min(qty, onHand.get(product_id));
      if (take < qty) {
        const l = lostToday.get(product_id) ?? { units: 0, firstHour: hour };
        l.units += qty - take;
        lostToday.set(product_id, l);
      }
      if (take > 0) lines.push({ p: byId[product_id], qty: take });
    }
    if (!lines.length) return 0;

    const total = lines.reduce((s, l) => s + l.qty * l.p.unit_price_cents, 0);
    const txnId = ++seq.txn;
    st.txn.run(runId, txnId, customerId, day, hour, total);

    for (const { p, qty } of lines) {
      st.item.run(runId, txnId, p.product_id, qty, p.unit_price_cents, p.unit_cost_cents, qty * p.unit_price_cents);
      let need = qty;
      const q = lots.get(p.product_id);
      while (need > 0) {
        const lot = q[0];
        const t = Math.min(need, lot.qty);
        st.move.run(runId, day, p.product_id, lot.lotId, 'SALE', -t, txnId, null);
        lot.qty -= t;
        need -= t;
        if (lot.qty === 0) q.shift();
      }
      onHand.set(p.product_id, onHand.get(p.product_id) - qty);
      soldToday.set(p.product_id, (soldToday.get(p.product_id) ?? 0) + qty);
    }
    return total;
  }

  function executeOrders(day, requests) {
    const done = [];
    for (const r of requests) {
      if (!(r.qty > 0)) continue;
      const p = byId[r.product_id];
      const cashBefore = cash;
      let qty = r.qty, constrained = 0;
      const affordable = Math.floor(cash / p.unit_cost_cents);
      if (qty > affordable) { qty = affordable; constrained = 1; }
      const orderId = ++seq.order;
      const total = qty * p.unit_cost_cents;
      st.order.run(runId, orderId, day, p.product_id, r.qty, qty, p.unit_cost_cents, total, constrained);
      if (qty > 0) {
        cashEntry(day, 'REPLENISHMENT', -total, orderId);
        pending.push({ orderId, p, qty });
      }
      done.push({ orderId, product_id: p.product_id, requested: r.qty, ordered: qty,
                  total_cost_cents: total, cash_constrained: constrained,
                  cash_before_cents: cashBefore, reason: r.reason, detail: r.detail });
    }
    return done;
  }

  const simulate = db.transaction(() => {
    for (const p of products) {
      st.product.run(runId, p.product_id, p.name, p.category, p.unit_cost_cents, p.unit_price_cents,
        p.initial_qty, p.is_perishable, p.shelf_life_days);
    }
    cashEntry(1, 'OPENING', openingCashCents);
    for (const p of products) receive(1, p, p.initial_qty, 'OPENING');

    for (let day = 1; day <= days; day++) {
      // 1. Morning: yesterday's orders arrive, expired stock is removed
      for (const o of pending.splice(0)) receive(day, o.p, o.qty, 'RECEIPT', o.orderId);
      const expired = expireStock(day);
      for (const e of expired) {
        logEvent(day, e.product_id, 'EXPIRY_WRITEOFF',
          { units: e.qty, value_cents: e.value_cents }, 'Removed from sale');
      }

      // 2. Customers shop
      const { context, customers } = generateDay({ day, products, cfg: demandCfg, rng });
      st.cond.run(runId, day, context.weekday, context.is_weekend, context.weather,
        context.event_label, context.traffic_multiplier, context.expected_customers);

      const lostToday = new Map(), soldToday = new Map();
      let revenue = 0;
      for (const c of customers) {
        const customerId = ++seq.customer;
        st.customer.run(runId, customerId, day, c.hour, c.mission);
        revenue += sellBasket(day, c.hour, customerId, c.items, lostToday, soldToday);
      }

      // 3. Close: book the day's takings, record misses
      cashEntry(day, 'SALES', revenue);
      for (const [pid, l] of lostToday) st.lost.run(runId, day, pid, l.units, l.firstHour);
      for (const p of products) salesHistory.get(p.product_id).push(soldToday.get(p.product_id) ?? 0);

      // 4. Store Brain reviews the closing state. It sees only what an unattended store could
      //    observe (stock, sales, expiry). It cannot see lost demand.
      const view = {
        day, days, canOrder: day < days, cash, products,
        onHand: (pid) => onHand.get(pid),
        salesHistory: (pid) => salesHistory.get(pid),
        lots: (pid) => lots.get(pid),
        expired,
      };
      const { requests, events } = brain.decide(view);
      for (const e of events) logEvent(day, e.product_id, e.type, e.detail, e.action);

      const executed = view.canOrder ? executeOrders(day, requests) : [];   // no Day 61
      for (const o of executed) {
        logEvent(day, o.product_id, 'REPLENISH',
          { order_id: o.orderId, requested: o.requested, ordered: o.ordered, cost_cents: o.total_cost_cents, ...o.detail },
          `Ordered ${o.ordered} (${o.reason}); arrives Day ${day + 1}`);
        if (o.cash_constrained) {
          logEvent(day, o.product_id, 'CASH_CONSTRAINED',
            { requested: o.requested, ordered: o.ordered, cash_before_cents: o.cash_before_cents },
            'Order trimmed to available cash');
        }
      }
    }
  });

  try {
    simulate();
  } catch (e) {
    db.prepare(`UPDATE runs SET status='failed' WHERE run_id=?`).run(runId);
    throw e;
  }
  db.prepare(`UPDATE runs SET status='completed' WHERE run_id=?`).run(runId);
  db.pragma('wal_checkpoint(TRUNCATE)');   

  const onHandTotal = [...onHand.values()].reduce((a, b) => a + b, 0);
  return { runId, closingCashCents: cash, onHandTotal };
}