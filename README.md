# Budgetline

**Offline-first budgeting, rolling forecasts and variance analysis (FP&A)** for organisations
whose budget owners plan from many sites. Owners phase their cost-centre budgets offline,
submit them for review, and explain material variances once monthly actuals are loaded; the CFO
approves and locks each version.

## Features

* **Versions** - original budgets and rolling forecasts per fiscal year. A forecast copies its
  base version and replaces every closed month with actuals, producing the latest estimate (LE).
* **Phasing that always adds up** - even, seasonal profile (largest-remainder allocation, so the
  12 months sum exactly to the annual figure) or custom monthly values.
* **Driver-based lines** - 12 monthly quantities × unit rate (e.g. headcount × monthly cost).
* **Frozen actuals** - in a forecast, closed months hold actuals and cannot be edited on the
  device or the server.
* **Workflow per cost centre** - `DRAFT → SUBMITTED` by the owner; FP&A can return it with a
  note; the CFO approves the whole version only when every cost centre has submitted, which
  locks all lines.
* **Optimistic concurrency** - each line carries a row version; concurrent offline edits surface
  as a conflict on the Sync screen instead of silently overwriting.
* **Variance analysis** - YTD plan vs actual per cost centre and account. Revenue above plan is
  favourable, expense/capex above plan is unfavourable. Unfavourable variances that breach both
  the absolute and the percentage materiality thresholds require commentary.
* **Actuals load** - month-by-month (in order), replacing the month and closing it; server
  report aggregates plan YTD with `JSON_TABLE … FOR ORDINALITY` over the stored months.

## Domain commands

| Command | Rules enforced server-side |
| --- | --- |
| `version.create` | FP&A, forecasts need a same-year base, closed months replaced by actuals |
| `line.upsert` | cost centre in DRAFT in an OPEN version, known account, row version, closed months frozen |
| `costCentre.submit` | only DRAFT, must have lines |
| `costCentre.return` | FP&A or CFO, note required, only SUBMITTED |
| `version.approve` | CFO, every cost centre submitted, locks the version |
| `actuals.load` | FP&A, months load in order (re-loading the latest month is allowed) |
| `variance.comment` | one comment per cost centre / account / month (upsert) |

## Data model (MariaDB)

`companies` (fiscal start month, materiality) → `cost_centres`, `gl_accounts` → `versions` →
`version_cost_centres` (workflow) → `budget_lines` (12 months as JSON + row version);
`actuals` and `closed_months`; `variance_comments`.

## Sync scope

`X-Sync-Scope` = one or more **company codes** (e.g. `CO_001`). Roles: `BUDGET_OWNER`,
`FPA_ANALYST`, `CFO`.

## Tech stack

| Layer | Choice |
| --- | --- |
| Language | TypeScript (strict) end to end |
| Web client | React 18, React Router, Vite, `vite-plugin-pwa` (Workbox) |
| Offline store | IndexedDB via Dexie (`dexie-react-hooks` live queries) |
| API | Node.js 20+, Express, Zod validation |
| Database | MariaDB 10.6+ (InnoDB, utf8mb4) via the official `mariadb` connector |
| Tests | Vitest (pure domain logic in `packages/shared`) |
| Tooling | npm workspaces, `tsx` for dev, `tsup` for server builds. **No Docker required.** |

## Offline-first sync model

```
 ┌──────────── Browser / PWA ─────────────┐          ┌──────────── API (Express) ────────────┐
 │ React UI ──reads──▶ IndexedDB (Dexie)  │          │ POST /api/sync/push                    │
 │    │                     ▲             │  push    │   for each command (in order):         │
 │    └─ command ─▶ outbox ─┼─────────────┼────────▶ │   • idempotency check (mutationId)     │
 │       (+ optimistic row) │             │          │   • Zod validation + domain rules      │
 │                          │  pull       │          │   • write rows in ONE transaction      │
 │       change log ────────┴─────────────┼◀──────── │   • append snapshots to change log     │
 └────────────────────────────────────────┘          │ GET /api/sync/pull?since=<seq>         │
                                                     └──────────────── MariaDB ───────────────┘
```

* **Commands, not row diffs.** The client queues intent (`entity.op` + payload) in an outbox. The
  server is the source of truth and re-validates every command against current state, so
  business invariants hold even when devices were offline for days.
