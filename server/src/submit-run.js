import { openDb } from './db.js';
import { assuranceReport } from './assurance.js';

const runId = process.argv[2];
if (!runId) { console.log('Usage: npm run submit -- <RUN_ID>'); process.exit(1); }
const db = openDb();
const rep = assuranceReport(db, runId);
if (rep.status !== 'PASS') { console.log('Refusing: this run has FAIL results. Run `npm run check` to see them.'); process.exit(1); }
db.prepare(`INSERT INTO submitted_run (id, run_id) VALUES (1, ?)
            ON CONFLICT(id) DO UPDATE SET run_id = excluded.run_id`).run(runId);
console.log(`Submitted Run is now ${runId}`);