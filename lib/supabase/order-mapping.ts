export type RealOrderStatus = "pending_payment" | "paid" | "preparing" | "ready" | "served" | "completed" | "cancelled"
export type RealOrderType = "pickup" | "dine_in"
export type OrderType = "pickup" | "dine-in"
// "qr" = bank-transfer QR shown at the counter (KDS payment step, 2026-12-30).
// shortcut: the DB enum/check must accept it too -- see docs/handoff/2026-12-30-kds-payment-revenue-backend.md.
export type RealPaymentMethod = "stripe" | "cash" | "vnpay" | "qr"
export type RealOrderItemStatus = "preparing" | "ready" | "served"

export function fromRealOrderType(orderType: RealOrderType): OrderType {
  return orderType === "dine_in" ? "dine-in" : "pickup"
}

