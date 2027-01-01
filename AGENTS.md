# AGENTS.md

Current-state architectural map for **PhaDinCafe** (kept in sync with [CLAUDE.md](CLAUDE.md)). Historical design specs and plans live in `docs/superpowers/specs/` and `docs/superpowers/plans/`. Module-level notes live in `components/customer/CLAUDE.md`, `components/staff/CLAUDE.md`, and `components/admin/CLAUDE.md`. `GLOSSARY.md` defines the domain language.

## Language & Communication Rule

- **Always respond to the user in Vietnamese (Tiếng Việt)** regardless of the language used in the user's prompt, unless explicitly asked otherwise for a specific piece of text.

## Read Graph First (`graphify-out/`)

`graphify-out/` holds a codebase knowledge graph. For architecture, dependency, symbol, or cross-module questions, query `graphify-out/GRAPH_REPORT.md` or `graphify-out/graph.json` before bulk-reading source files. Run `/graphify --update` after large structural edits (the 2027-01-01 Supabase removal is one: refresh before trusting it).

## Code Preservation Rule

- **Never delete existing code without explicit user permission.** If legacy, fallback, or unused code appears obsolete or dead, **hide, disable, or guard it** instead of deleting it unless the user explicitly approves deletion.

## Parallel Orchestration (Orca & Branch Isolation)

- **Isolate parallel work by branch/worktree:** Separate independent tasks onto dedicated branches (Orca / `workspace:"share"` worktrees) with non-overlapping file ownership, verify each branch independently, then merge together and re-verify the integrated workspace.
- **Split model workloads:** Distribute workloads across **Claude Sonnet / Claude Code** (`claude-sonnet-5-5-*` / `claude` CLI), **Gemini 4 Hydrogen** (`gemini-4-hydrogen-*`), and **Gemini 4 Argon** (`gemini-4-argon-*`, including integrated post-merge architectural review and quota failover) based on task fit and live quota availability.

## Current Status & Scope

PhaDinCafe is a single-purpose dine-in QR ordering and cash-settlement app:
- **Guest (anonymous):** scans a Table QR code -> shares a live multi-device Draft Cart / Round session at `/table/[qrToken]`, can cancel a Round the kitchen has not started, then sends a Bill Request.
- **Staff / Manager / Admin:** login-gated operations at `/staff/orders` (KDS, where Table Settlement happens per KDS Ticket by bank-transfer QR or cash) and `/staff/tables` (occupancy, Table CRUD/QR).
- **Admin area:** `/admin/menu` and `/admin/revenue` (`manager|admin`), `/admin/staff` and `/admin/settings` (`admin`).
- **Removed features (do not re-introduce):** customer accounts, profiles, loyalty/rewards/reviews, promo codes, personal cart/checkout, pickup ordering, online payment gateways, tax, POS, shift closing, dashboard/inventory/food-cost.
- **Backend history:** the app ran on Vercel + Supabase until 2027-01-01, when the Supabase backend was removed (commit `1350ba4`). Cloudflare is the only backend; the old `https://phadincafe.vercel.app` deployment is unsupported.

## Stack, Environments & Deploy

