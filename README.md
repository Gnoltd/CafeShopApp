<div align="center">
  <img src="public/icon-192.png" alt="PhaDinCafe Logo" width="84" height="84" />
  <h1>PhaDinCafe</h1>
  <p>
    <strong>Bilingual dine-in QR ordering, Kitchen Display System (KDS), and table settlement platform for a single-location café.</strong>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Next.js-16.5.3-000000?logo=nextdotjs&logoColor=white" alt="Next.js 16.5.3" />
    <img src="https://img.shields.io/badge/React-19.2.4-149ECA?logo=react&logoColor=white" alt="React 19.2.4" />
    <img src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5" />
    <img src="https://img.shields.io/badge/Cloudflare_Workers-OpenNext_1.21-F38020?logo=cloudflare&logoColor=white" alt="Cloudflare Workers" />
    <img src="https://img.shields.io/badge/Tests-56_files_%7C_380_passed-3F7D4E" alt="Tests 380 passed" />
  </p>
</div>

---

**PhaDinCafe** lets walk-in guests scan a table QR code to share a live multi-device **Draft Cart**, place **Rounds** without creating an account, and request their bill — while staff manage preparation on a real-time **Kitchen Display System (KDS)** and close consolidated **Table Settlements** via cash or bank-transfer QR.

Built for zero-cost edge hosting on the **Cloudflare Workers** stack (Workers + D1 + R2 + Durable Objects + Turnstile) using `@opennextjs/cloudflare`, with bilingual **Vietnamese (`vi`, default)** and **English (`en`)** support.

> [!NOTE]
> **Live deployments**
> - **Production:** `https://app.phadincafe.workers.dev`
> - **Staging:** `https://staging.phadincafe.workers.dev`

## Key Features

### Walk-in Guests (No Account Required)
- **QR Table Entry & Scanner:** Built-in camera QR scanner (`jsqr`) on `/` or direct scan to `/table/[qrToken]`; remembers the guest's active table locally (`Guest Active Table`).
- **Shared Multi-Device Table Session:** Multiple phones at the same table edit a shared **Draft Cart** with sizes, modifier groups (e.g., sweetness/ice), and per-item notes.
- **Idempotent Round Placement & Bill Request:** Atomic submission prevents duplicate orders under concurrent taps, polls live preparation status every 3s while visible, and triggers a cash/QR **Bill Request**.
- **Vietnamese-First Bilingual UX:** Always starts walk-in guests in Vietnamese (`localeDetection: false`) with instant `VI / EN` and Light / Dark theme switching.

### Staff Operations (`/staff/orders`, `/staff/tables`)
- **Kitchen Display System (KDS):** Real-time WebSocket updates via Cloudflare Durable Objects (`OpsRealtimeHub`) with ticket confirmation, item-by-item progression (`preparing` -> `ready` -> `served`), undo, hand-over, and last-order recall.
- **Table Operations & Settlement:** Binary table occupancy view, table CRUD with printable QR codes (`qrcode`), and consolidated settlement across unpaid rounds in cash or bank-transfer QR.

### Manager & Admin (`/admin/*`)
- **Menu Management (`/admin/menu`):** Manage categories, multi-category items, sizes, modifier groups, availability/best-seller flags, and direct image uploads to Cloudflare R2 (`/api/media/[...key]`).
- **Revenue Reporting (`/admin/revenue`):** Daily revenue summaries grouped by shop-local business day, cash vs. QR payment breakdown, and top-selling items (capped at 93-day ranges).
- **Staff & Settings (`/admin/staff`, `/admin/settings`):** Role-based staff account lifecycle (`staff`, `manager`, `admin`), soft deactivation without breaking history, and shop info / bank QR configuration.

## Architecture

