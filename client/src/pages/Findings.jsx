import { useApi } from '../api.js';
import { Async, Badge, Card } from '../components.jsx';

export default function Findings({ runId }) {
  const state = useApi('/findings');
  return (
    <>
      <h2>Part 3 · Commercial diagnosis and management recommendations</h2>
      <p className="lede">What should the client consider next? Three findings from Parts 1 and 2, each following Observation → Evidence → Diagnosis → Business implication → Recommendation.</p>
      <Async state={state}>{(f) => <Body f={f} runId={runId} />}</Async>
    </>
  );
}

function Body({ f, runId }) {
  if (!f.run_id) {
    return <div className="card"><h3>Findings not written yet</h3><p className="muted">Add them to <code>server/findings.json</code>.</p></div>;
  }
  return (
    <>
      {!f.matches_submitted_run && (
        <div className="banner bad">These findings were written for <code>{f.run_id}</code>, but the Submitted Run is <code>{f.submitted_run_id ?? 'not selected'}</code>. Check the figures before relying on them.</div>
      )}
      {runId !== 'submitted' && (
        <div className="banner">The findings describe the Submitted Run, not the run currently selected.</div>
      )}

      {f.findings.map((x, i) => (
        <Card key={i}>
          <div className="finding-head">
            <h3>Finding {i + 1}: {x.title}</h3>
            <Badge ok={x.kind === 'result'}>{x.kind === 'result' ? 'Favourable result' : x.kind}</Badge>
          </div>
          <div className="step"><h4>Observation</h4><p>{x.observation}</p></div>
          <div className="step">
            <h4>Evidence</h4>
            <ul className="plain">
              {x.evidence.map((e, j) => (
                <li key={j}>
                    {e.text}{' '}
                    {e.verified && (e.verified.ok
                    ? <span className="ok" title="Re-checked against the stored run each time this page loads">✓ checked</span>
                    : <span className="error">✗ does not match the stored data (actual: {String(e.verified.actual)})</span>)}{' '}
                    {e.link && <a href={e.link}>trace →</a>}
                </li>
                ))}
            </ul>
          </div>
          <div className="step"><h4>Diagnosis</h4><p>{x.diagnosis}</p></div>
          <div className="step"><h4>Business implication</h4><p>{x.implication}</p></div>
          <div className="step rec"><h4>Recommendation</h4><p><b>{x.recommendation}</b></p></div>
          {x.limitation && <div className="step"><h4>Model limitation</h4><p>{x.limitation}</p></div>}
        </Card>
      ))}

      {f.model_limitations?.length > 0 && (
        <Card title="Model limitations that affect these conclusions">
          <ul className="plain">{f.model_limitations.map((m, i) => <li key={i}>{m}</li>)}</ul>
        </Card>
      )}
    </>
  );
}