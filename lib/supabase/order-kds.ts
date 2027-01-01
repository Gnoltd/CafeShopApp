import {
  type OrderType,
  type RealOrderStatus,
  type RealOrderItemStatus,
  type RealPaymentMethod,
} from "./order-mapping"

export type OrderItemStatus = RealOrderItemStatus
export type KdsOrderItemRow = {
  id: string
  nameVi: string
  nameEn: string
  quantity: number
  /** Per-unit price at order time; optional so older fixtures still type-check. */
  unitPrice?: number
  note: string | null
  status: OrderItemStatus
  sizeName: string | null
  modifierNames: { nameVi: string; nameEn: string }[]
}
export type KdsOrderRow = {
  id: string
  orderType: OrderType
  table?: string
  tableId?: string
  status: RealOrderStatus
  paymentStatus: string
  paymentMethod: RealPaymentMethod | null
  createdAt: number
  paidAt?: number
  paidBy?: string | null
  paidByName?: string | null
  amountReceived?: number | null
  cancelledAt?: number
  cancelledByName?: string | null
  cancelReason?: string | null
  items: KdsOrderItemRow[]
  total: number
}

// Undo a mistaken "Đã Giao Khách" tap. recall_last_completed_order (migration
// 0087) reverts the single most recent completed+paid pickup order (within a
// 15-minute window) back to "ready" -- never straight to "served", since that
// would just be immediately re-completed by complete_order_when_served_and_paid.
// Raises a distinct 'nothing_to_recall' message when there's no eligible order,
// which the caller surfaces as a specific hint rather than the generic
// updateError -- everything else (wrong role, window expired) collapses to
// the generic error like every other action in this file.
export const NOTHING_TO_RECALL_ERROR = "nothing_to_recall"

/**
 * Port for Kitchen Display item preparation and ticket hand-over operations.
 */
export interface KdsPreparationPort {
  getKitchenOrders: () => Promise<KdsOrderRow[]>
  getPendingPaymentOrders: () => Promise<KdsOrderRow[]>
  /**
   * Optional single-trip snapshot returning both active KDS tickets and pending
   * cash payment orders in one fetch (used by the Cloudflare HTTP adapter to avoid
   * double GET /api/staff/kds/orders on every refresh).
   */
  getKdsSnapshot?: () => Promise<{
    kitchenOrders: KdsOrderRow[]
    pendingPaymentOrders: KdsOrderRow[]
  }>
  updateItemStatus: (itemId: string, newStatus: OrderItemStatus) => Promise<void>
  markOrdersServed: (orderIds: string[]) => Promise<void>
  recallLastCompletedOrder: () => Promise<void>
  /**
   * Staff accepts a new ticket ("Mới" -> "Đang pha"). Optional so adapters
   * that have not implemented it yet still type-check; the hook surfaces a
   * clear error when it is missing.
   */
  confirmOrder?: (orderId: string) => Promise<void>
  /**
   * Cancels an unpaid order with a mandatory reason and staff audit trail.
   * Served-unpaid orders require `manager` or `admin`; paid/completed orders cannot be cancelled.
   */
  cancelOrder?: (orderId: string, reason: string) => Promise<void>
  subscribe?: (handlers: {
    onChange: () => void
    onConnectionChange?: (connected: boolean) => void
  }) => () => void
}

/** Port for the admin revenue report (/admin/revenue). */
export interface RevenuePort {
  getPaidOrders: (fromIso: string, toIso: string) => Promise<KdsOrderRow[]>
  getRevenueSnapshot?: (
    fromIso: string,
    toIso: string
  ) => Promise<{ orders: KdsOrderRow[]; cancelledOrders: KdsOrderRow[] }>
}

/**
 * Port for staff table serving and Table Settlement.
 * One Round or several Rounds of the same Table are always settled as one bill.
 */
export interface TableSettlementPort {
  serveOrders: (orderIds: string[]) => Promise<void>
  settleTable: (tableId: string, method?: RealPaymentMethod, amountReceived?: number) => Promise<number>
  settleRounds: (orderIds: string[], method?: RealPaymentMethod, amountReceived?: number) => Promise<void>
}

