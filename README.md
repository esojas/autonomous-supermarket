# Autonomous Supermarket: Simulation, Intelligent Operations & Commercial Assurance

CSE3CWA / CSE5006, Assignment 4. A prototype that simulates a small unattended supermarket near
Swanston Street / Melbourne Town Hall for 60 days, operates it with a rule-based **Store Brain**,
and reports the result with an audit trail. (Fictional scenario; not affiliated with IGA.)

**Stack:** React 19 (Vite, recharts) · Node.js + Express · SQLite (better-sqlite3)

## Run it

Requirements: Node.js 20 or newer (developed on Node 26 / Windows 11), npm 10+. No environment variables.

```bash
npm install        # installs the root, server and client packages
npm run dev        # API on http://localhost:3001, web app on http://localhost:5173
```

Open **http://localhost:5173**. Alternative, one process: `npm start` builds the web app and serves
everything on http://localhost:3001.

## Where the data is

- Database: `server/data/supermarket.db` (SQLite, a single file, shipped in the ZIP).
- It contains three runs, all on seed 1234: `baseline` (simple top-up rule), `lean` (Store Brain with
  no safety margin on short-life lines, a comparison experiment) and `brain` (the final Store Brain).
- The **Submitted Run** is the `brain` run. The `submitted_run` table points to it and the app opens on it
  automatically (API alias `/api/runs/submitted/...`). The run ID is shown in the page header and on the Runs page.
- To rebuild the database from scratch (about 10 s, deterministic for the seed): stop the servers and run
  `npm run db:rebuild`. Run IDs contain a timestamp, so the ID changes but the figures do not.

## Create a new run

- **In the app:** Runs tab → *Start a new run* (choose the Store Brain or the baseline, optional seed).
  New runs are stored separately; the Submitted Run is never changed.
- **Command line:** `cd server && npm run sim -- <seed> brain` (modes: `brain`, `baseline`, `lean`, `stress`).
  `stress` is a test fixture that forces cash-constrained orders to prove the cash cap works.
- A new seed gives different results; the same seed gives the same history.

## Where to find things in the app

| Requirement | Location |
|---|---|
| Model Declaration | **Model** tab (`#/declaration`) |
| Submitted Run and Run ID | header, **Runs** tab |
| 60-Day Commercial Report | **1 · Business**, **2 · Operations**, **3 · Findings** |
| Daily Reports (days 1–60) | **Daily Reports** tab with day selector (`#/day/<n>`) |
| Commercial Assurance | **4 · Assurance** tab |
| Trace a figure to stored data | click a day on a chart → Daily Report → product name → 60-day product record; Daily Report → *Show transactions* |

## Architecture and data flow

```
demand.js  ──▶  engine.js  ──▶  SQLite (append-only history)  ──▶  report.js / assurance.js  ──▶  Express  ──▶  React
(customers)    (daily cycle)         ▲                                (read-only SQL)
                    │                │
              store-brain.js ────────┘  (reads state, requests orders; the engine enforces cash)
```

- **Configuration is frozen per run** in `runs.config_json`: demand model, Store Brain rules, product world and
  assumptions. The Model page is generated from it.
- **History is append-only.** Database triggers reject UPDATE/DELETE on every history table and any insert into a
  completed run. Stock is never stored as a number; it is the sum of ledger movements (opening, receipt, sale, expiry).
- **Reports and Commercial Assurance are SQL over that history.** Nothing is cached or hand-entered. The Findings
  page re-checks every figure it quotes against the stored runs (green ✓ / red ✗).
- Money is stored as integer cents so reconciliations are exact.

## Customer and demand model (summary)

Expected daily customers = base × weekday factor × weather factor × event factor × noise, spread over 24 hours by an
hourly profile with Poisson arrivals. Each customer has a shopping mission (commute breakfast, lunch, snack/drink,
evening meal, top-up, stock-up, late night) that sets basket size and category preference. Items are drawn by
popularity × mission affinity × weather effect. Demand is generated before stock is checked, so unmet demand is recorded.
Full detail on the Model page.

## Store Brain (summary)

Rule-based, run at the close of each day: forecasts from observed sales (7-day average blended with a planning prior and
same-weekday-last-week), detects sold-out, low-stock, expiry and slow-moving conditions, and orders up to a target cover
that differs by product class (short-life perishable, longer-life perishable, shelf-stable). Units that will expire tomorrow
are excluded from usable stock. Orders arrive next morning; the engine trims any order to available cash. No orders after Day 60.

## AI collaboration

**Tool:** Claude (Anthropic), used as a tutor and pair-programmer throughout development.
**Used for:** Assisting with modelling ideas, selected code, debugging and testing. I wrote most of the code myself, made the final decisions and verified the results against the database.

Examples where I changed or rejected AI output:
1. **Catalogue.** The AI-drafted catalogue produced margins of about 50%, too rich for a small supermarket, so I raised
   unit costs (about ×1.3). I kept sushi at A$8.00 to cover its write-off risk, raised opening cover only for fast-moving
   non-perishables, and shifted the range toward office-lunch and convenience products while cutting slow household lines.
2. **Calibration.** Two seeds showed Snacks 19% below expected demand, so I treated it as a model flaw and raised snack
   affinity in five missions. I also cut the umbrella rain boost from ×12 to ×6 because one rainy day would have sold the whole stock.
3. **Store Brain experiment.** The AI predicted that removing the 20% safety margin on short-life lines would reduce losses.
   I tested it: write-offs halved but missed margin tripled, and the combined cost rose 22%. I rejected the change and kept 1.2.
4. **Assurance checks.** The first inventory check compared numbers from the same table, which could never fail. We rewrote
   each check to compare independent sources (orders vs receipts, transaction lines vs sale movements).

## Known limitations

- Technical: starting a run from the UI blocks the API for about 3 seconds (synchronous simulation); no authentication;
  tested on Windows 11 with Node 26.
- Modelling: demand is assumed, not calibrated; no price response, substitution, markdowns or loss of repeat custom;
  overheads are outside the model boundary, so closing cash overstates a real store; supplier cost is constant with no
  minimum order quantities; the Store Brain cannot see lost demand; results use a single seed. See the Model and Findings pages.