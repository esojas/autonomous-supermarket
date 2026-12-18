// THROWAWAY: only here to exercise orders, cash and receipts. Part 5 replaces it.
export const placeholderBrain = {
  describe: () => ({ name: 'placeholder-v0', rule: 'if on-hand < 1 day of expected sales, order up to 2 days' }),
  decide(view) {
    const out = [];
    for (const p of view.products) {
      const daily = p.expected_daily_units;
      const have = view.onHand(p.product_id);
      if (have < daily) out.push({ product_id: p.product_id, qty: Math.ceil(2 * daily - have), reason: 'placeholder' });
    }
    return { requests: out, events: [] };t;
  },
};