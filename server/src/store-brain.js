export const BRAIN_CONFIG = {
  lookbackDays: 7,
  priorWeightDays: 3,           // until data builds up, lean on the catalogue's planning estimate
  sameWeekdayWeight: 0.5,       // blend in "same weekday last week" once available
  soldOutUplift: 1.25,
  lowStockCoverDays: 0.35,
  slowMoverCoverDays: 7,        // shelf-stable only
  slowMoverMinHistoryDays: 7,
  expiryWarnMinUnits: 3,
  shortLifeMaxDays: 3,          // perishables with shelf life <= this are 'short_life'
  targetCoverDays: { short_life: 1, long_life: 2, shelf_stable: 4 },
  safetyFactor:    { short_life: 1.2, long_life: 1.15, shelf_stable: 1.15 },
};

const sum = (a) => a.reduce((x, y) => x + y, 0);
const r1 = (x) => Math.round(x * 10) / 10;

export function makeStoreBrain(cfg = BRAIN_CONFIG) {
  const classOf = (p) =>
    !p.is_perishable ? 'shelf_stable' : p.shelf_life_days <= cfg.shortLifeMaxDays ? 'short_life' : 'long_life';

  // Expected units/day for TOMORROW, from observed sales only.
  function forecast(hist, p) {
    const n = hist.length;
    const k = Math.min(n, cfg.lookbackDays);
    const recent = sum(hist.slice(n - k));
    const base = (recent + cfg.priorWeightDays * p.expected_daily_units) / (k + cfg.priorWeightDays);
    if (n < 7) return base;
    return (1 - cfg.sameWeekdayWeight) * base + cfg.sameWeekdayWeight * hist[n - 7]; // same weekday last week
  }

  return {
    describe: () => ({ name: 'rule-based-v1', ...cfg }),

    decide(view) {
      const { day, products } = view;
      const events = [];
      const candidates = [];
      const act = (text) => (view.canOrder ? text : 'Reported only (no orders after Day 60)');

      for (const p of products) {
        const pid = p.product_id;
        const onHand = view.onHand(pid);
        const hist = view.salesHistory(pid);
        const cls = classOf(p);
        let f = forecast(hist, p);

        // Perishables: what will certainly be written off tomorrow morning, and what is at risk
        let doomed = 0, soon = 0;
        if (p.is_perishable) {
          for (const lot of view.lots(pid)) {
            if (lot.expiry <= day + 1) doomed += lot.qty;       // removed at the start of tomorrow
            else if (lot.expiry === day + 2) soon += lot.qty;   // sellable tomorrow only
          }
        }
        const atRisk = doomed + Math.max(0, soon - f);
        const effective = onHand - doomed;                      // stock that can actually sell tomorrow

        const soldOut = onHand === 0;
        const soldToday = hist[hist.length - 1];
        const f0 = f;
        if (soldOut) f *= cfg.soldOutUplift;                    // sales were censored by the stockout
        const cover = f > 0 ? effective / f : 99;

        let tier = 3;
        if (soldOut) {
          tier = 1;
          events.push({ product_id: pid, type: 'SOLD_OUT',
            detail: { sold_today: soldToday, forecast: r1(f0) },
            action: act(`Priority replenishment (tier 1); forecast raised x${cfg.soldOutUplift}`) });
        } else if (cover < cfg.lowStockCoverDays) {
          tier = 2;
          events.push({ product_id: pid, type: 'LOW_STOCK',
            detail: { on_hand: onHand, doomed, usable: effective, cover_days: r1(cover), forecast: r1(f) },
            action: act('Priority replenishment (tier 2)') });
        }

        if (p.is_perishable && atRisk >= cfg.expiryWarnMinUnits) {
          events.push({ product_id: pid, type: 'EXPIRY_WARNING',
            detail: { expire_tomorrow: doomed, expire_day_after: soon, forecast: r1(f), at_risk_units: r1(atRisk) },
            action: act('Expiring units excluded from usable stock; order sized to replace them') });
        }

        // Slow mover: shelf-stable stock that is high relative to OBSERVED sales
        let slow = false;
        if (!p.is_perishable && hist.length >= cfg.slowMoverMinHistoryDays && onHand > 0) {
          const k = Math.min(hist.length, 7);
          const avg = sum(hist.slice(hist.length - k)) / k;
          const coverObs = avg > 0 ? onHand / avg : 99;
          if (coverObs > cfg.slowMoverCoverDays) {
            slow = true;
            events.push({ product_id: pid, type: 'SLOW_MOVER',
              detail: { on_hand: onHand, avg_daily_sales: r1(avg), cover_days: r1(coverObs) },
              action: act(`Replenishment paused while cover > ${cfg.slowMoverCoverDays} days`) });
          }
        }

        // Replenishment: order up to a target, minus what can really sell tomorrow
        if (view.canOrder && !slow) {
          const target = f * cfg.targetCoverDays[cls] * cfg.safetyFactor[cls];
          const qty = Math.ceil(target - effective);
          if (qty > 0) {
            candidates.push({
              product_id: pid, qty, tier, cover,
              reason: ['sold out', 'low stock', 'routine top-up'][tier - 1],
              detail: { forecast: r1(f), target: r1(target), on_hand: onHand, doomed, usable: effective, class: cls },
            });
          }
        }
      }

      // Cash is allocated in this order: sold-out first, then low stock, then by lowest cover.
      candidates.sort((a, b) => a.tier - b.tier || a.cover - b.cover);
      return {
        requests: candidates.map(({ product_id, qty, reason, detail }) => ({ product_id, qty, reason, detail })),
        events,
      };
    },
  };
}