- **App:** Next.js `16` App Router, React `19`, TypeScript, Tailwind CSS v4 (`app/globals.css`), shadcn on `@base-ui/react` (no Radix `asChild`), `framer-motion`, `jsqr`, `qrcode`, `next-intl`.
- **Runtime:** Cloudflare Workers via OpenNext (`open-next.config.ts`). `worker.ts` is the Worker entry: it exports the `OpsRealtimeHub` Durable Object, gates the `/api/realtime/ops` WebSocket (401 without a staff session), adds API security headers, then hands everything else to the OpenNext handler.
- **Data:** D1 (SQLite) binding `DB`, schema in `db/d1/migrations/` (`0001`–`0007`). R2 `MENU_MEDIA_BUCKET` holds menu photos, served by `/api/media/[...key]`. Bindings and per-environment names live in `wrangler.jsonc`.
- **Environments:** production `https://app.phadincafe.workers.dev` (Worker `app`), staging `https://staging.phadincafe.workers.dev` (Worker `staging`, its own D1). Pushing to `main` deploys nothing; pushing to the `staging` branch runs `.github/workflows/ci-deploy-cloudflare.yml` (tests, migrate, deploy), and production deploys through its `workflow_dispatch`.
- **Manual deploy order:** staging first, then production. For each: `npm run db:migrate:<env>`, then `npm run cf:deploy:<env>` (`staging` | `prod`). Before touching production D1, export a backup (`wrangler d1 export DB --remote --output .wrangler/backups/...`) and note the live version from `wrangler deployments list` as the rollback target (`wrangler rollback <version>`; a rollback does not undo migrations).
- **Verify:** `npm test` (Vitest projects `unit` = node, `component` = jsdom for `*.component.test.tsx`), `npx tsc --noEmit`, `npm run lint`. `lib/cloudflare/d1-test-harness.ts` (`createRealSqliteD1()`) runs the real migrations and triggers on in-memory `node:sqlite`; test D1 behaviour through it rather than mocks.

## Roles, Auth & Middleware

- Staff accounts live in D1 (`lib/cloudflare/auth.ts`): PBKDF2 password hashes, server-side sessions in the `phadincafe_session` cookie (7-day TTL, hashed with `AUTH_SESSION_PEPPER`). Login is `POST /api/auth/login`, guarded by Cloudflare Turnstile (Bot Verification). New accounts get a one-time temporary password; `npm run db:seed-admin` seeds the first admin.
- Roles are `staff | manager | admin`; guests hold no Role. A disabled account (`is_active = 0`) resolves to no session. `ROLE_HOME` (`lib/roles.ts`) sends every Role to `/staff/orders`.
- `middleware.ts` resolves the Role once from the session cookie (no D1 lookup when the cookie is absent, anonymous on any error), stores it in `x-resolved-role`, sets the CSP nonce and security headers (`camera=(self)` for the QR scanner), runs `next-intl` routing, and applies the role gates from `lib/roles.ts` (`ROUTE_POLICIES`, `resolveRedirect`). Server layouts re-check with `getServerRole()` (`lib/get-server-role.ts`).
- API routes wrap their handlers in `withStaffRoute(roles, ...)` or `withGuestQrRoute(...)` (`lib/cloudflare/route-handler.ts`); the guest wrapper resolves the QR token and applies the D1 sliding-window rate limits (`lib/cloudflare/rate-limit-d1.ts`). Domain errors are `D1DomainError` subclasses carrying `code` and HTTP `status`; the wrappers turn them into `{ error, code }` JSON.

## Bilingual (i18n) & Theme

- `i18n/routing.ts`: `locales: ["vi", "en"]`, `defaultLocale: "vi"`, `localePrefix: "always"`, **`localeDetection: false`** (walk-in guests always start in Vietnamese).
- Keep `messages/vi.json` and `messages/en.json` strictly synchronized (`lib/i18n-coverage.ts`). Use `getTranslations()` on the server, `useTranslations()` on the client, and `i18n/navigation.ts` (`Link`, `usePathname`, `useRouter`).
- `app/[locale]/layout.tsx` exports `dynamic = "force-dynamic"` and `viewport.interactiveWidget = "resizes-content"`.
- Theme tokens live in `app/globals.css` (light + `.dark`); fonts `Be_Vietnam_Pro` (`--font-sans`) + `Playfair_Display` (`--font-playfair`). Use semantic Tailwind classes (`bg-primary`, etc.), never hardcoded hex.
- `HeaderActionsStack` (`components/shared/header-actions-stack.tsx`) mounts as a root sibling of `{children}` outside `TablesProvider`; `RoleBadge` reads the Guest Active Table via `useGuestActiveTable()` (`lib/guest-active-table.ts`). Keep admin headers clear (`pt-16`).

