import { openDb } from './db.js';
import { assuranceReport } from './assurance.js';

const db = openDb();
const runId = process.argv[2]
  ?? db.prepare(`SELECT run_id FROM submitted_run WHERE id=1`).get()?.run_id
  ?? db.prepare(`SELECT run_id FROM runs WHERE status='completed' ORDER BY created_at DESC LIMIT 1`).get()?.run_id;
if (!runId) { console.log('No completed run found.'); process.exit(1); }

const rep = assuranceReport(db, runId);
console.log(`Commercial Assurance for ${runId}`);
let group = '';
for (const c of rep.checks) {
  if (c.group !== group) { group = c.group; console.log(`\n${group}`); }
  console.log(`  ${c.status}  ${c.title}\n        ${c.detail}`);
}
console.log('\nBusiness outcomes (disclosed, not integrity failures)');
console.table(rep.business_outcomes);
console.log(`OVERALL: ${rep.status}`);
process.exitCode = rep.status === 'PASS' ? 0 : 1;