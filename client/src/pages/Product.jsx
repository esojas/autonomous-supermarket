import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts';
import { useApi } from '../api.js';
import { Async, Card, Stat, Table, EventTag, ChainView } from '../components.jsx';
import { money, money0, int, pct } from '../format.js';

const goDay = (d) => { window.location.hash = `#/day/${d}`; };

export default function Product({ runId, productId }) {
  const state = useApi(`/runs/${runId}/products/${productId}`);
  return <Async state={state}>{(t) => <Body t={t} />}</Async>;
}

function Body({ t }) {
  const p = t.product, rows = t.timeline;
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  const ordered = rows.reduce((a, r) => a + (r.order?.ordered ?? 0), 0);
  const margin = (100 * (p.unit_price_cents - p.unit_cost_cents)) / p.unit_price_cents;

  return (
    <>
      <h2>{p.name}</h2>
      <p className="lede">{p.product_id} · {p.category} · full 60-day record read from stored stock movements, orders and Store Brain events.</p>

      <div className="grid stats">
        <Stat label="Price / cost" value={`${money(p.unit_price_cents)} / ${money(p.unit_cost_cents)}`} sub={`${pct(margin, 0)} gross margin`} />
        <Stat label="Shelf life" value={p.is_perishable ? `${p.shelf_life_days} day${p.shelf_life_days === 1 ? '' : 's'}` : 'Shelf-stable'} />
        <Stat label="Opening stock" value={int(p.initial_qty)} sub="units" />
        <Stat label="Units sold" value={int(sum('sold'))} />
        <Stat label="Units ordered" value={int(ordered)} sub="replenishment" />
        <Stat label="Expired" value={int(sum('expired'))} sub={`${money0(sum('expired') * p.unit_cost_cents)} at cost`} />
        <Stat label="Lost sales" value={int(sum('lost_units'))} sub={`${money0(sum('lost_units') * (p.unit_price_cents - p.unit_cost_cents))} margin`} />
      </div>

      <Card title="Daily sales, lost sales and closing stock" note="Click a bar to open that day’s Daily Report.">
        <ResponsiveContainer width="100%" height={280}>
          <ComposedChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="day" tickLine={false} />
            <YAxis width={40} />
            <Tooltip labelFormatter={(d) => `Day ${d}`} />
            <Legend />
            <Bar dataKey="sold" name="Sold" stackId="d" fill="#2f6fed" cursor="pointer" onClick={(e) => goDay((e.payload ?? e).day)} />
            <Bar dataKey="lost_units" name="Lost (out of stock)" stackId="d" fill="#dc2626" cursor="pointer" onClick={(e) => goDay((e.payload ?? e).day)} />
            <Line dataKey="closing" name="Closing stock" stroke="#16a34a" strokeWidth={2} dot={false} type="monotone" />
          </ComposedChart>
        </ResponsiveContainer>
      </Card>

      <Card title="Worked example: first sold-out alert" note="The Store Brain’s condition, its action, and what the stored records show next.">
        <ChainView chain={t.chain} />
      </Card>

      <Card title="Day-by-day record">
        <Table
          columns={[
            { key: 'day', label: 'Day', render: (r) => <a href={`#/day/${r.day}`}>Day {r.day}</a> },
            { key: 'received', label: 'Received', num: true, render: (r) => int(r.received) },
            { key: 'sold', label: 'Sold', num: true, render: (r) => int(r.sold) },
            { key: 'expired', label: 'Expired', num: true, render: (r) => int(r.expired) },
            { key: 'closing', label: 'Closing', num: true, render: (r) => int(r.closing) },
            { key: 'lost_units', label: 'Lost', num: true, render: (r) => (r.lost_units ? int(r.lost_units) : '—') },
            { key: 'order', label: 'Ordered at close', render: (r) => (r.order ? `${int(r.order.ordered)} for ${money(r.order.cost_cents)}${r.order.cash_constrained ? ' (cash-trimmed)' : ''}` : '—') },
            { key: 'events', label: 'Alerts', render: (r) => r.events.filter((e) => e.type !== 'REPLENISH').map((e) => <span key={e.type}><EventTag type={e.type} /> </span>) },
          ]}
          rows={rows}
        />
      </Card>
    </>
  );
}