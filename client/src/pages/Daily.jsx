import { useState } from 'react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { useApi } from '../api.js';
import { Async, Badge, Card, Stat, Table, EventTag, ProductLink, Flow } from '../components.jsx';
import { money, money0, int, dec, WEEKDAYS, hourLabel, summarise } from '../format.js';

export default function Daily({ runId, day }) {
  const n = Math.max(1, Number(day) || 1);
  const state = useApi(`/runs/${runId}/days/${n}`);
  const total = state.data?.days ?? 60;
  const go = (x) => { window.location.hash = `#/day/${Math.min(total, Math.max(1, x))}`; };

  return (
    <>
      <h2>Daily Report</h2>
      <p className="lede">Audit evidence for one simulated day. Every figure is read from this run’s stored history.</p>
      <div className="daynav">
        <button className="btn secondary" disabled={n <= 1} onClick={() => go(n - 1)}>← Previous</button>
        <select value={n} onChange={(e) => go(Number(e.target.value))}>
          {Array.from({ length: total }, (_, i) => <option key={i} value={i + 1}>Day {i + 1}</option>)}
        </select>
        <button className="btn secondary" disabled={n >= total} onClick={() => go(n + 1)}>Next →</button>
      </div>
      <Async state={state}>{(d) => <Body d={d} runId={runId} />}</Async>
    </>
  );
}

