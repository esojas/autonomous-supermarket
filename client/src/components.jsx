import { Fragment } from 'react';
import { summarise, money, int } from './format.js';

export const Badge = ({ ok, children }) => <span className={`badge ${ok ? 'pass' : 'fail'}`}>{children}</span>;
export const EventTag = ({ type }) => <span className={`tag ${type}`}>{type.replace(/_/g, ' ').toLowerCase()}</span>;
export const ProductLink = ({ id, name }) => <a href={`#/product/${id}`}>{name ?? id}</a>;

export function Stat({ label, value, sub }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

export function Card({ title, note, children }) {
  return (
    <section className="card">
      {title && <h3>{title}</h3>}
      {note && <p className="note">{note}</p>}
      {children}
    </section>
  );
}

// columns: [{ key, label, num?, render?(row) }]
export function Table({ columns, rows, empty = 'Nothing to show.' }) {
  if (!rows.length) return <p className="muted">{empty}</p>;
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>{columns.map((c) => <th key={c.key} className={c.num ? 'num' : ''}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {columns.map((c) => (
                <td key={c.key} className={c.num ? 'num' : ''}>{c.render ? c.render(r) : r[c.key]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Async({ state, children }) {
  if (state.loading) return <p className="muted">Loading…</p>;
  if (state.error) return <p className="error">Could not load this view: {state.error.message}</p>;
  return children(state.data);
}

// An equation as boxes: [{ label, value, op? }]
export function Flow({ items }) {
  return (
    <div className="flow">
      {items.map((it, i) => (
        <Fragment key={i}>
          {it.op && <span>{it.op}</span>}
          <div className="box"><b>{it.value}</b><small>{it.label}</small></div>
        </Fragment>
      ))}
    </div>
  );
}

// Condition detected -> action taken -> recorded outcome (from /products/:id `chain`)
export function ChainView({ chain }) {
  if (!chain) return <p className="muted">No sold-out alert occurred for this product.</p>;
  const { condition, condition_day: d, action, outcome_day: next } = chain;
  return (
    <div className="chain">
      <div>
        <h4>1 · Condition detected (close of Day {d})</h4>
        <EventTag type={condition.type} />
        <p>{summarise(condition.detail)}</p>
        <p className="muted">{condition.action}</p>
      </div>
      <div>
        <h4>2 · Action taken (Day {d})</h4>
        {action
          ? <p>Ordered <b>{int(action.ordered)}</b> units for {money(action.cost_cents)}{action.cash_constrained ? ' (trimmed to available cash)' : ''}. Arrives the morning of Day {action.arrives_day}.</p>
          : <p className="muted">No order was placed (Day {d} was the last day of the run).</p>}
      </div>
      <div>
        <h4>3 · Recorded outcome (Day {d + 1})</h4>
        {next
          ? <p>Received {int(next.received)}, sold {int(next.sold)}, expired {int(next.expired)}; closing stock {int(next.closing)}; lost sales {int(next.lost_units)}. <a href={`#/day/${d + 1}`}>Open Day {d + 1} →</a></p>
          : <p className="muted">The run ended on this day.</p>}
      </div>
    </div>
  );
}