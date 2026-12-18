import { Async, Badge, Card, Stat, Table } from '../components.jsx';

export default function Assurance({ state }) {
  return <Async state={state}>{(a) => <Body a={a} />}</Async>;
}

function Body({ a }) {
  const groups = [];
  for (const c of a.checks) {
    let g = groups.find((x) => x.name === c.group);
    if (!g) groups.push((g = { name: c.group, checks: [] }));
    g.checks.push(c);
  }
  const passed = a.checks.filter((c) => c.status === 'PASS').length;
  const days = a.counts.daily_conditions;

  return (
    <>
      <h2>Part 4 · Commercial Assurance</h2>
      <p className="lede">Can the client trust the report? Each check recomputes a figure from stored history and compares it with a second, independent source.</p>

      <div className="grid stats">
        <Stat label="Run ID" value={<code>{a.run_id}</code>} />
        <Stat label="Overall" value={<Badge ok={a.status === 'PASS'}>{a.status}</Badge>} sub={`${passed} of ${a.checks.length} checks passed`} />
        <Stat label="Days retained" value={`${days} / 60`} />
        <Stat label="Integrity failures" value={a.failures.length} sub="contradictions in recorded history" />
      </div>

      {groups.map((g) => {
        const ok = g.checks.every((c) => c.status === 'PASS');
        return (
          <Card key={g.name}>
            <div className="group-title"><h3>{g.name}</h3><Badge ok={ok}>{ok ? 'PASS' : 'FAIL'}</Badge></div>
            {g.checks.map((c) => (
              <div className="check" key={c.title}>
                <div><Badge ok={c.status === 'PASS'}>{c.status}</Badge></div>
                <div>
                  <b>{c.title}</b>
                  <small>{c.formula}</small>
                  <div>{c.detail}</div>
                </div>
              </div>
            ))}
          </Card>
        );
      })}

      <Card title="Exceptions" note="An integrity failure is a contradiction in the recorded history, such as negative stock, an expired item sold, or a total that cannot be reconciled.">
        {a.failures.length === 0 ? (
          <p><Badge ok>NONE</Badge> No integrity failures or unexplained exceptions were found in this run.</p>
        ) : (
          <Table
            columns={[
              { key: 'group', label: 'Area' },
              { key: 'title', label: 'Check' },
              { key: 'detail', label: 'Detail' },
            ]}
            rows={a.failures}
          />
        )}
      </Card>

      <Card title="Business outcomes (disclosed, not integrity failures)" note="Stockouts, write-offs, slow movers and low cash can be legitimate simulated outcomes. They are reported here as zero when they did not occur.">
        <Table
          columns={[
            { key: 'label', label: 'Outcome' },
            { key: 'value', label: 'This run', num: true },
          ]}
          rows={a.business_outcomes}
        />
      </Card>

      <Card title="Records retained for audit">
        <Table
          columns={[{ key: 'table', label: 'History table' }, { key: 'rows', label: 'Rows for this run', num: true }]}
          rows={Object.entries(a.counts).map(([table, rows]) => ({ table, rows: rows.toLocaleString('en-AU') }))}
        />
        <p className="muted">
          To audit a figure, open the <a href="#/business">Business report</a>, click a day on the activity chart to reach its Daily Report, or click a product name to see its 60-day record.
        </p>
      </Card>
    </>
  );
}