function Body({ d, runId }) {
  const [type, setType] = useState('ALL');
  const c = d.conditions, s = d.summary, inv = d.inventory, cash = d.cash;
  const allPass = d.checks.every((x) => x.pass);
  const lostUnits = d.lost_sales.reduce((t, l) => t + l.units_lost, 0);
  const lostRevenue = d.lost_sales.reduce((t, l) => t + l.lost_revenue_cents, 0);
  const types = [...new Set(d.brain_events.map((e) => e.event_type))];
  const shown = type === 'ALL' ? d.brain_events : d.brain_events.filter((e) => e.event_type === type);

  const orderCols = [
    { key: 'name', label: 'Product', render: (o) => <ProductLink id={o.product_id} name={o.name} /> },
    { key: 'requested_qty', label: 'Requested', num: true, render: (o) => int(o.requested_qty) },
    { key: 'ordered_qty', label: 'Ordered', num: true, render: (o) => int(o.ordered_qty) },
    { key: 'total_cost_cents', label: 'Cost', num: true, render: (o) => money(o.total_cost_cents) },
    { key: 'cash_constrained', label: 'Cash-trimmed', render: (o) => (o.cash_constrained ? 'Yes' : '—') },
  ];

  return (
    <>
      <Card>
        <h3>Day {d.day} · {WEEKDAYS[c.weekday]} · {c.weather} {c.event_label ? `· ${c.event_label} ` : ''}
          <Badge ok={allPass}>{allPass ? 'Day reconciles' : 'Check failed'}</Badge></h3>
        <p className="muted" style={{ margin: 0 }}>
          Traffic ×{dec(c.traffic_multiplier, 2)} → expected {int(c.expected_customers)} customers; actual {int(s.customers)}.
        </p>
      </Card>

      <div className="grid stats">
        <Stat label="Customers" value={int(s.customers)} />
        <Stat label="Transactions" value={int(s.transactions)} />
        <Stat label="Units sold" value={int(s.units)} />
        <Stat label="Revenue" value={money(s.revenue_cents)} />
        <Stat label="Gross profit" value={money(s.gross_profit_cents)} />
        <Stat label="Lost sales" value={`${int(lostUnits)} units`} sub={money(lostRevenue)} />
      </div>

      <Card title="Daily reconciliation" note="Recomputed from stored records for this day only.">
        {d.checks.map((x) => (
          <div className="check" key={x.title}>
            <div><Badge ok={x.pass}>{x.pass ? 'PASS' : 'FAIL'}</Badge></div>
            <div><b>{x.title}</b><small>{x.detail}</small></div>
          </div>
        ))}
      </Card>

      <div className="grid two">
        <Card title="Inventory flow (units)" note={d.day === 1 ? 'Day 1 “received” includes the opening inventory.' : undefined}>
          <Flow items={[
            { label: 'at start', value: int(inv.stock_start) },
            { op: '+', label: 'received', value: int(inv.received) },
            { op: '−', label: 'sold', value: int(inv.sold) },
            { op: '−', label: 'expired', value: int(inv.expired) },
            { op: '=', label: `at close (${money0(inv.closing_value_cents)})`, value: int(inv.stock_close) },
          ]} />
        </Card>
        <Card title="Cash flow">
          <Flow items={[
            { label: 'opening cash', value: money0(cash.open_cents) },
            { op: '+', label: 'sales', value: money0(cash.sales_cents) },
            { op: '−', label: 'replenishment', value: money0(cash.replenishment_cents) },
            { op: '=', label: 'closing cash', value: money0(cash.close_cents) },
          ]} />
        </Card>
      </div>

      <div style={{ height: 16 }} />
      <div className="grid two">
        <Card title="Customers by hour">
          <ResponsiveContainer width="100%" height={210}>
            <BarChart data={d.hourly} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="hour" tickFormatter={(h) => String(h).padStart(2, '0')} />
              <YAxis width={34} />
              <Tooltip labelFormatter={hourLabel} />
              <Bar dataKey="customers" fill="#2f6fed" />
            </BarChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Top products sold">
          <Table
            columns={[
              { key: 'name', label: 'Product', render: (p) => <ProductLink id={p.product_id} name={p.name} /> },
              { key: 'units', label: 'Units', num: true, render: (p) => int(p.units) },
              { key: 'revenue_cents', label: 'Revenue', num: true, render: (p) => money(p.revenue_cents) },
            ]}
            rows={d.top_products}
          />
        </Card>
      </div>

      <div style={{ height: 16 }} />
      <div className="grid two">
        <Card title="Lost sales (stock ran out)">
          <Table
            columns={[
              { key: 'name', label: 'Product', render: (l) => <ProductLink id={l.product_id} name={l.name} /> },
              { key: 'units_lost', label: 'Units', num: true },
              { key: 'first_hour', label: 'First missed', num: true, render: (l) => hourLabel(l.first_hour) },
              { key: 'lost_revenue_cents', label: 'Revenue', num: true, render: (l) => money(l.lost_revenue_cents) },
            ]}
            rows={d.lost_sales}
            empty="No sales were missed today."
          />
        </Card>
        <Card title="Customer missions">
          <Table
            columns={[
              { key: 'mission', label: 'Mission', render: (m) => m.mission.replace(/_/g, ' ') },
              { key: 'customers', label: 'Customers', num: true, render: (m) => int(m.customers) },
            ]}
            rows={d.missions}
          />
        </Card>
      </div>

      <div style={{ height: 16 }} />
      <div className="grid two">
        <Card title={d.day > 1 ? `Delivered this morning (ordered Day ${d.day - 1})` : 'Delivered this morning'}>
          <Table columns={orderCols} rows={d.received_this_morning} empty={d.day === 1 ? 'Day 1 opens with the opening inventory only.' : 'Nothing was ordered the day before.'} />
        </Card>
        <Card title={`Ordered at close (arrives Day ${d.day + 1})`}>
          <Table columns={orderCols} rows={d.orders_placed} empty={d.day === d.days ? 'No orders are placed after the close of the final day.' : 'No orders were placed.'} />
        </Card>
      </div>

      <div style={{ height: 16 }} />
      <Card title={`Store Brain alerts and actions (${d.brain_events.length})`}>
        <div className="daynav">
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="ALL">All event types</option>
            {types.map((t) => <option key={t} value={t}>{t.replace(/_/g, ' ').toLowerCase()}</option>)}
          </select>
          <span className="muted">{shown.length} shown</span>
        </div>
        <Table
          columns={[
            { key: 'event_type', label: 'Event', render: (e) => <EventTag type={e.event_type} /> },
            { key: 'name', label: 'Product', render: (e) => (e.product_id ? <ProductLink id={e.product_id} name={e.name} /> : '—') },
            { key: 'detail', label: 'Evidence', render: (e) => summarise(e.detail) },
            { key: 'action_taken', label: 'Action' },
          ]}
          rows={shown}
          empty="No Store Brain events on this day."
        />
      </Card>

      <Transactions runId={runId} day={d.day} total={s.transactions} />
    </>
  );
}

function Transactions({ runId, day, total }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const size = 25;
  const state = useApi(open ? `/runs/${runId}/days/${day}/transactions?limit=${size}&offset=${page * size}` : null);

  return (
    <Card title="Transactions" note="The raw stored records behind this day’s revenue, in the order they happened.">
      {!open ? (
        <button className="btn" onClick={() => setOpen(true)}>Show the {int(total)} transactions</button>
      ) : (
        <>
          <div className="daynav">
            <button className="btn secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>← Previous</button>
            <button className="btn secondary" disabled={(page + 1) * size >= total} onClick={() => setPage(page + 1)}>Next →</button>
            <span className="muted">{page * size + 1}–{Math.min((page + 1) * size, total)} of {int(total)}</span>
          </div>
          <Async state={state}>{(rows) => (
            <Table
              columns={[
                { key: 'txn_id', label: 'Txn #', num: true },
                { key: 'hour', label: 'Hour', render: (x) => hourLabel(x.hour) },
                { key: 'mission', label: 'Mission', render: (x) => x.mission.replace(/_/g, ' ') },
                { key: 'items', label: 'Items' },
                { key: 'total_cents', label: 'Total', num: true, render: (x) => money(x.total_cents) },
              ]}
              rows={rows}
            />
          )}</Async>
        </>
      )}
    </Card>
  );
}