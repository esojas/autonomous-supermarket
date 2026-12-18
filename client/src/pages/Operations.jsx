import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts';
import { useApi } from '../api.js';
import { Async, Card, Stat, Table, EventTag, ProductLink, ChainView } from '../components.jsx';
import { money0, int, pct, hourLabel } from '../format.js';

const WHAT = {
  SOLD_OUT: 'Stock is zero at close → priority replenishment (tier 1) and the forecast is raised.',
  LOW_STOCK: 'Usable stock covers only a fraction of a day of expected sales → priority replenishment (tier 2).',
  EXPIRY_WARNING: 'Units expire tomorrow or are unlikely to sell in time → excluded from usable stock when sizing the order.',
  EXPIRY_WRITEOFF: 'Expired units are removed from sale each morning and written off.',
  SLOW_MOVER: 'A shelf-stable product holds many days of cover → replenishment is paused.',
  REPLENISH: 'An order is placed at close within available cash and arrives the next morning.',
  CASH_CONSTRAINED: 'An order was trimmed because operating cash could not cover it.',
};
const pattern = (s) => (s.last_day <= 14 ? 'Opening-stock overhang' : s.days_flagged >= 5 ? 'Persistent' : 'Occasional');

export default function Operations({ runId }) {
  const state = useApi(`/runs/${runId}/operations`);
  return <Async state={state}>{(o) => <Body o={o} runId={runId} />}</Async>;
}

