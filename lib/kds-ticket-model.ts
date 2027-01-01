import type { KdsOrderRow, OrderItemStatus } from "@/lib/supabase/order-kds"
import type { RealOrderStatus } from "@/lib/supabase/order-mapping"

export type KdsStatus = Extract<RealOrderStatus, "paid" | "preparing" | "ready">
export type KdsOrder = KdsOrderRow

// An item moves one step at a time: preparing <-> ready <-> served.
export const NEXT_ITEM_STATUS: Record<OrderItemStatus, OrderItemStatus | null> = {
  preparing: "ready",
  ready: "served",
  served: null,
}
export const PREV_ITEM_STATUS: Record<OrderItemStatus, OrderItemStatus | null> = {
  preparing: null,
  ready: "preparing",
  served: "ready",
}

export function isItemTransitionAllowed(from: OrderItemStatus, to: OrderItemStatus): boolean {
  return NEXT_ITEM_STATUS[from] === to || PREV_ITEM_STATUS[from] === to
}

/** KDS Ticket status from its items; same rule as trigger trg_order_items_sync_order_status. */
export function deriveTicketStatus(items: readonly { status: OrderItemStatus }[]): "preparing" | "ready" | "served" {
  if (items.every((item) => item.status === "served")) return "served"
  return items.some((item) => item.status === "preparing") ? "preparing" : "ready"
}

export function formatElapsed(createdAt: number, now: number) {
  const seconds = Math.max(0, Math.floor((now - createdAt) / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

export type UrgencyLevel = "normal" | "warning" | "critical"

export function urgencyLevelFor(createdAt: number, now: number): UrgencyLevel {
  const minutes = (now - createdAt) / 60000
  return minutes >= 15 ? "critical" : minutes >= 10 ? "warning" : "normal"
}

export type PaymentAction = "confirm-payment" | null

export function paymentActionForOrder(order: KdsOrder): PaymentAction {
  if (order.status === "served" && order.paymentStatus === "pending") return "confirm-payment"
  return null
}

export function regressTargetFor(order: KdsOrder) {
  return [...order.items].reverse().find((item) => PREV_ITEM_STATUS[item.status] !== null) ?? null
}

/**
 * While a KDS Ticket is actively being prepared, pins unfinished items (`preparing`)
 * at the top and sinks already-ticked items (`ready`/`served`) to the bottom.
 */
export function sortTicketItemsForDisplay(
  items: KdsOrder["items"],
  isPreparing: boolean
): KdsOrder["items"] {
  if (!isPreparing) return items
  return [
    ...items.filter((item) => item.status === "preparing"),
    ...items.filter((item) => item.status !== "preparing"),
  ]
}

export function itemOptionsText(item: KdsOrder["items"][number], locale: string): string {
  const parts: string[] = []
  if (item.sizeName) parts.push(item.sizeName)
  for (const modifier of item.modifierNames) {
    parts.push(locale === "vi" ? modifier.nameVi : modifier.nameEn)
  }
  return parts.join(" · ")
}

export type BoardTicket = {
  order: KdsOrder
  mergedOrders: KdsOrder[]
}

/**
 * Groups served, unpaid dine-in orders belonging to the same Table into a single
 * consolidated settlement ticket so staff can hand over multiple Rounds during a
 * Table Session and collect one merged QR / cash bill at the end.
 */
export function consolidateServedTickets(orders: KdsOrder[]): BoardTicket[] {
  const result: BoardTicket[] = []
  const servedByTable = new Map<string, KdsOrder[]>()
  const slotByTable = new Map<string, number>()

  for (const order of orders) {
    if (
      order.orderType === "dine-in" &&
      order.status === "served" &&
      order.paymentStatus === "pending" &&
      order.tableId
    ) {
      const existing = servedByTable.get(order.tableId)
      if (existing) {
        existing.push(order)
      } else {
        servedByTable.set(order.tableId, [order])
        slotByTable.set(order.tableId, result.length)
        result.push({ order, mergedOrders: [order] })
      }
    } else {
      result.push({ order, mergedOrders: [order] })
    }
  }

  for (const [tableId, group] of servedByTable.entries()) {
    const sorted = [...group].sort((a, b) => a.createdAt - b.createdAt)
    const primary = sorted[0]!
    const merged: KdsOrder =
      sorted.length === 1
        ? primary
        : {
            ...primary,
            items: sorted.flatMap((o) => o.items),
            total: sorted.reduce((sum, o) => sum + o.total, 0),
          }
    result[slotByTable.get(tableId)!] = { order: merged, mergedOrders: sorted }
  }

  return [
    ...result.filter((ticket) => ticket.order.status !== "served"),
    ...result.filter((ticket) => ticket.order.status === "served"),
  ]
}

export type KdsBoardColumns = Record<KdsStatus, BoardTicket[]>

/**
 * Projects raw KDS orders into the three board columns in a single pass,
 * consolidating served unpaid dine-in Rounds per Table.
 */
export function buildKdsBoardColumns(orders: KdsOrder[]): KdsBoardColumns {
  const paid: BoardTicket[] = []
  const preparing: BoardTicket[] = []
  const readyAndServed: KdsOrder[] = []

  for (const order of orders) {
    if (order.status === "paid" || order.status === "pending_payment") {
      paid.push({ order, mergedOrders: [order] })
    } else if (order.status === "preparing") {
      preparing.push({ order, mergedOrders: [order] })
    } else if (order.status === "ready" || order.status === "served") {
      readyAndServed.push(order)
    }
  }

  return {
    paid,
    preparing,
    ready: consolidateServedTickets(readyAndServed),
  }
}
