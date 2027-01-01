# components/admin/CLAUDE.md

The manager/admin area under `app/[locale]/admin/`. Every view here talks to the Worker API through an injected port or `lib/api/*` adapter; see the root `CLAUDE.md` Architecture section for the chain behind it. Role gates come from `lib/roles.ts`.

- **Shell:** `admin-layout-client.tsx` (desktop `admin-sidebar.tsx`, mobile `admin-mobile-header.tsx` + drawer). `admin-nav-items.ts` binds icons to the route list in `lib/roles.ts` (`ADMIN_NAV_ITEMS`, `ADMIN_EXTERNAL_NAV_ITEMS` for the links back to `/staff/orders` and `/staff/tables`), so sidebar, drawer and mobile title stay in sync.
- **`menu-management.tsx`** (`/admin/menu`, `manager|admin`): Menu Item list with availability toggle, search and category filter; `menu-categories-card.tsx` handles category create/rename/delete. Takes an optional `MenuPort`.
- **`menu-item-form.tsx`:** create/edit a Menu Item: bilingual name/description, price, categories, image upload (`validateMenuItemImageFile`, then R2 via `/api/admin/menu/upload`), Sizes and Modifier Groups. Pure form logic (option rows, modifier partitioning, reordering) lives in `menu-item-form-model.ts`. The whole item, with its links, is saved by one `MenuPort.saveMenuItem` call (one request, one D1 batch).
- **`revenue-report.tsx`** (`/admin/revenue`, `manager|admin`): Revenue Report by shop-local business day, payment method and top Menu Items, through `RevenuePort`; the summary math is `lib/revenue-summary.ts`.
- **`staff-accounts.tsx`** + **`staff-member-form.tsx`** (`/admin/staff`, `admin`): list, create, edit Role, enable/disable staff accounts via `lib/api/staff-adapter.ts`. Creating an account returns a one-time `temporaryPassword` to hand over out of band. A disabled account loses its session on the next request.
- **`settings-view.tsx`** (`/admin/settings`, `admin`): shop info only (name, address, phone, opening hours) via `lib/api/settings-adapter.ts`.
