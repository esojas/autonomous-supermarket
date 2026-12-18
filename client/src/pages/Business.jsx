import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell, Legend, LineChart, Line,
} from 'recharts';
import { useApi } from '../api.js';
import { Async, Card, Stat, Table } from '../components.jsx';
import { money, money0, int, dec, pct, WEEKDAYS, hourLabel } from '../format.js';

const COLOR = { weekday: '#2f6fed', weekend: '#93b4f7', event: '#f59e0b', weekendLine: '#8b5cf6', revenue: '#2f6fed', profit: '#16a34a' };
const avg = (rows, k) => (rows.length ? rows.reduce((t, r) => t + r[k], 0) / rows.length : 0);
const goDay = (d) => { window.location.hash = `#/day/${d}`; };

function DayTip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="tip">
      <b>Day {d.day} · {WEEKDAYS[d.weekday]}</b><br />
      {int(d.customers)} customers · {money0(d.revenue_cents)}<br />
      {d.weather}{d.event_label ? ` · ${d.event_label}` : ''}<br />
      <span className="muted">Click to open this Daily Report</span>
    </div>
  );
}

export default function Business({ runId }) {
  const state = useApi(`/runs/${runId}/business`);
  return <Async state={state}>{(b) => <Body b={b} />}</Async>;
}

