# Handoff: KDS confirm-order, QR/cash payment, revenue report — backend

Date: 2026-12-30 · Branch: `redesign/stitch-ui` · UI is done; the backend pieces below are not.
Stitch designs: project 14743997603714523394, screens "KDS Quy trình Mới (Tablet/Mobile)" and "Doanh thu (Admin Desktop/Mobile)".

## New KDS workflow (UI already ships this)

| Column | Order status | Staff action | Backend call |
|---|---|---|---|
| Mới | `paid` (or legacy `pending_payment`) | Items read-only. One button **Xác nhận đơn**. | `KdsPreparationPort.confirmOrder(orderId)` → order `paid` → `preparing` |
| Đang pha | `preparing` | Tap item = tick (`preparing`→`ready`) or untick (`ready`→`preparing`). **Hoàn tác** undoes the last tick. | `updateItemStatus` (exists). The order must become `ready` automatically once no item is `preparing` (Supabase already does this via `sync_order_status_from_items`, migration 0082). |
| Sẵn sàng | `ready` | **Xác nhận hoàn thành**. Already paid → hand over. Unpaid → choose **QR** or **Tiền mặt** (or Huỷ, client-only). | Unpaid: `markOrdersServed([id])` then `TableSettlementPort.settleOrder({ ...order, status: "served" }, method)` with `method` `"qr"` or `"cash"`. |
| (stays in Sẵn sàng) | `served` and `payment_status = pending` | Same QR / Tiền mặt choice, no Huỷ. | `settleOrder(order, method)` |

Table-level cash settlement on `/staff/tables` is hidden (`SHOW_TABLE_CASH_SETTLEMENT = false`); payment happens only on the KDS. The guest "Yêu cầu tính tiền" button stays.

## What the backend must do

1. **`confirmOrder(orderId)`** on `KdsPreparationPort` (`lib/supabase/order-kds.ts`; it is optional in the interface).
   - Supabase adapter: done (`confirmKitchenOrder`: `update orders set status='preparing' where id=? and status='paid'`). Check that staff RLS allows it in production.
   - Cloudflare adapter (`lib/api/kds-tables-adapter.ts` + D1 route): **todo**. Until it exists, the KDS shows "Máy chủ chưa hỗ trợ xác nhận đơn" (`CONFIRM_ORDER_UNSUPPORTED_ERROR`).
   - Must not touch item statuses. Only a `paid` order may move. Make it idempotent.
2. **Payment method `qr`.** `RealPaymentMethod` now includes `"qr"` (`lib/supabase/order-mapping.ts`).
   - Supabase: add `qr` to the `payment_method` enum/check (`alter type ... add value 'qr'`), and make `confirm_table_payment` / `confirm_served_payment` accept it. **todo**: a migration is needed. Today a QR tap fails with the generic error.
   - D1: same column/check change, and the settle route must accept `"qr"`.
3. **Settle per order, not per table.** The KDS pays one ticket at a time. Supabase `settleOrder` currently calls `confirm_table_payment(table_id, method)` for dine-in orders, which marks **every** unpaid order on that table as paid with the same method. Revenue by method then becomes wrong when a table pays different rounds differently. Needed: a per-order settle, e.g. `confirm_order_payment(p_order_id, p_method)`, that sets `payment_status='paid'`, `payment_method`, and a `paid_at` timestamp; closes the table session once the last unpaid order on it is paid; and fires the existing `handle_order_paid` path (it must fire on UPDATE to `paid`, as now).
4. **Revenue report data** (`/admin/revenue`, manager|admin): `RevenuePort.getPaidOrders(fromIso, toIso)`.
   - Supabase adapter: done. It reads `orders` with `payment_status='paid'` and `created_at` in `[from, to)`, using `ORDER_SELECT` (items + `unit_price`, table number, `total`, `payment_method`).
   - Better: filter on `paid_at` once (3) adds it. Grouping is by shop-local day (Asia/Ho_Chi_Minh), done client-side in `lib/revenue-summary.ts`.
   - Cloudflare: an API route plus adapter returning the same `KdsOrderRow[]` shape. `RevenueReport` accepts a `port` prop. Wire it like the other adapters (`isCloudflareD1Backend()` choice). **todo**
   - Optional later: record which staff member collected the payment (the Stitch table has a "Nhân viên thu" column, which the UI omits for now).

## Tests already in place (UI side)
- `components/staff/kitchen-board.component.test.tsx`: confirm-only new ticket; tick/untick/undo; paid → hand over; unpaid → QR/cash/cancel; served-unpaid → cash.
- `lib/revenue-summary.test.ts`: shop-day bucketing at the 23:30 local edge, range bounds, totals by method, top items.