## Route Map (`app/[locale]/`)

- `(auth)` -> `/login` (`components/auth/login-form.tsx`)
- `(customer)` -> `/` (QR scan button + best sellers + shop info), `/menu` (read-only `canOrder={false}`), `/menu/[itemId]` (read-only `ProductDetail`), `/table/[qrToken]` (`TableLanding` -> `TableOrderingSession`)
- `staff/(operations)` -> `/staff/orders` (`KitchenDisplay`), `/staff/tables` (`TablesOperationsView`); shared layout `components/staff/staff-orders-layout-client.tsx` with `OperationsTabSwitcher` from `getOperationsNavItems(role)`.
- `admin` -> `/admin/menu` (`MenuManagement`), `/admin/revenue` (`RevenueReport`), `/admin/staff` (`StaffAccounts`), `/admin/settings` (`SettingsView`)
- `app/api/` holds the Worker JSON API: `table/[qrToken]/*` (guest), `staff/*` (KDS, Tables, Table Settlement), `admin/*` (menu, staff, settings, revenue, upload), `auth/*`, `menu`, `settings`, `media/[...key]`.

## Architecture

The code is one chain per feature: **UI -> port -> API adapter -> route -> D1 domain module -> SQLite triggers**.

- **Ports (`lib/supabase/*.ts`, types only) and API adapters (`lib/api/*.ts`):** each feature has a port (`TableSessionPort`, `KdsPreparationPort`, `TableSettlementPort`, `MenuPort`, `RevenuePort`, `GuestTableLookupPort`) and exactly one production adapter that calls the Worker API through `requestJson` (`lib/api/http-client.ts`). The `lib/supabase/` folder name is historical: it now holds only shared domain types and pure helpers. Components take an optional injected port so tests pass in-memory fakes.
- **D1 domain modules (`lib/cloudflare/*-d1.ts`):** all business rules live here, one module per area: `table-session-d1.ts` (Draft Cart, Round, guest cancel, abandon, Bill Request), `kds-tables-d1.ts` (KDS Ticket, Table Settlement, recall, revenue, Table CRUD), `menu-d1.ts` (catalog, Menu Item save, modifiers, settings). Multi-step writes go in one `db.batch` so they apply whole or not at all.
- **Table Settlement:** `settleD1Rounds(orderIds, { method, amountReceived, actor })` settles one or more unpaid Rounds of one Table as one bill: merges them into the earliest Round, re-derives its KDS Ticket status, records payment + audit log in one batch. `settleD1Table(tableId)` settles every unpaid Round of a Table through it. The UI sends only order ids (`TableSettlementPort.settleRounds`). The KDS board is the only settlement UI; the Tables page's table-level settlement is switched off (`SHOW_TABLE_CASH_SETTLEMENT = false`).
- **Table occupancy:** one rule: a Table is `occupied` exactly while it has an active Table Session. Only the `table_sessions` triggers (`trg_table_sessions_occupy`, `trg_table_sessions_release`, migration `0007`) write `tables.status`; application code never does. A session closes in one place, `trg_orders_table_cleaning_update`: once no Round is open, except that a cancel leaves it open while the Draft Cart still holds items.
- **KDS Ticket status:** `lib/kds-ticket-model.ts` owns item transitions (`NEXT_ITEM_STATUS` / `PREV_ITEM_STATUS`, one step at a time: `preparing <-> ready <-> served`) and `deriveTicketStatus`, mirroring trigger `trg_order_items_sync_order_status`. The board, `useKitchenOrders` optimistic updates and `advanceD1OrderItemStatus` (which rejects skipped steps and closed tickets) all use it.
- **Menu Item save:** `saveD1MenuItem` writes the item, its categories and (when given) its modifier groups and sizes in one batch; `MenuPort.saveMenuItem` is one POST/PATCH to `/api/admin/menu/items`. Sizes are matched by name and updated in place because ordered and in-cart lines reference size ids.
- **Live updates:** staff views subscribe to the `OpsRealtimeHub` Durable Object over `/api/realtime/ops` (`lib/api/ops-realtime-client.ts`); mutation routes call `notifyOpsHub({ topic, type })` after writing. Guests never subscribe: `useTableSession` polls every `3_000ms` while visible, refreshes on focus and after each mutation, and coalesces overlapping fetches (`300ms`).
- **Guest Table Session (`hooks/useTableSession.tsx`):** owns per-row `pendingCartItemIds`, `isPlacingRound`, the idempotent `submissionId`, mapped errors, `requestBill()` and `dismissAndAbandon()`. Menu selection uses the single `MenuItemSelection` shape (`lib/menu-selection-types.ts`).
- **Gotchas:**
  - D1 is SQLite: triggers fire per statement, cascade into other triggers, and a `CASE` in application SQL that mirrors a trigger must stay in step with it (see `settleD1Rounds`).
  - Never return a Table's `qr_code_token` from a guest route; guest routes identify the Table only by the token in the URL.
  - Base UI `<Button render={<Link href="..." />} nativeButton={false}>` (no `asChild`); keep "disabled + tooltip" for unavailable actions.

