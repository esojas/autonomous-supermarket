import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const testDb = path.join(here, '..', 'data', 'test.db');
for (const f of [testDb, testDb + '-wal', testDb + '-shm']) fs.rmSync(f, { force: true });
process.env.DB_PATH = testDb;

const { openDb } = await import('./db.js');
const db = openDb();

const attempt = (label, fn) => {
  try { fn(); console.log('FAIL (should have been blocked):', label); }
  catch (e) { console.log('OK blocked  :', label, '->', e.message); }
};

db.prepare(`INSERT INTO runs VALUES ('TEST1', datetime('now'), 'running', 42, 1500000, 4000000, '{}')`).run();
db.prepare(`INSERT INTO run_products VALUES ('TEST1','P001','Milk 2L','Dairy',300,450,20,1,7)`).run();
console.log('OK inserted : product while run is running');

attempt('update a product',   () => db.prepare(`UPDATE run_products SET unit_price_cents=999`).run());
attempt('delete a product',   () => db.prepare(`DELETE FROM run_products`).run());
attempt('change run config',  () => db.prepare(`UPDATE runs SET config_json='{"x":1}'`).run());

db.prepare(`UPDATE runs SET status='completed' WHERE run_id='TEST1'`).run();
console.log('OK completed: run marked completed');

attempt('insert into completed run', () =>
  db.prepare(`INSERT INTO run_products VALUES ('TEST1','P002','Bread','Bakery',200,400,10,1,3)`).run());
attempt('reopen completed run', () => db.prepare(`UPDATE runs SET status='running'`).run());