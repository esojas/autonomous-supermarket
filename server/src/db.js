import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.DB_PATH || path.join(here, '..', 'data', 'supermarket.db');

// Tables that hold run history. After a row is written, it can never change.
export const HISTORY_TABLES = [
  'run_products', 'inventory_lots', 'customers', 'transactions',
  'transaction_items', 'inventory_movements', 'replenishment_orders',
  'cash_ledger', 'brain_events',
];

export function openDb() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');   // safe with WAL, far fewer disk syncs
  db.pragma('cache_size = -65536');   
  db.pragma('foreign_keys = ON');
  db.exec(fs.readFileSync(path.join(here, 'schema.sql'), 'utf8'));

  for (const t of HISTORY_TABLES) {
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS ${t}_no_update BEFORE UPDATE ON ${t}
      BEGIN SELECT RAISE(ABORT, '${t} is append-only'); END;

      CREATE TRIGGER IF NOT EXISTS ${t}_no_delete BEFORE DELETE ON ${t}
      BEGIN SELECT RAISE(ABORT, '${t} is append-only'); END;

      CREATE TRIGGER IF NOT EXISTS ${t}_only_while_running BEFORE INSERT ON ${t}
      WHEN (SELECT status FROM runs WHERE run_id = NEW.run_id) != 'running'
      BEGIN SELECT RAISE(ABORT, 'run is not open for writing'); END;
    `);
  }

  // A run may only move running -> completed/failed. Config never changes.
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS runs_frozen BEFORE UPDATE ON runs
    WHEN OLD.status != 'running'
      OR NEW.run_id != OLD.run_id
      OR NEW.config_json != OLD.config_json
      OR NEW.seed != OLD.seed
      OR NEW.opening_cash_cents != OLD.opening_cash_cents
    BEGIN SELECT RAISE(ABORT, 'run configuration is frozen'); END;

    CREATE TRIGGER IF NOT EXISTS runs_no_delete BEFORE DELETE ON runs
    BEGIN SELECT RAISE(ABORT, 'runs cannot be deleted'); END;
  `);

  return db;
}