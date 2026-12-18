import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts';
import { useApi } from '../api.js';
import { Async, Card, Stat, Table } from '../components.jsx';
import { money, money0, int, dec, pct, WEEKDAYS } from '../format.js';

const pad = (h) => String(h).padStart(2, '0');
const nice = (s) => s.replace(/_/g, ' ');
const normalise = (arr) => { const t = arr.reduce((a, b) => a + b, 0); return arr.map((x) => (100 * x) / t); };

export default function Declaration({ runId }) {
  const state = useApi(`/runs/${runId}/declaration`);
  return <Async state={state}>{(d) => <Body d={d} />}</Async>;
}

function Body({ d }) {
  const { run, config: c, products } = d;
  const dem = c.demand, b = c.brain, rules = c.rules ?? {};
  const ruleBrain = b.lookbackDays !== undefined;
  const nameOf = (id) => products.find((p) => p.product_id === id)?.name ?? id;
  const categories = [...new Set(products.map((p) => p.category))];
  const popularity = c.product_popularity ?? {};

  const wd = normalise(dem.hourlyProfile.weekday), we = normalise(dem.hourlyProfile.weekend);
  const hours = wd.map((v, h) => ({ hour: h, weekday: v, weekend: we[h] }));

  const bandRows = (bands) => bands.map((x) => {
    const tot = Object.values(x.w).reduce((a, v) => a + v, 0);
    return { hours: `${pad(x.from)}:00–${pad(x.to)}:59`, mix: Object.entries(x.w).map(([m, w]) => `${nice(m)} ${pct((100 * w) / tot, 0)}`).join(' · ') };
  });
  const bandCols = [{ key: 'hours', label: 'Hours' }, { key: 'mix', label: 'Share of customers by mission' }];

  const wxText = (k) => {
    const w = dem.weather[k], parts = [];
    if (w.traffic != null && w.traffic !== 1) parts.push(`traffic ×${w.traffic}`);
    for (const [cat, v] of Object.entries(w.categoryBoost ?? {})) parts.push(`${cat} demand ×${v}`);
    for (const [id, v] of Object.entries(w.productBoost ?? {})) parts.push(`${nameOf(id)} demand ×${v}`);
    return parts.join('; ') || 'no effect';
  };

  const openingByCat = categories.map((cat) => {
    const ps = products.filter((p) => p.category === cat);
    return { category: cat, products: ps.length, perishable: ps.filter((p) => p.is_perishable).length,
      units: ps.reduce((t, p) => t + p.initial_qty, 0), cost_cents: ps.reduce((t, p) => t + p.opening_cost_cents, 0) };
  });

  const cls = (p) => (!p.is_perishable ? 'shelf_stable' : p.shelf_life_days <= b.shortLifeMaxDays ? 'short_life' : 'long_life');
  const shelf = products.filter((p) => p.is_perishable).map((p) => p.shelf_life_days);

  return (
    <>
      <h2>Model Declaration</h2>
      <p className="lede">The material assumptions behind this run, generated from the configuration stored (and frozen) with it. A real operating history would be needed to validate and calibrate them.</p>

      <div className="grid stats">
        <Stat label="Run ID" value={<code>{run.run_id}</code>} />
        <Stat label="Seed" value={run.seed} sub="same seed, same history" />
        <Stat label="Simulated days" value={c.days} sub={`day 1 is a ${WEEKDAYS[dem.startWeekday]}`} />
        <Stat label="Opening operating cash" value={money0(run.opening_cash_cents)} />
        <Stat label="Opening inventory" value={money0(d.opening_inventory_cents)} sub={`of ${money0(run.inventory_budget_cents)} budget`} />
        <Stat label="Replenishment lead time" value={`${c.lead_time_days} day`} sub="ordered at close, arrives next morning" />
        <Stat label="Store Brain" value={b.name} />
      </div>

      <Card title="1 · How customer activity is generated, and how it varies">
        <p>
          Expected customers per day = <b>{int(dem.baseCustomersPerDay)}</b> × a weekday factor × a weather factor × an event factor × daily noise
          (±{pct(100 * dem.dayNoiseSd, 0)} standard deviation). That total is spread across the 24 hours by an hourly profile, and each hour’s actual
          count is a Poisson draw, the standard model for independent arrivals, so quiet and busy hours vary naturally.
        </p>
        <div className="grid two">
          <div>
            <Table
              columns={[{ key: 'day', label: 'Weekday' }, { key: 'f', label: 'Traffic factor', num: true }]}
              rows={[1, 2, 3, 4, 5, 6, 0].map((k) => ({ day: WEEKDAYS[k], f: dec(dem.weekdayMultiplier[k], 2) }))}
            />
            <div style={{ height: 12 }} />
            <Table
              columns={[{ key: 'w', label: 'Weather' }, { key: 'p', label: 'Chance', num: true }, { key: 'e', label: 'Effect' }]}
              rows={Object.keys(dem.weather).map((k) => ({ w: k, p: pct(100 * dem.weatherProbabilities[k], 0), e: wxText(k) }))}
            />
            <p className="muted">Event days: {pct(100 * dem.event.probability, 0)} chance each day of a “{dem.event.label}” that multiplies traffic by {dem.event.trafficMultiplier}.</p>
          </div>
          <div>
            <p className="muted" style={{ marginTop: 0 }}>Share of a day’s customers arriving in each hour (%)</p>
            <ResponsiveContainer width="100%" height={230}>
              <LineChart data={hours} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="hour" tickFormatter={pad} />
                <YAxis width={36} tickFormatter={(v) => `${dec(v, 0)}%`} />
                <Tooltip labelFormatter={(h) => `${pad(h)}:00`} formatter={(v) => `${dec(v, 1)}%`} />
                <Legend />
                <Line dataKey="weekday" name="Weekday" stroke="#2f6fed" dot={false} strokeWidth={2} />
                <Line dataKey="weekend" name="Weekend" stroke="#8b5cf6" dot={false} strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </Card>

      <Card title="2 · How shopping behaviour and product demand are generated">
        <p>
          Every customer arrives on a <b>shopping mission</b> that depends on the hour and on weekday vs weekend. The mission sets how many items go in
          the basket (1 + a Poisson draw), the chance an item is taken twice, and how strongly each category is preferred. Each item is drawn with probability
          ∝ <b>product popularity × mission affinity × weather effect</b>, where popularity is the product’s planning demand (units per day, in the product table below).
          Customers’ wants are generated <i>before</i> stock is checked, so unmet demand can be measured.
        </p>
        <div className="grid two">
          <div><h3>Weekday missions by time</h3><Table columns={bandCols} rows={bandRows(dem.missionMix.weekday)} /></div>
          <div><h3>Weekend missions by time</h3><Table columns={bandCols} rows={bandRows(dem.missionMix.weekend)} /></div>
        </div>
        <h3 style={{ marginTop: 16 }}>Category affinity by mission (1 = neutral)</h3>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Mission</th><th className="num">Items per basket</th><th className="num">Chance of ×2</th>
                {categories.map((cat) => <th key={cat} className="num">{cat}</th>)}
              </tr>
            </thead>
            <tbody>
              {Object.entries(dem.missions).map(([m, x]) => (
                <tr key={m}>
                  <td>{nice(m)}</td>
                  <td className="num">{dec(1 + x.extraItemsMean, 1)}</td>
                  <td className="num">{pct(100 * x.doubleQtyProb, 0)}</td>
                  {categories.map((cat) => {
                    const v = x.categoryAffinity[cat] ?? 0.1;
                    return <td key={cat} className="num" style={{ background: `rgba(47,111,237,${Math.min(v / 5, 1) * 0.28})` }}>{dec(v, v < 1 ? 2 : 1)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="3 · How perishable stock and shelf life are handled">
        <ul className="plain">
          <li>{products.filter((p) => p.is_perishable).length} of {products.length} products are perishable, with shelf lives of {shelf.length ? `${Math.min(...shelf)} to ${Math.max(...shelf)} days` : 'n/a'}.</li>
          <li>{rules.expiry ?? 'Expiry rule not recorded in this run.'}</li>
          <li>Stock is kept as dated lots, one per delivery, so each unit has a known expiry day. {rules.stock_issue ?? ''}</li>
          <li>Expired units are removed from sale each morning before customers arrive and recorded as write-offs. Expired stock can never be sold.</li>
          <li>{rules.opening_stock ?? 'Opening-stock policy not recorded in this run.'}</li>
        </ul>
      </Card>

      <Card title="4 · How the Store Brain identifies stock, expiry and slow-moving conditions">
        {ruleBrain ? (
          <ul className="plain">
            <li><b>Forecast</b> (units tomorrow): the last {b.lookbackDays} days of sales blended with the planning estimate (weighted as {b.priorWeightDays} days) until enough history exists; from day 7, {pct(100 * b.sameWeekdayWeight, 0)} comes from the same weekday last week. The Brain sees only what an unattended store can observe (stock, sales, expiry); it cannot see lost demand.</li>
            <li><b>Sold out:</b> stock is zero at close. The forecast is raised ×{b.soldOutUplift} because sales were cut short by the stockout.</li>
            <li><b>Low stock:</b> usable stock (on hand minus units that expire tomorrow) is below {b.lowStockCoverDays} days of forecast sales.</li>
            <li><b>Expiry warning:</b> units expiring tomorrow, plus units expiring the day after that are unlikely to sell, total at least {b.expiryWarnMinUnits}.</li>
            <li><b>Expiry write-off:</b> logged when stock reaches its expiry day and is removed.</li>
            <li><b>Slow mover:</b> a shelf-stable product with at least {b.slowMoverMinHistoryDays} days of history whose stock exceeds {b.slowMoverCoverDays} days of its observed average sales.</li>
          </ul>
        ) : (
          <p>{b.rule ?? 'This run used the baseline rule.'} The baseline detects no conditions and logs only its orders.</p>
        )}
      </Card>

      <Card title="5 · How replenishment is decided under the cash constraint">
        {ruleBrain ? (
          <>
            <p>
              At the close of each day (except the last) the Brain orders <b>ceil(forecast × target cover × safety factor − usable stock)</b> for each product.
              Products are put into three classes with different targets, so materially different conditions are treated differently:
            </p>
            <Table
              columns={[
                { key: 'k', label: 'Class' }, { key: 'def', label: 'Definition' }, { key: 'n', label: 'Products', num: true },
                { key: 'cover', label: 'Target cover (days)', num: true }, { key: 'safety', label: 'Safety factor', num: true },
              ]}
              rows={[
                ['short_life', `Perishable, shelf life ≤ ${b.shortLifeMaxDays} days`],
                ['long_life', `Perishable, shelf life > ${b.shortLifeMaxDays} days`],
                ['shelf_stable', 'Not perishable'],
              ].map(([k, def]) => ({ k: nice(k), def, n: products.filter((p) => cls(p) === k).length, cover: b.targetCoverDays[k], safety: b.safetyFactor[k] }))}
            />
            <ul className="plain" style={{ marginTop: 10 }}>
              <li>Shelf-stable products flagged as slow movers are not reordered while the flag holds.</li>
              <li>Cash priority: sold-out products first, then low-stock, then routine top-ups, and within each group the lowest cover first.</li>
              <li>{rules.cash ?? 'Orders are trimmed to available cash when placed.'} The order cost leaves operating cash when the order is placed, and the stock arrives the next morning.</li>
            </ul>
          </>
        ) : (
          <p>{b.rule} {rules.cash}</p>
        )}
      </Card>

      <Card title="6 · Other assumptions that affect the commercial result">
        <ul className="plain">
          {rules.supplier_cost && <li>{rules.supplier_cost}</li>}
          {rules.stockout && <li>{rules.stockout}</li>}
          {(rules.limitations ?? []).map((l) => <li key={l}>{l}</li>)}
          {!rules.limitations && <li className="muted">Model limitations were not recorded in this run’s configuration. Start a new run to include them.</li>}
        </ul>
      </Card>

      <Card title="The product world" note={`Opening inventory costs ${money(d.opening_inventory_cents)}, within the ${money0(run.inventory_budget_cents)} budget.`}>
        <Table
          columns={[
            { key: 'category', label: 'Category' },
            { key: 'products', label: 'Products', num: true },
            { key: 'perishable', label: 'Perishable', num: true },
            { key: 'units', label: 'Opening units', num: true, render: (r) => int(r.units) },
            { key: 'cost_cents', label: 'Opening cost', num: true, render: (r) => money0(r.cost_cents) },
          ]}
          rows={openingByCat}
        />
        <div style={{ height: 12 }} />
        <Table
          columns={[
            { key: 'product_id', label: 'ID' },
            { key: 'name', label: 'Product', render: (p) => <a href={`#/product/${p.product_id}`}>{p.name}</a> },
            { key: 'category', label: 'Category' },
            { key: 'cost', label: 'Cost', num: true, render: (p) => money(p.unit_cost_cents) },
            { key: 'price', label: 'Price', num: true, render: (p) => money(p.unit_price_cents) },
            { key: 'margin', label: 'Margin', num: true, render: (p) => pct((100 * (p.unit_price_cents - p.unit_cost_cents)) / p.unit_price_cents, 0) },
            { key: 'initial_qty', label: 'Opening qty', num: true, render: (p) => int(p.initial_qty) },
            { key: 'oc', label: 'Opening cost', num: true, render: (p) => money0(p.opening_cost_cents) },
            { key: 'shelf', label: 'Shelf life', num: true, render: (p) => (p.is_perishable ? `${p.shelf_life_days} d` : '—') },
            { key: 'pop', label: 'Planning demand / day', num: true, render: (p) => (popularity[p.product_id] ?? '—') },
          ]}
          rows={products}
        />
      </Card>
    </>
  );
}