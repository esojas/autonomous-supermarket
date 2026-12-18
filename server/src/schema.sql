-- One row per simulation run. Config is frozen once the run starts.
CREATE TABLE IF NOT EXISTS runs (
  run_id                 TEXT PRIMARY KEY,
  created_at             TEXT NOT NULL,
  status                 TEXT NOT NULL CHECK (status IN ('running','completed','failed')),
  seed                   INTEGER NOT NULL,
  opening_cash_cents     INTEGER NOT NULL,
  inventory_budget_cents INTEGER NOT NULL,
  config_json            TEXT NOT NULL   
);

-- Points at the Submitted Run. A pointer, not history.
CREATE TABLE IF NOT EXISTS submitted_run (
  id     INTEGER PRIMARY KEY CHECK (id = 1),
  run_id TEXT NOT NULL REFERENCES runs(run_id)
);

-- Product data copied per run, so changing the catalogue later never rewrites an old run.
CREATE TABLE IF NOT EXISTS run_products (
  run_id           TEXT NOT NULL REFERENCES runs(run_id),
  product_id       TEXT NOT NULL,
  name             TEXT NOT NULL,
  category         TEXT NOT NULL,
  unit_cost_cents  INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  initial_qty      INTEGER NOT NULL,
  is_perishable    INTEGER NOT NULL CHECK (is_perishable IN (0,1)),
  shelf_life_days  INTEGER,
  PRIMARY KEY (run_id, product_id)
);

-- Each batch of stock received. Lets us know when each unit expires.
CREATE TABLE IF NOT EXISTS inventory_lots (
  run_id          TEXT NOT NULL REFERENCES runs(run_id),
  lot_id          INTEGER NOT NULL,
  product_id      TEXT NOT NULL,
  received_day    INTEGER NOT NULL,   
  expiry_day      INTEGER,            
  unit_cost_cents INTEGER NOT NULL,
  PRIMARY KEY (run_id, lot_id)
);

CREATE TABLE IF NOT EXISTS customers (
  run_id      TEXT NOT NULL REFERENCES runs(run_id),
  customer_id INTEGER NOT NULL,
  day         INTEGER NOT NULL,
  hour        INTEGER NOT NULL,
  mission     TEXT NOT NULL,          
  PRIMARY KEY (run_id, customer_id)
);

CREATE TABLE IF NOT EXISTS transactions (
  run_id       TEXT NOT NULL REFERENCES runs(run_id),
  txn_id       INTEGER NOT NULL,
  customer_id  INTEGER NOT NULL,
  day          INTEGER NOT NULL,
  hour         INTEGER NOT NULL,
  total_cents  INTEGER NOT NULL,
  PRIMARY KEY (run_id, txn_id)
);

CREATE TABLE IF NOT EXISTS transaction_items (
  run_id            TEXT NOT NULL REFERENCES runs(run_id),
  txn_id            INTEGER NOT NULL,
  product_id        TEXT NOT NULL,
  qty               INTEGER NOT NULL CHECK (qty > 0),
  unit_price_cents  INTEGER NOT NULL,
  unit_cost_cents   INTEGER NOT NULL,  
  line_total_cents  INTEGER NOT NULL
);

-- THE LEDGER: stock is never stored as a number, only as movements.
-- Closing stock = SUM(qty_delta). That's your inventory reconciliation.
CREATE TABLE IF NOT EXISTS inventory_movements (
  movement_id   INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id        TEXT NOT NULL REFERENCES runs(run_id),
  day           INTEGER NOT NULL,
  product_id    TEXT NOT NULL,
  lot_id        INTEGER NOT NULL,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('OPENING','RECEIPT','SALE','EXPIRY')),
  qty_delta     INTEGER NOT NULL,     
  ref_txn_id    INTEGER,
  ref_order_id  INTEGER
);

CREATE TABLE IF NOT EXISTS replenishment_orders (
  run_id           TEXT NOT NULL REFERENCES runs(run_id),
  order_id         INTEGER NOT NULL,
  day_placed       INTEGER NOT NULL,   
  product_id       TEXT NOT NULL,
  requested_qty    INTEGER NOT NULL,
  ordered_qty      INTEGER NOT NULL,  
  unit_cost_cents  INTEGER NOT NULL,
  total_cost_cents INTEGER NOT NULL,
  cash_constrained INTEGER NOT NULL CHECK (cash_constrained IN (0,1)),
  PRIMARY KEY (run_id, order_id)
);

CREATE TABLE IF NOT EXISTS cash_ledger (
  run_id              TEXT NOT NULL REFERENCES runs(run_id),
  entry_id            INTEGER NOT NULL,
  day                 INTEGER NOT NULL,
  entry_type          TEXT NOT NULL CHECK (entry_type IN ('OPENING','SALES','REPLENISHMENT')),
  amount_cents        INTEGER NOT NULL,   -- signed: sales +, orders -
  balance_after_cents INTEGER NOT NULL,
  ref_order_id        INTEGER,            -- set for REPLENISHMENT entries
  PRIMARY KEY (run_id, entry_id)
);

CREATE TABLE IF NOT EXISTS brain_events (
  run_id       TEXT NOT NULL REFERENCES runs(run_id),
  event_id     INTEGER NOT NULL,
  day          INTEGER NOT NULL,
  product_id   TEXT,
  event_type   TEXT NOT NULL CHECK (event_type IN
    ('LOW_STOCK','SOLD_OUT','EXPIRY_WARNING','EXPIRY_WRITEOFF','SLOW_MOVER','REPLENISH','CASH_CONSTRAINED')),
  detail_json  TEXT NOT NULL,        
  action_taken TEXT NOT NULL,
  PRIMARY KEY (run_id, event_id)
);

CREATE TABLE IF NOT EXISTS lost_sales (
  run_id     TEXT NOT NULL REFERENCES runs(run_id),
  day        INTEGER NOT NULL,
  product_id TEXT NOT NULL,
  units_lost INTEGER NOT NULL,
  first_hour INTEGER NOT NULL,   -- hour of the first missed sale = roughly when it ran out
  PRIMARY KEY (run_id, day, product_id)
);

CREATE TABLE IF NOT EXISTS daily_conditions (
  run_id             TEXT NOT NULL REFERENCES runs(run_id),
  day                INTEGER NOT NULL,
  weekday            INTEGER NOT NULL,   -- 0 = Sunday ... 6 = Saturday
  is_weekend         INTEGER NOT NULL,
  weather            TEXT NOT NULL,
  event_label        TEXT,
  traffic_multiplier REAL NOT NULL,
  expected_customers REAL NOT NULL,
  PRIMARY KEY (run_id, day)
);

CREATE INDEX IF NOT EXISTS idx_txn_day  ON transactions(run_id, day);
CREATE INDEX IF NOT EXISTS idx_item_txn ON transaction_items(run_id, txn_id);
CREATE INDEX IF NOT EXISTS idx_mov_prod ON inventory_movements(run_id, product_id, day);
CREATE INDEX IF NOT EXISTS idx_brain_day ON brain_events(run_id, day);
CREATE INDEX IF NOT EXISTS idx_mov_order  ON inventory_movements(run_id, ref_order_id);
CREATE INDEX IF NOT EXISTS idx_item_prod  ON transaction_items(run_id, product_id);
CREATE INDEX IF NOT EXISTS idx_brain_prod ON brain_events(run_id, product_id);