* **Exactly-once.** Every command carries a client-generated UUID `mutationId`; replays return the
  stored result (`sync_mutations` table), so flaky networks never double-post.
* **Optimistic UI.** Screens write a provisional row flagged `_pending` in the same Dexie
  transaction as the outbox entry. The authoritative snapshot from the change log replaces it.
* **Rejections are visible.** A command that breaks a rule is marked `rejected`/`conflict` and shown
  on the **Sync** screen where the operator can retry or discard it (discard removes the
  optimistic row).
* **Partitioned pull.** Change-log rows carry an optional `scope` (see below); a device only
  pulls the partitions listed in its `X-Sync-Scope` header.
* **Resilient loop.** Sync runs on start, on `online`/`visibilitychange`, every 15 s, with
  exponential backoff (max 5 min) on failure. The service worker precaches the app shell and
  never caches `/api` traffic.

## Getting started (no Docker)

Prerequisites: **Node.js ≥ 20.11** and a local or remote **MariaDB ≥ 10.6** server.

```bash
# 1. install all workspaces
npm install

# 2. configure the API (replace every CAPITALISED placeholder)
cp apps/server/.env.example apps/server/.env

# 3. create the database (if needed) and apply migrations
npm run db:migrate

# 4. load demo reference data (placeholders only, no real data)
npm run db:seed

# 5. start API (http://localhost:4000) + web app (http://localhost:5173)
npm run dev
```

The MariaDB user configured in `.env` needs `CREATE`, `ALTER`, `INDEX`, `SELECT`, `INSERT`,
`UPDATE`, `DELETE` on the `budgetline` schema (plus `CREATE` on the server the first time, if the
migrator should create the database for you).

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | API with hot reload (`tsx watch`) + Vite dev server with `/api` proxy |
| `npm run build` | Bundles the API to `apps/server/dist` and the PWA to `apps/web/dist` |
| `npm run typecheck` | `tsc --noEmit` in every workspace |
| `npm test` | Vitest unit tests for the domain rules |
| `npm run db:migrate` | Applies `apps/server/migrations/*.sql` in order (checksummed) |
| `npm run db:seed` | Inserts placeholder reference data and publishes it to the change log |

Production: `npm run build`, then `node apps/server/dist/index.js` behind your reverse proxy,
and serve `apps/web/dist` as static files (with `/api` proxied to the Node process).

## Identity & security

This repository intentionally contains **no passwords, API keys, tokens or personal data**.

* The API expects to run **behind an identity-aware gateway** (OIDC proxy, mTLS, etc.) that
  verifies the user and injects `X-Actor-Id`, `X-Actor-Roles` and `X-Sync-Scope` from trusted
  claims. The web app's *Settings* screen lets you set these values for local development only.
* Records reference people and places by opaque codes (e.g. `OPERATOR_001`, `CUSTOMER_REF`).
  Any field that could hold personal data in a real deployment is represented by a
  CAPITALISED placeholder such as `ORG_NAME`, `CONTACT_PHONE` or `SITE_ADDRESS`.
* All configuration lives in `apps/server/.env` (git-ignored); `.env.example` only holds
  placeholders.
* Helmet security headers, strict CORS allow-list, 1 MB JSON body limit, parameterised SQL
  everywhere, and an append-only command log (`sync_mutations`) that doubles as an audit trail.

## Repository layout

```
.
├── apps/
│   ├── server/                 # Express API
│   │   ├── migrations/         # Versioned MariaDB DDL (001_sync_core.sql, 002_*.sql…)
│   │   └── src/
│   │       ├── db/             # pool, migrator, seed
│   │       ├── domain/         # command handlers (business rules, transactions)
│   │       ├── http/           # request context, error mapping
│   │       ├── routes/         # read-only/report endpoints
│   │       └── sync/           # push/pull engine + command registry
│   └── web/                    # React PWA
│       └── src/
│           ├── db/             # Dexie schema (local mirror + outbox)
│           ├── sync/           # sync manager, session headers
│           ├── pages/          # screens
│           └── components/
├── packages/
│   └── shared/                 # Zod schemas + pure domain logic used by both sides (unit-tested)
├── .github/workflows/ci.yml    # typecheck, test, build
└── LICENSE                     # MIT
```

## License

[MIT](./LICENSE) © 2026 benikalonga. Free to use, copy, modify, merge, publish, distribute, sublicense and sell, for any purpose, provided the copyright and licence notice are kept.