function Body({ o, runId }) {
  const t = o.totals, r = o.replenishment;
  const ev = Object.fromEntries(o.events.map((e) => [e.type, e]));
  const lostRank = o.products.filter((p) => p.lost_units > 0).sort((a, b) => b.lost_margin_cents - a.lost_margin_cents);
  const woRank = o.products.filter((p) => p.writeoff_cents > 0).sort((a, b) => b.writeoff_cents - a.writeoff_cents);
  const slowTop = o.slow_movers[0] && o.products.find((p) => p.product_id === o.slow_movers[0].product_id);
  const chain = useApi(lostRank[0] ? `/runs/${runId}/products/${lostRank[0].product_id}` : null);

  const cases = [];
  if (lostRank[0]) {
    const p = lostRank[0];
    cases.push({ key: 'stockout', title: 'Biggest stockout', p, text:
      `${p.name} was at zero when the store closed on ${p.sold_out_days} of 60 days${p.avg_runout_hour != null ? `, with the first missed sale typically around ${hourLabel(Math.round(p.avg_runout_hour))}` : ''}. Customers missed ${int(p.lost_units)} units (${money0(p.lost_margin_cents)} of margin). The Store Brain placed a priority order each time, but stock arrives the next morning, so a mid-day run-out cannot be fixed within the day.` });
  }
  if (woRank[0]) {
    const p = woRank[0];
    cases.push({ key: 'writeoff', title: 'Biggest write-off', p, text:
      `${p.name} (shelf life ${p.shelf_life_days} day${p.shelf_life_days === 1 ? '' : 's'}) lost ${int(p.expired_units)} units to expiry, ${money0(p.writeoff_cents)} at cost: ${pct((100 * p.writeoff_cents) / t.writeoff_cents, 0)} of all write-offs. Unsold units are removed the morning they expire, and the Brain excludes them when sizing the next order.` });
  }
  if (slowTop) {
    cases.push({ key: 'slow', title: 'Most persistent slow mover', p: slowTop, text:
      `${slowTop.name} was flagged as slow-moving on ${slowTop.slow_mover_days} days, and ${int(slowTop.closing_units)} units (${money0(slowTop.closing_value_cents)} at cost) remain at close. While cover stays above the threshold the Brain pauses replenishment rather than buying more.` });
  }

  const productCols = (extra) => [
    { key: 'name', label: 'Product', render: (p) => <ProductLink id={p.product_id} name={p.name} /> },
    ...extra,
  ];

  return (
    <>
      <h2>Part 2 · Inventory and autonomous operations</h2>
      <p className="lede">What operational problems occurred, and what did the Store Brain do?</p>

      <div className="grid stats">
        <Stat label="Sold-out events" value={int(ev.SOLD_OUT.events)} sub={`product-days, ${ev.SOLD_OUT.products} products`} />
        <Stat label="Low-stock events" value={int(ev.LOW_STOCK.events)} sub={`${ev.LOW_STOCK.products} products`} />
        <Stat label="Expired units" value={int(t.expired_units)} sub={`${money0(t.writeoff_cents)} written off`} />
        <Stat label="Lost sales" value={`${int(t.lost_units)} units`} sub={`${money0(t.lost_margin_cents)} margin missed`} />
        <Stat label="Replenishment spend" value={money0(r.spend_cents)} sub={`${int(r.orders)} orders · ${int(r.ordered_units)} units`} />
        <Stat label="Cash-constrained orders" value={int(r.cash_constrained_orders)} sub={`lowest cash ${money0(r.lowest_cash_cents)}`} />
        <Stat label="Closing inventory" value={money0(o.closing_inventory.value_cents)} sub={`${int(o.closing_inventory.units)} units at cost`} />
      </div>

      {cases.map((c) => (
        <section className="card case" key={c.key}>
          <h3>{c.title}: <ProductLink id={c.p.product_id} name={c.p.name} /></h3>
          <p>{c.text}</p>
          <a href={`#/product/${c.p.product_id}`}>Open the 60-day product record →</a>
        </section>
      ))}

      <Card title="Worked example: condition → action → recorded outcome" note={lostRank[0] ? `The first sold-out alert for ${lostRank[0].name}, followed through the stored records.` : undefined}>
        {lostRank[0] ? <Async state={chain}>{(t2) => <ChainView chain={t2.chain} />}</Async> : <p className="muted">No stockouts occurred.</p>}
      </Card>

      <Card title="Store Brain operations" note="Every event type is listed, including those that did not occur. Sold-out and low-stock counts are product-days at close.">
        <Table
          columns={[
            { key: 'type', label: 'Event', render: (e) => <EventTag type={e.type} /> },
            { key: 'events', label: 'Count', num: true, render: (e) => int(e.events) },
            { key: 'products', label: 'Products', num: true, render: (e) => int(e.products) },
            { key: 'what', label: 'What the Store Brain does', render: (e) => WHAT[e.type] },
          ]}
          rows={o.events}
        />
      </Card>

      <Card title="Cash constraint">
        {r.cash_constrained_orders === 0 ? (
          <p><b>No replenishment was constrained by cash.</b> The lowest operating-cash balance was {money0(r.lowest_cash_cents)}, against {money0(r.spend_cents)} of total purchases, because each day’s sales are banked before the evening order is placed. The trimming logic is exercised separately with a stress run (see the README).</p>
        ) : (
          <p><b>{int(r.cash_constrained_orders)} orders were trimmed</b> to available cash. The lowest balance was {money0(r.lowest_cash_cents)}. Sold-out products were served first, then low-stock, then the lowest cover.</p>
        )}
      </Card>

      <div className="grid two">
        <Card title="Stockouts and lost sales by product" note="Top 10 by margin missed. Run-out hour is when the first sale was missed.">
          <Table
            columns={productCols([
              { key: 'sold_out_days', label: 'Sold-out days', num: true },
              { key: 'lost_units', label: 'Lost units', num: true, render: (p) => int(p.lost_units) },
              { key: 'lost_margin_cents', label: 'Margin missed', num: true, render: (p) => money0(p.lost_margin_cents) },
              { key: 'avg_runout_hour', label: 'Runs out ~', num: true, render: (p) => (p.avg_runout_hour == null ? '—' : hourLabel(Math.round(p.avg_runout_hour))) },
            ])}
            rows={lostRank.slice(0, 10)}
            empty="No stockouts occurred."
          />
        </Card>
        <Card title="Expiry write-offs by product" note="Top 8 at purchase cost.">
          <Table
            columns={productCols([
              { key: 'shelf_life_days', label: 'Shelf life', num: true, render: (p) => `${p.shelf_life_days} d` },
              { key: 'expired_units', label: 'Expired units', num: true, render: (p) => int(p.expired_units) },
              { key: 'writeoff_cents', label: 'Write-off', num: true, render: (p) => money0(p.writeoff_cents) },
            ])}
            rows={woRank.slice(0, 8)}
            empty="No stock expired."
          />
        </Card>
      </div>

      <div style={{ height: 16 }} />
      <Card title="Slow-moving products" note="“Opening-stock overhang” means the flag cleared within the first two weeks as the opening cover sold down. “Persistent” means high cover for five or more days.">
        <Table
          columns={productCols([
            { key: 'days_flagged', label: 'Days flagged', num: true },
            { key: 'first_day', label: 'First', num: true },
            { key: 'last_day', label: 'Last', num: true },
            { key: 'avg_cover_days', label: 'Avg cover (days)', num: true },
            { key: 'pattern', label: 'Pattern', render: (s) => pattern(s) },
          ])}
          rows={o.slow_movers}
          empty="No slow movers were flagged."
        />
      </Card>

      <Card title="By category">
        <Table
          columns={[
            { key: 'category', label: 'Category' },
            { key: 'sold_out_days', label: 'Sold-out days', num: true, render: (c) => int(c.sold_out_days) },
            { key: 'lost_margin_cents', label: 'Margin missed', num: true, render: (c) => money0(c.lost_margin_cents) },
            { key: 'expired_units', label: 'Expired units', num: true, render: (c) => int(c.expired_units) },
            { key: 'writeoff_cents', label: 'Write-off', num: true, render: (c) => money0(c.writeoff_cents) },
            { key: 'ordered_units', label: 'Units ordered', num: true, render: (c) => int(c.ordered_units) },
            { key: 'spend_cents', label: 'Replenishment', num: true, render: (c) => money0(c.spend_cents) },
            { key: 'closing_units', label: 'Closing units', num: true, render: (c) => int(c.closing_units) },
            { key: 'closing_value_cents', label: 'Closing value', num: true, render: (c) => money0(c.closing_value_cents) },
          ]}
          rows={o.categories}
        />
      </Card>

      <div className="grid two">
        <Card title="Daily sales vs replenishment spend">
          <ResponsiveContainer width="100%" height={230}>
            <LineChart data={r.by_day} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="day" />
              <YAxis width={64} tickFormatter={(v) => money0(v)} />
              <Tooltip formatter={(v) => money0(v)} labelFormatter={(d) => `Day ${d}`} />
              <Legend />
              <Line dataKey="sales_cents" name="Sales" stroke="#2f6fed" dot={false} strokeWidth={2} />
              <Line dataKey="spend_cents" name="Replenishment" stroke="#f59e0b" dot={false} strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Operating cash at close of each day">
          <ResponsiveContainer width="100%" height={230}>
            <LineChart data={r.by_day} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="day" />
              <YAxis width={64} tickFormatter={(v) => money0(v)} />
              <Tooltip formatter={(v) => money0(v)} labelFormatter={(d) => `Day ${d}`} />
              <Line dataKey="closing_cash_cents" name="Closing cash" stroke="#16a34a" dot={false} strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </Card>
      </div>

      <div style={{ height: 16 }} />
      <Card title="Definitions">
        <ul className="plain">{Object.entries(o.definitions).map(([k, v]) => <li key={k}><b>{k.replace(/_/g, ' ')}:</b> {v}</li>)}</ul>
      </Card>
    </>
  );
}