function Body({ b }) {
  const s = b.store, br = b.bridge, sh = b.shoppers;
  const cats = b.categories.map((c) => ({
    ...c,
    margin: c.revenue_cents ? (100 * c.gross_profit_cents) / c.revenue_cents : 0,
    share: (100 * c.revenue_cents) / s.revenue_cents,
  }));
  const stockBuild = br.closing_inventory_cents - br.opening_inventory_cents;
  const bridgeOk = s.profit_after_writeoffs_cents - stockBuild === br.cash_change_cents;
  const totalCustomers = b.missions.reduce((t, m) => t + m.customers, 0);

  // Sentences built from the stored numbers, so they cannot disagree with the run
  const eventWeekdays = b.daily.filter((d) => d.event_label && !d.is_weekend);
  const ordinaryWeekdays = b.daily.filter((d) => !d.event_label && !d.is_weekend);
  const topCat = cats[0];
  const bestMargin = [...cats].sort((x, y) => y.margin - x.margin)[0];
  const highlights = [
    `Weekdays averaged ${int(sh.weekday.avg_customers)} customers a day against ${int(sh.weekend.avg_customers)} at weekends (${pct(100 * (1 - sh.weekend.avg_customers / sh.weekday.avg_customers), 0)} fewer).`,
    eventWeekdays.length
      ? `${b.daily.filter((d) => d.event_label).length} Town Hall event day(s) occurred; on weekday events the store averaged ${int(avg(eventWeekdays, 'customers'))} customers versus ${int(avg(ordinaryWeekdays, 'customers'))} on ordinary weekdays.`
      : `${b.daily.filter((d) => d.event_label).length} event day(s) occurred in this run.`,
    `${topCat.category} earned the most revenue (${pct(topCat.share, 0)} of the total); ${bestMargin.category} had the highest gross margin (${pct(bestMargin.margin, 0)}).`,
    `Gross profit was ${money0(s.gross_profit_cents)} (${pct(s.gross_margin_pct)} of revenue); after ${money0(s.writeoff_cents)} of write-offs it was ${money0(s.profit_after_writeoffs_cents)}.`,
  ];

  const compare = [
    ['Days', (x) => x.days],
    ['Customers per day', (x) => int(x.avg_customers)],
    ['Transactions per day', (x) => int(x.avg_transactions)],
    ['Revenue per day', (x) => money0(x.avg_revenue_cents)],
    ['Basket size (units per transaction)', (x) => dec(x.units_per_transaction, 2)],
    ['Average transaction value', (x) => money(x.avg_transaction_value_cents)],
  ];

  const productCols = [
    { key: 'name', label: 'Product', render: (r) => <a href={`#/product/${r.product_id}`}>{r.name}</a> },
    { key: 'category', label: 'Category' },
    { key: 'units', label: 'Units', num: true, render: (r) => int(r.units) },
    { key: 'revenue_cents', label: 'Revenue', num: true, render: (r) => money0(r.revenue_cents) },
    { key: 'gross_profit_cents', label: 'Gross profit', num: true, render: (r) => money0(r.gross_profit_cents) },
  ];

  return (
    <>
      <h2>Part 1 · Business performance</h2>
      <p className="lede">What happened to the business over the 60 days?</p>

      <div className="grid stats">
        <Stat label="Customers" value={int(s.customers)} sub={`${int(sh.overall.avg_customers)} per day`} />
        <Stat label="Transactions" value={int(s.transactions)} />
        <Stat label="Units sold" value={int(s.units_sold)} />
        <Stat label="Sales revenue" value={money0(s.revenue_cents)} />
        <Stat label="Cost of goods sold" value={money0(s.cogs_cents)} />
        <Stat label="Gross profit" value={money0(s.gross_profit_cents)} sub={`${pct(s.gross_margin_pct)} margin`} />
        <Stat label="Expiry write-offs" value={money0(s.writeoff_cents)} sub="expired stock, at cost" />
        <Stat label="Closing operating cash" value={money0(s.closing_cash_cents)} sub={`opened at ${money0(s.opening_cash_cents)}`} />
        <Stat label="Closing inventory" value={money0(s.closing_inventory_cents)} sub="at cost" />
      </div>

      <Card title="Highlights">
        <ul className="plain">{highlights.map((h) => <li key={h}>{h}</li>)}</ul>
      </Card>

      <Card title="Customer activity across the 60 days" note="One bar per day. Click a bar to open that day’s Daily Report.">
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={b.daily} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="day" tickLine={false} />
            <YAxis width={44} />
            <Tooltip content={<DayTip />} cursor={{ fill: 'rgba(47,111,237,.08)' }} />
            <Bar dataKey="customers" cursor="pointer" onClick={(e) => goDay((e.payload ?? e).day)}>
              {b.daily.map((d) => (
                <Cell key={d.day} fill={d.event_label ? COLOR.event : d.is_weekend ? COLOR.weekend : COLOR.weekday} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
        <div className="legend">
          <span><i style={{ background: COLOR.weekday }} />Weekday</span>
          <span><i style={{ background: COLOR.weekend }} />Weekend</span>
          <span><i style={{ background: COLOR.event }} />Town Hall event</span>
        </div>
      </Card>

      <div className="grid two">
        <Card title="Weekday vs weekend">
          <table>
            <thead>
              <tr><th></th><th className="num">Weekdays</th><th className="num">Weekends</th><th className="num">All days</th></tr>
            </thead>
            <tbody>
              {compare.map(([label, f]) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td className="num">{f(sh.weekday)}</td>
                  <td className="num">{f(sh.weekend)}</td>
                  <td className="num">{f(sh.overall)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title="Customers by hour of day" note="Average customers per hour, weekday vs weekend.">
          <ResponsiveContainer width="100%" height={230}>
            <LineChart data={b.by_hour} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="hour" tickFormatter={(h) => String(h).padStart(2, '0')} />
              <YAxis width={36} />
              <Tooltip labelFormatter={hourLabel} formatter={(v) => dec(v, 0)} />
              <Legend />
              <Line dataKey="weekday" name="Weekday" stroke={COLOR.weekday} dot={false} strokeWidth={2} />
              <Line dataKey="weekend" name="Weekend" stroke={COLOR.weekendLine} dot={false} strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </Card>
      </div>

      <div style={{ height: 16 }} />
      <Card title="Why customers came" note="Each customer arrives on a shopping mission that shapes their basket (see the Model view).">
        <Table
          columns={[
            { key: 'mission', label: 'Mission', render: (r) => r.mission.replace(/_/g, ' ') },
            { key: 'customers', label: 'Customers', num: true, render: (r) => int(r.customers) },
            { key: 'share', label: 'Share', num: true, render: (r) => pct((100 * r.customers) / totalCustomers) },
          ]}
          rows={b.missions}
        />
      </Card>

      <Card title="Category performance">
        <ResponsiveContainer width="100%" height={300}>
          <BarChart data={cats} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" horizontal={false} />
            <XAxis type="number" tickFormatter={(v) => money0(v)} />
            <YAxis type="category" dataKey="category" width={165} />
            <Tooltip formatter={(v) => money0(v)} />
            <Legend />
            <Bar dataKey="revenue_cents" name="Revenue" fill={COLOR.revenue} />
            <Bar dataKey="gross_profit_cents" name="Gross profit" fill={COLOR.profit} />
          </BarChart>
        </ResponsiveContainer>
        <Table
          columns={[
            { key: 'category', label: 'Category' },
            { key: 'units', label: 'Units', num: true, render: (r) => int(r.units) },
            { key: 'revenue_cents', label: 'Revenue', num: true, render: (r) => money0(r.revenue_cents) },
            { key: 'share', label: 'Share', num: true, render: (r) => pct(r.share) },
            { key: 'gross_profit_cents', label: 'Gross profit', num: true, render: (r) => money0(r.gross_profit_cents) },
            { key: 'margin', label: 'Margin', num: true, render: (r) => pct(r.margin) },
          ]}
          rows={cats}
        />
      </Card>

      <div className="grid two">
        <Card title="Top 10 products by revenue"><Table columns={productCols} rows={b.top_products} /></Card>
        <Card title="Weakest 10 by gross profit" note={b.definitions.weak_products}>
          <Table columns={productCols} rows={b.weak_products} />
        </Card>
      </div>

      <div style={{ height: 16 }} />
      <Card title="Why cash is not profit" note="The A$40,000 opening stock is funded by the inventory budget, not from cash. Cash only pays for stock bought during the 60 days.">
        <table>
          <tbody>
            <tr><td>Gross profit</td><td className="num">{money(s.gross_profit_cents)}</td></tr>
            <tr><td>− Write-offs (expired stock at cost)</td><td className="num">{money(s.writeoff_cents)}</td></tr>
            <tr><td><b>= Profit after write-offs</b></td><td className="num"><b>{money(s.profit_after_writeoffs_cents)}</b></td></tr>
            <tr><td>− Increase in stock held (closing minus opening inventory, at cost)</td><td className="num">{money(stockBuild)}</td></tr>
            <tr><td><b>= Increase in operating cash</b></td><td className="num"><b>{money(br.cash_change_cents)}</b> {bridgeOk ? '✓' : '✗'}</td></tr>
          </tbody>
        </table>
        <p className="muted">
          Inventory at cost balances to {money(br.difference_cents)}: opening {money0(br.opening_inventory_cents)} + purchases {money0(br.purchases_cents)} − COGS {money0(br.cogs_cents)} − write-offs {money0(br.writeoffs_cents)} = closing {money0(br.closing_inventory_cents)}.
          Rent, wages, utilities and other overheads are outside the model boundary, so real cash would be lower.
        </p>
      </Card>

      <Card title="Definitions">
        <ul className="plain">
          {Object.entries(b.definitions).map(([k, v]) => <li key={k}><b>{k.replace(/_/g, ' ')}:</b> {v}</li>)}
        </ul>
      </Card>
    </>
  );
}