import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import express from 'express';
import cors from 'cors';
import { openDb } from './db.js';
import { buildCatalogue } from './catalogue.js';
import { runSimulation } from './engine.js';
import { getBrain, PUBLIC_MODES } from './brains.js';
import { assuranceReport } from './assurance.js';
import * as report from './report.js';


const db = openDb();
const app = express();
app.use(cors());
app.use(express.json());

const fail = (status, message) => Object.assign(new Error(message), { status });
const wrap = (fn) => (req, res) => {
  try { res.json(fn(req)); }
  catch (e) { res.status(e.status ?? 500).json({ error: e.message }); }
};

// 'submitted' is an alias for the run chosen with `npm run submit`
function runIdOf(req) {
  const id = req.params.runId;
  if (id !== 'submitted') return id;
  const row = db.prepare(`SELECT run_id FROM submitted_run WHERE id=1`).get();
  if (!row) throw fail(404, 'No Submitted Run has been selected yet');
  return row.run_id;
}

app.get('/api/health', wrap(() => ({ ok: true })));
app.get('/api/runs', wrap(() => report.listRuns(db)));

// Start a new run (synchronous, ~3 s). The Submitted Run is never touched.
app.post('/api/runs', wrap((req) => {
  const mode = req.body?.brain ?? 'brain';
  if (!PUBLIC_MODES.includes(mode)) throw fail(400, `brain must be one of: ${PUBLIC_MODES.join(', ')}`);
  const seed = Number.isInteger(req.body?.seed) ? req.body.seed : Math.floor(Math.random() * 1_000_000);
  const res = runSimulation(db, { seed, products: buildCatalogue(), brain: getBrain(mode), label: mode });
  return { run_id: res.runId, seed, brain: mode, assurance: assuranceReport(db, res.runId).status };
}));

app.get('/api/runs/:runId/declaration', wrap((req) => report.modelDeclaration(db, runIdOf(req))));
app.get('/api/runs/:runId/business', wrap((req) => report.businessReport(db, runIdOf(req))));
app.get('/api/runs/:runId/operations', wrap((req) => report.operationsReport(db, runIdOf(req))));
app.get('/api/runs/:runId/assurance', wrap((req) => { const id = runIdOf(req); report.getRun(db, id); return assuranceReport(db, id); }));
app.get('/api/runs/:runId/days/:day', wrap((req) => report.dailyReport(db, runIdOf(req), Number(req.params.day))));
app.get('/api/runs/:runId/days/:day/transactions', wrap((req) =>
  report.dayTransactions(db, runIdOf(req), Number(req.params.day), Number(req.query.limit ?? 50), Number(req.query.offset ?? 0))));
app.get('/api/runs/:runId/products/:productId', wrap((req) => report.productTimeline(db, runIdOf(req), req.params.productId)));


function dig(obj, path) {
  return path.split('.').reduce((o, part) => {
    const m = part.match(/^(\w+)\[(\w+)=([^\]]+)\]$/);          // e.g. products[product_id=RTE03]
    return m ? o?.[m[1]]?.find((x) => String(x[m[2]]) === m[3]) : o?.[part];
  }, obj);
}

app.get('/api/findings', wrap(() => {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'findings.json');
  const findings = JSON.parse(fs.readFileSync(file, 'utf8'));
  const submitted = db.prepare(`SELECT run_id FROM submitted_run WHERE id=1`).get()?.run_id ?? null;

  const cache = {};
  const load = (source) => {                                     // "operations", or "operations@lean" for another run
    const [kind, label] = source.split('@');
    cache.runs ??= report.listRuns(db);
    if (kind === 'runs') return cache.runs;
    const runId = label ? cache.runs.runs.find((r) => r.label === label)?.run_id : submitted;
    if (!runId) throw new Error(`no run for ${source}`);
    cache[source] ??= kind === 'business' ? report.businessReport(db, runId) : report.operationsReport(db, runId);
    return cache[source];
  };
  const check = (v) => {
    if (!v || !submitted) return null;
    try {
      const data = load(v.source);
      let actual = dig(data, v.path);
      if (v.per) actual = Math.round((100 * actual) / dig(data, v.per));   // percentage share
      const ok = v.equals !== undefined ? actual === v.equals : actual >= v.between[0] && actual <= v.between[1];
      return { ok, actual: actual ?? null };
    } catch {
      return { ok: false, actual: null };
    }
  };
  for (const f of findings.findings ?? []) for (const e of f.evidence ?? []) e.verified = check(e.verify);

  return { ...findings, submitted_run_id: submitted, matches_submitted_run: !!findings.run_id && findings.run_id === submitted };
}));

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'client', 'dist');
if (fs.existsSync(dist)) app.use(express.static(dist));
const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`API listening on http://localhost:${PORT}`));