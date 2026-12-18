import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(here, '..', 'data', 'supermarket.db');

try {
  for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) fs.rmSync(f, { force: true });
} catch {
  console.error('Could not delete the old database. Stop `npm run dev` (or any other running server) and try again.');
  process.exit(1);
}

// Imported only now, so openDb() creates a brand-new file
const { openDb } = await import('./db.js');
const { buildCatalogue } = await import('./catalogue.js');
const { runSimulation } = await import('./engine.js');
const { getBrain } = await import('./brains.js');
const { assuranceReport } = await import('./assurance.js');

const SEED = 1234;
const db = openDb();
let submitted = null;

for (const mode of ['baseline', 'lean', 'brain']) {          // 'brain' last, so it is the newest run
  const t0 = Date.now();
  const res = runSimulation(db, { seed: SEED, products: buildCatalogue(), brain: getBrain(mode), label: mode });
  const tSim = Date.now() - t0;
  const rep = assuranceReport(db, res.runId);
  const tAssure = Date.now() - t0 - tSim;
  console.log(`${mode.padEnd(9)}${res.runId}  simulate ${tSim} ms + assurance ${tAssure} ms  ${rep.status} (${rep.checks.length} checks)`);
  if (rep.status !== 'PASS') throw new Error(`Assurance failed for ${res.runId}: ${rep.failures.map((f) => f.title).join('; ')}`);
  if (mode === 'brain') submitted = res.runId;
}

db.prepare(`INSERT INTO submitted_run (id, run_id) VALUES (1, ?)
            ON CONFLICT(id) DO UPDATE SET run_id = excluded.run_id`).run(submitted);

// Bind the written findings to the Submitted Run
const fpath = path.join(here, '..', 'findings.json');
const findings = JSON.parse(fs.readFileSync(fpath, 'utf8'));
findings.run_id = submitted;
fs.writeFileSync(fpath, JSON.stringify(findings, null, 2) + '\n');

// Seal: one self-contained file, no -wal / -shm side files
db.pragma('wal_checkpoint(TRUNCATE)');
db.pragma('journal_mode = DELETE');
db.close();
console.log(`\nSubmitted Run: ${submitted}\nDatabase: ${dbPath}`);