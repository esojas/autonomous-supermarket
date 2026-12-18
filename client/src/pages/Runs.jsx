import { useState } from 'react';
import { api, useApi } from '../api.js';
import { Async, Badge, Card, Table } from '../components.jsx';
import { money0 } from '../format.js';

export default function Runs({ onView }) {
  const [version, setVersion] = useState(0);
  const state = useApi('/runs', version);
  return (
    <>
      <h2>Simulation runs</h2>
      <p className="lede">
        Each run is one complete 60-day history. Runs are append-only: starting a new run never changes an earlier one,
        and the Submitted Run cannot be changed from the application.
      </p>
      <NewRun onDone={() => setVersion((v) => v + 1)} onView={onView} />
      <Card title="All runs" note="“Write-offs + lost margin” is the combined cost of waste and stockouts. Lower is better.">
        <Async state={state}>{(d) => <RunTable d={d} onView={onView} />}</Async>
      </Card>
    </>
  );
}

function NewRun({ onDone, onView }) {
  const [brain, setBrain] = useState('brain');
  const [seed, setSeed] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  async function start() {
    setBusy(true); setError(null); setResult(null);
    try {
      const body = { brain };
      if (seed.trim() !== '') {
        const n = Number(seed);
        if (!Number.isInteger(n) || n < 0) throw new Error('Seed must be a whole number, or leave it blank for a random one.');
        body.seed = n;
      }
      const r = await api('/runs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      setResult(r);
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Start a new run" note="Simulates 60 days in a few seconds and stores the complete history as a new run. Stochastic behaviour means a different seed gives different results.">
      <div className="form">
        <label>Store Brain
          <select value={brain} onChange={(e) => setBrain(e.target.value)}>
            <option value="brain">Rule-based Store Brain</option>
            <option value="baseline">Baseline (simple top-up)</option>
          </select>
        </label>
        <label>Seed (optional)
          <input value={seed} onChange={(e) => setSeed(e.target.value)} placeholder="random" inputMode="numeric" />
        </label>
        <button className="btn" onClick={start} disabled={busy}>{busy ? 'Simulating…' : 'Start run'}</button>
      </div>
      {busy && <p className="muted">Simulating 60 days. This takes a few seconds.</p>}
      {error && <p className="error">Could not start the run: {error.message}</p>}
      {result && (
        <p>
          Finished <code>{result.run_id}</code> (seed {result.seed}) · Assurance <Badge ok={result.assurance === 'PASS'}>{result.assurance}</Badge>{' '}
          <button className="btn secondary" onClick={() => onView(result.run_id)}>View this run</button>
        </p>
      )}
    </Card>
  );
}

function RunTable({ d, onView }) {
  return (
    <Table
      columns={[
        { key: 'run_id', label: 'Run', render: (r) => <code>{r.run_id}</code> },
        { key: 'created_at', label: 'Created', render: (r) => new Date(r.created_at).toLocaleString('en-AU') },
        { key: 'label', label: 'Brain', render: (r) => r.label ?? r.brain ?? '—' },
        { key: 'seed', label: 'Seed', num: true },
        { key: 'revenue', label: 'Revenue', num: true, render: (r) => (r.headline ? money0(r.headline.revenue_cents) : '—') },
        { key: 'gp', label: 'Gross profit', num: true, render: (r) => (r.headline ? money0(r.headline.revenue_cents - r.headline.cogs_cents) : '—') },
        { key: 'waste', label: 'Write-offs + lost margin', num: true, render: (r) => (r.headline ? money0(r.headline.writeoff_cents + r.headline.lost_margin_cents) : '—') },
        { key: 'status', label: 'Status', render: (r) => <>{r.status} {r.is_submitted && <Badge ok>SUBMITTED</Badge>}</> },
        { key: 'view', label: '', render: (r) => (r.status === 'completed' ? <button className="btn secondary" onClick={() => onView(r.run_id)}>View</button> : null) },
      ]}
      rows={d.runs}
      empty="No runs yet. Start one above."
    />
  );
}