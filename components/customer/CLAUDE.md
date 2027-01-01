# components/customer/CLAUDE.md

Guest-facing UI. Guests are anonymous and hold no Role; the only identity is the Table QR token in the URL and the Guest Active Table remembered in `localStorage` (`lib/guest-active-table.ts`).

- **`/` landing** (`app/[locale]/(customer)/page.tsx`, server component): shop name and info from D1 settings, `scan-qr-button.tsx` (opens `qr-scanner-overlay.tsx`, which navigates to `/table/[token]` on a successful scan), a "View Menu" link, and `home-best-sellers.tsx`. Staff reach `/login` through the preferences dialog in `components/shared/header-actions-stack.tsx`.
- **`menu-browser.tsx`:** the menu grid shared by `/menu` and the Table Session, fully prop-driven. With `canOrder={false}` (standalone `/menu`, plus `menu-ordering-notice.tsx`) an item opens the size/extras sheet read-only and the CTA goes to the Guest Active Table or the QR scanner. With `canOrder` true it adds directly or opens `quick-add-popup.tsx` first.
- **`product-detail.tsx`** (`/menu/[itemId]`): read-only Menu Item detail. **`item-image.tsx`:** uploaded photo or category-icon fallback.
- **`table-landing.tsx`** (`/table/[qrToken]`): resolves the token with `resolveGuestTable(createApiGuestTableLookupAdapter(), qrToken)` (no `TablesProvider`); shows a skeleton, a retryable error, an invalid-QR screen, or `table-ordering-session.tsx`.
- **`table-ordering-session.tsx`:** menu / order tabs driven by `useTableSession(qrToken)`: Draft Cart edits with per-row pending state, placing a Round, the idle "are you still here?" prompt, and the Bill Request.
- **`table-cart-panel.tsx`:** the Draft Cart and placed Rounds with their status; a guest can cancel a Round or one of its items while the kitchen has not started it (`onCancelRound`, `onCancelRoundItem`). Cancelling keeps the Table Session open while the Draft Cart still holds items.
- **`check-bill-sheet.tsx`:** the Bill Request confirmation: total due and one confirm button (`onConfirm`). Staff then settle on the KDS.
- **`header.tsx`, `bottom-nav.tsx`:** top bar and mobile nav, linking only `/` and `/menu`.