```mermaid
flowchart LR
  Guest["Guest Device\n(/table/[qrToken])"] -->|HTTPS + 3s poll| Worker["Cloudflare Worker\n(worker.ts + OpenNext Next.js 16)"]
  Staff["Staff / Admin Browser\n(/staff/*, /admin/*)"] -->|HTTPS + Turnstile Login| Worker
  Staff <-->|Authenticated WebSocket\n/api/realtime/ops| DO["Durable Object\nOpsRealtimeHub"]

  Worker -->|"withGuestQrRoute / withStaffRoute\n(34 API Routes)"| D1["Cloudflare D1\n(SQLite + Migrations)"]
  Worker -->|"Menu Images & ISR Cache"| R2["Cloudflare R2\n(MENU_MEDIA + CACHE)"]
  Worker -->|"notifyOpsHub()"| DO
  Worker -->|"Fail-closed Siteverify"| TS["Cloudflare Turnstile"]
```

### Core Architectural Seams
Analyzed via **Graphify** across **253 application source files** (`1,577` AST nodes, `4,291` edges, `70` communities — regenerate locally with `/graphify .`):

- **Edge Entrypoint (`worker.ts`):** Intercepts `/api/realtime/ops` for Origin-checked, session-authenticated WebSocket upgrades to `OpsRealtimeHub`, injects API security headers (`HSTS`, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`), and delegates all other traffic to `.open-next/worker.js`.
- **Deep Route Harnesses (`lib/cloudflare/route-handler.ts`):** `withStaffRoute` and `withGuestQrRoute` centralize Role session enforcement, D1 sliding-window rate limiting (`429 Retry-After`), `Cache-Control: no-store`, and unified `D1DomainError` HTTP mapping across API handlers.
- **Ports & Adapters (`lib/api/*` & `lib/supabase/*`):** UI hooks (`useTableSession`, `useKitchenOrders`, `useTableSettlement`) communicate through explicit ports (`TableSessionPort`, `KdsPreparationPort`, `TableSettlementPort`, `MenuPort`), routed by `isCloudflareD1Backend()` (`DATA_BACKEND=cloudflare-d1` primary; legacy `supabase` adapter preserved for compatibility).
- **Pure Domain Models (`lib/kds-ticket-model.ts`, `components/admin/menu-item-form-model.ts`, `lib/revenue-summary.ts`):** Pure, unit-tested business logic separated from React UI and D1 SQL queries.

## Tech Stack

| Layer | Technology | Version |
| --- | --- | --- |
| Framework | Next.js (App Router + Turbopack) | `16.5.3` |
| UI Runtime | React / TypeScript | `19.2.4` / `5` |
| Styling & Primitives | Tailwind CSS v4, `@base-ui/react`, `shadcn`, `lucide-react`, `framer-motion` | `4` / `1.6.0` |
| Internationalization | `next-intl` (`vi` default, `en`) | `4.13.1` |
| Edge Runtime & Compute | Cloudflare Workers + `@opennextjs/cloudflare` + Wrangler | `1.21.2` / `4.177.0` |
| Database & Storage | Cloudflare D1 (SQLite), Cloudflare R2, Durable Objects (`OpsRealtimeHub`) | Native bindings |
| Bot Protection & QR | Cloudflare Turnstile, `jsqr`, `qrcode` | `1.4.0` / `1.5.4` |
| Testing | Vitest, Testing Library, `jsdom`, in-memory SQLite D1 harness | `4.1.11` |

## Routes & Role Access

| Route | Required Role | Description |
| --- | --- | --- |
| `/[locale]` | Public | Walk-in landing page with QR camera scanner and quick menu link |
| `/[locale]/menu`, `/menu/[itemId]` | Public | Read-only catalog and item detail preview (`canOrder={false}`) |
| `/[locale]/table/[qrToken]` | Public (QR token) | Shared multi-device `Table Session` (`Draft Cart`, `Rounds`, `Bill Request`) |
| `/[locale]/login` | Public | Staff/Admin sign-in protected by Cloudflare Turnstile |
| `/[locale]/staff/orders` | `staff \| manager \| admin` | Real-time Kitchen Display System (`KDS Ticket` workflow) |
| `/[locale]/staff/tables` | `staff \| manager \| admin` | Table occupancy, QR management, and consolidated `Table Settlement` |
| `/[locale]/admin/menu` | `manager \| admin` | Categories, menu items, sizes, modifiers, and R2 media upload |
| `/[locale]/admin/revenue` | `manager \| admin` | Daily revenue summary, payment breakdown, and top-selling items |
| `/[locale]/admin/staff` | `admin` | Staff account provisioning, role management, and activation toggle |
| `/[locale]/admin/settings` | `admin` | Shop metadata and bank-transfer QR configuration |

## Security Controls

- **Fail-Closed Bot Verification (`lib/cloudflare/turnstile.ts`):** `POST /api/auth/login` verifies single-use Cloudflare Turnstile tokens server-side with hostname matching before checking passwords.
- **3-Tier Auth & Guest Rate Limiting (`lib/cloudflare/auth.ts`, `lib/cloudflare/rate-limit-d1.ts`):** Sliding-window D1 rate limits on login (IP / account / combined) and guest QR mutations (`cart`, `round`, `checkout`, `abandon`, `scan`) returning `429` with `Retry-After`.
- **Race-Condition & Price-Tampering Prevention (`lib/cloudflare/table-session-d1.ts`):** Unit prices are always computed server-side from catalog/size/modifier tables; round placement uses atomic `DELETE ... RETURNING` + idempotent `clientSubmissionId` to block duplicate concurrent orders.
- **Strict Headers & WebSocket Isolation (`middleware.ts`, `worker.ts`):** Per-request CSP nonces (`frame-ancestors 'none'`, `camera=(self)`), `HSTS`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and strict `Origin` + session cookie enforcement on `/api/realtime/ops` (CSWSH protection).
- **Automated Verification Suite:** Run `scripts/security-verify-staging.mjs` (10 security probes covering Turnstile, CSP, role-header spoofing, auth gates, IDOR, CSWSH, path traversal, SQLi/price tampering, concurrent race conditions, and rate limits) and `scripts/load-test-150.mjs` / `scripts/load-test-150.k6.js` for 100–150 concurrent device load testing.

> [!IMPORTANT]
> Never run write-mutating security probes or load tests against production (`app.phadincafe.workers.dev`). Always target local preview or staging (`staging.phadincafe.workers.dev`).

## Getting Started

### Prerequisites
- **Node.js `22+` / `24`** (CI runs Node `24`; on Node `26+`, see the test note below) and `npm`
- **Cloudflare account + Wrangler** (for remote D1/R2/Workers deploys; local development runs against local D1 via Wrangler)

### 1. Install Dependencies & Configure Local Secrets

```bash
npm install
cp .dev.vars.example .dev.vars
```

Edit `.dev.vars` for local Cloudflare D1 development:

```dotenv
DATA_BACKEND=cloudflare-d1
AUTH_SESSION_PEPPER=<64-char-hex-from-openssl-rand-hex-32>
AUTH_PASSWORD_PEPPER=<64-char-hex-from-openssl-rand-hex-32>

# Cloudflare official dummy Turnstile keys for local testing
NEXT_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA
TURNSTILE_SECRET=1x0000000000000000000000000000000AA
TURNSTILE_HOSTNAMES=localhost,127.0.0.1
```

### 2. Apply Local D1 Migrations & Seed Admin Account

```bash
npm run db:migrate:local
npm run db:seed-admin
```

### 3. Run Locally

```bash
# Next.js dev server (fast UI iteration)
npm run dev

# Full Cloudflare Workers runtime preview (D1 + R2 + Durable Objects + worker.ts)
npm run cf:preview
```

Open `http://localhost:3000/vi` (guests) or `http://localhost:3000/vi/login` (staff/admin).

> [!TIP]
> **Legacy Supabase adapter (optional):** Setting `DATA_BACKEND=supabase` in `.env.local` keeps compatibility with the legacy `lib/supabase/` client adapters. Production and staging run 100% on `cloudflare-d1`.

## Project Structure

```text
.
├── app/
│   ├── [locale]/              # Bilingual App Router pages (customer, auth, staff, admin)
│   └── api/                   # 34 Cloudflare D1/R2 REST route handlers
├── components/
│   ├── admin/                 # Menu, revenue, staff, settings views + form models
│   ├── auth/                  # Turnstile-protected LoginForm
│   ├── customer/              # QR scanner, MenuBrowser, TableOrderingSession, CheckBillSheet
│   ├── shared/                # HeaderActionsStack, RoleBadge, theme & locale switchers
│   ├── staff/                 # KitchenDisplay, KitchenBoard, TablesOperationsView, Settlement
│   └── ui/                    # Base UI + Neubrutalist shared primitives
├── db/d1/migrations/          # Cloudflare D1 SQLite schema & seed migrations (0001–0004)
├── hooks/                     # React state hooks (useTableSession, useKitchenOrders, useTableSettlement, ...)
├── i18n/ & messages/          # next-intl routing + synchronized vi.json / en.json catalogs
├── lib/
│   ├── api/                   # Shared HTTP client & client-side port adapters
│   ├── cloudflare/            # D1 services, auth, Turnstile, Durable Object hub, route harnesses
│   ├── supabase/              # Shared domain types, port contracts, & legacy Supabase adapters
│   └── *.ts                   # Pure domain models (roles, middleware rules, KDS model, revenue)
├── scripts/                   # Admin seeding, 150-device load tests, & staging security verification
├── worker.ts                  # Custom Cloudflare Worker entrypoint (WebSocket DO + API headers)
├── wrangler.jsonc             # Production & staging Workers, D1, R2, and Durable Object bindings
└── .github/workflows/         # CI/CD deploy to Cloudflare & daily D1-to-R2 compressed backups
```

## Available Scripts & Testing

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Next.js development server |
| `npm run build` | Run Next.js production build |
| `npx tsc --noEmit` | Run strict TypeScript typechecking |
| `npm run lint` | Run ESLint (`eslint-config-next`) |
| `npm test` | Run full Vitest suite (`56` test files, `380` tests) |
| `npm run db:migrate:local` | Apply `db/d1/migrations/` to local Wrangler D1 |
| `npm run cf:preview` | Build OpenNext bundle and run locally on `workerd` |
| `npm run cf:deploy:staging` | Build and deploy to `staging.phadincafe.workers.dev` |
| `npm run cf:deploy:prod` | Build and deploy to `app.phadincafe.workers.dev` |
| `npm run cf:typegen` | Regenerate `cloudflare-env.d.ts` from `wrangler.jsonc` |

> [!NOTE]
> On **Node.js 26+**, Node's built-in experimental WebStorage can shadow `jsdom`'s `localStorage` in component tests. Run tests with:
> ```bash
> NODE_OPTIONS="--no-experimental-webstorage" npm test
> ```

## Deployment & Operations

### Manual Cloudflare Deploy

```bash
# 1. Set secrets once per environment (never commit secrets)
npx wrangler secret put AUTH_SESSION_PEPPER --env staging
npx wrangler secret put AUTH_PASSWORD_PEPPER --env staging
npx wrangler secret put TURNSTILE_SECRET --env staging

# 2. Apply remote D1 migrations
npm run db:migrate:staging   # or npm run db:migrate:prod

# 3. Build and deploy Worker
npm run cf:deploy:staging    # or npm run cf:deploy:prod
```

### Automated CI/CD & Backups
- **CI & Deploy (`.github/workflows/ci-deploy-cloudflare.yml`):** Runs `tsc --noEmit`, `eslint`, `vitest`, local D1 migration check, and OpenNext build on every PR; auto-migrates and deploys to `staging` on pushes to `staging` (and supports manual `workflow_dispatch` for `staging` / `production`).
- **Daily D1 Backup (`.github/workflows/d1-backup-to-r2.yml`):** Exports remote D1 SQL snapshots daily at `02:00 Asia/Ho_Chi_Minh` (`19:00 UTC`), compresses with `gzip -9`, and uploads to R2 (`phadincafe-db-backups`).

## Documentation & Knowledge Graph

- **[GLOSSARY.md](GLOSSARY.md):** Canonical domain terminology (`Table Session`, `Draft Cart`, `Round`, `Bill Request`, `KDS Ticket`, `Table Settlement`, `Bot Verification`).
- **[AGENTS.md](AGENTS.md) / [CLAUDE.md](CLAUDE.md):** Architectural notes, conventions, and module-level guides.
- **Knowledge Graph (Local):** Run `/graphify .` to regenerate the AST knowledge graph (`graphify-out/GRAPH_REPORT.md`, git-ignored).