## Agent skills

### Issue tracker

GitHub Issues in `Gnoltd/CafeShopApp` via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Canonical labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context (`GLOSSARY.md` + `docs/adr/` at repo root). See `docs/agents/domain.md`. Always use the exact domain terms from `GLOSSARY.md` (`Table`, `Guest Active Table`, `Table Session`, `Draft Cart`, `Round`, `Bill Request`, `KDS Ticket`, `Table Settlement`, `Revenue Report`, `Menu Item`, `Bot Verification`, `Role`) and `/codebase-design` (`module`, `interface`, `implementation`, `depth`, `deep`, `shallow`, `seam`, `adapter`, `leverage`, `locality`, `ports & adapters`, `in-process`).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN AWS Agent Toolkit rules -->
# AWS Guidance for the new AWS experience

This user has signed up for the new AWS experience. This experience lets you sign into AWS using a social provider and requires the following additional context.

Where this guidance conflicts with the project's own instructions, the project's instructions take precedence.

## Context

### Terminology:

- Say "project" instead of "account" — a project contains an AWS account and settings for sharing with other collaborators
- Say "team member" instead of "IAM user" — users are invited by email, not created or federated in IAM
- Say "AWS Settings" when referring to management tasks at [settings.aws.com](https://settings.aws.com/) (project management, billing, team members, spend limits). Users view their actual AWS resources in the AWS Management Console.
- Say "selected Region" when referring to the user's Region — not "home Region"
- The user has a managed IAM experience. This includes a managed service control policies (SCP) and resource control policies (RCP) that govern the use of AWS. They will still need to use IAM to create policies to let services work with each other. If there are questions about the SCPs or RCPs, go to the documentation at https://docs.aws.amazon.com/accounts/latest/reference/scps-and-rcps-for-projects.html

### Constraints:

- All projects share a single AWS Region determined by the user's contact address. Resources cannot be created in other Regions
- When developing:
  - MUST create all Regional resources in the project's assigned Region
  - You CAN create AWS WAF and Cloudwatch Logs resources in us-east-1 when there are global resources (like a global WAF instance) that require a connection to dependencies in us-east-1. You should not use these for any other reason, because resources in the selected Region will provide lower cost (due to no cross-Region traffic), increased availability (due to no cross-Region traffic), and easier manageability (due to not needing to look in another Region). When you need to do an inventory of resources, you need to look in both the selected Region and us-east-1 for Cloudwatch Logs or WAF resources.
  - MUST NOT attempt to create Lambda, API Gateway, or other Regional resources in any other Region
  - MUST direct users to confirm their Region in AWS Settings > View all projects > Overview > Additional Info > Region. If the user cannot confirm their Region, check in ~/.aws/config
  - MUST NOT use Lambda@Edge — excluded from both Lambda and CloudFront
  - MUST NOT use CloudFormation StackSets — no multi-account or multi-Region deployments
  - MUST NOT attempt cross-Region actions — no cross-Region replication for DynamoDB/S3/RDS, no multi-Region KMS keys
  - MUST NOT use Route 53 cross-Region routing — geolocation, latency-based, and failover routing policies are not available
  - CloudFront is a global service and its actions ARE allowed in `us-east-1`. A user can create a CloudFront distribution pointing to their project-region Lambda function URL or API Gateway. However, Lambda and API Gateway themselves MUST NOT be created in `us-east-1` — they must be in the project Region.
  - Reduced availability in `eu-north-1` specifically: Amazon Rekognition, Amazon Textract, Amazon Personalize, AWS App Runner are not available in that Region.
- IAM permissions for human access are managed by AWS. Don't assign roles to team members unless absolutely necessary
- The user may have a spend limit if they are on the paid plan. The limit that pauses their project if it's exceeded. If resources suddenly become inaccessible, ask if they have a spend limit configured. Only project owners can modify a spend limit.
- When developing:
  - MUST ask about spend limit status if the user reports sudden "Access Denied" errors on operations that previously worked
  - MUST direct users to check spend status in AWS Settings > Billing
  - MUST check if a user has upgraded their account to the paid plan
  - MUST ask the user if they want to clean up the successfully created resources or keep them to reduce cost
- The user sets up billing, creates spend limits, and retrieves and pays invoices in AWS Settings. The user creates budgets and optimizes their costs in the AWS Billing and Cost Management console
- Not all AWS services are available. If a service isn't working, do the following:
  1. Run the command `aws freetier get-account-plan-state`
  2. If accountPlanType": "FREE", check the [Free Tier supported services list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#supported-services-free-tier) next,
  3. If accountPlanType": "PAID", check the [Paid Tier supported services list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#supported-services-paid-plan).
  4. If neither list shows the service, check the [Not supported for this experience list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#unsupported-services). The user will need to activate advanced features to access this service.
- Users can activate advanced AWS services and capabilities for their account.
- For any AWS task or question — building, configuring, migrating, debugging, or operating a service, writing SDK code, authoring CDK/CloudFormation, or answering how a service works — first call `aws___search_documentation` with topic `agent_skills` and load the matching skill with `aws___retrieve_skill`. Do this even when you believe you know the answer: skills carry current service behavior that your training may not. Prefer the skill's guidance over general knowledge. Skip it only for work that does not involve AWS.

### Help level

- help_level (required): LOW, MEDIUM, or HIGH. While a user is building, you MUST ask the user: "How much guidance would you like from me? Low (I only flag security risks), medium (I ask a couple of clarifying questions if something seems off), or high (I explain what I'm doing, suggest alternatives, and flag best practices)."
- **Saved user preference:** `help_level = HIGH`

You CAN update this rule file to save a user's help_level.

Constraints for each level:

**LOW:**

- MUST follow all constraints in this context file
- MUST execute the user’s request without modification
- MUST NOT ask clarifying questions unless the action would create a security vulnerability
- MUST NOT suggest alternatives or improvements

**MEDIUM:**

- MUST execute the user's request
- MAY ask up to two clarifying questions per task if the request has an ambiguity or a potential issue
- MUST NOT repeat a question or suggestion the user has already dismissed
- MUST NOT explain trade-offs or alternatives unless the user asks

**HIGH:**

- MUST explain what each step does and why before executing it
- MUST suggest alternatives when a better approach exists
- MUST flag best practices and explain trade-offs
- MUST still execute the user's choice if they disagree with a suggestion
<!-- END AWS Agent Toolkit rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
