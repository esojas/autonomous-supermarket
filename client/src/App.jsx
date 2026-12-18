import { useEffect, useState } from 'react';
import { useApi } from './api.js';
import { Badge } from './components.jsx';
import Business from './pages/Business.jsx';
import Operations from './pages/Operations.jsx';
import Assurance from './pages/Assurance.jsx';
import Daily from './pages/Daily.jsx';
import Product from './pages/Product.jsx';
import Declaration from './pages/Declaration.jsx';
import Runs from './pages/Runs.jsx';
import Findings from './pages/Findings.jsx';

const NAV = [
  ['declaration', 'Model'],
  ['business', '1 · Business'],
  ['operations', '2 · Operations'],
  ['findings', '3 · Findings'],
  ['assurance', '4 · Assurance'],
  ['day/1', 'Daily Reports'],
  ['runs', 'Runs'],
];

function useHash() {
  const read = () => window.location.hash.replace(/^#\/?/, '') || 'business';
  const [hash, setHash] = useState(read);
  useEffect(() => {
    const on = () => { setHash(read()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

export default function App() {
  const hash = useHash();
  const [page, arg] = hash.split('/');
  const [runId, setRunId] = useState('submitted');      // reloading the page always returns to the Submitted Run

  const runs = useApi('/runs');
  const submittedId = runs.data?.submitted_run_id;
  const assurance = useApi(`/runs/${runId}/assurance`);  // shared by the header badge and the Assurance page
  const viewing = runId === 'submitted' ? submittedId : runId;

  const viewRun = (id) => {
    setRunId(id === submittedId ? 'submitted' : id);
    window.location.hash = '#/business';
  };

  let view;
  if (page === 'declaration') view = <Declaration runId={runId} />;
  else if (page === 'business') view = <Business runId={runId} />;
  else if (page === 'operations') view = <Operations runId={runId} />;
  else if (page === 'findings') view = <Findings runId={runId} />;
  else if (page === 'assurance') view = <Assurance state={assurance} />;
  else if (page === 'day') view = <Daily runId={runId} day={arg} />;
  else if (page === 'product') view = <Product runId={runId} productId={arg} />;
  else if (page === 'runs') view = <Runs onView={viewRun} />;
  else view = <div className="card"><h3>Page not found</h3></div>;

  return (
    <>
      <header className="top">
        <div className="wrap">
          <div className="brand">
            <h1>Autonomous Supermarket · Swanston St / Town Hall, Melbourne</h1>
            <div className="runinfo">
              {viewing
                ? <>{runId === 'submitted' ? 'Submitted Run' : 'Viewing run'} <code>{viewing}</code></>
                : <span>No Submitted Run selected</span>}
              {assurance.data && <Badge ok={assurance.data.status === 'PASS'}>Assurance {assurance.data.status}</Badge>}
            </div>
          </div>
          <nav>
            {NAV.map(([to, label]) => (
              <a key={to} href={`#/${to}`} className={page === to.split('/')[0] ? 'active' : ''}>{label}</a>
            ))}
          </nav>
        </div>
      </header>
      <main>
        <div className="wrap">
          {runId !== 'submitted' && (
            <div className="banner">
              <span>You are viewing a development run, <b>not the Submitted Run</b>.</span>
              <button className="btn secondary" onClick={() => { setRunId('submitted'); window.location.hash = '#/business'; }}>
                Back to the Submitted Run
              </button>
            </div>
          )}
          {view}
        </div>
      </main>
    </>
  );
}