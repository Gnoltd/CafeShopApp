import { describe, expect, it } from "vitest"
import type { KdsOrder } from "@/hooks/useKitchenOrders"
import { buildKdsBoardColumns, deriveTicketStatus, isItemTransitionAllowed } from "./kds-ticket-model"

function makeOrder(overrides: Partial<KdsOrder> & { id: string }): KdsOrder {
  return {
    orderType: "dine-in",
    table: "1",
    tableId: "t1",
    status: "paid",
    paymentStatus: "pending",
    paymentMethod: null,
    createdAt: 1_000,
    total: 30_000,
    items: [
      {
        id: `${overrides.id}-i1`,
        nameVi: "Cà Phê",
        nameEn: "Coffee",
        quantity: 1,
        note: null,
        status: "preparing",
        sizeName: "M",
        modifierNames: [],
      },
    ],
    ...overrides,
  }
}

describe("lib/kds-ticket-model — buildKdsBoardColumns", () => {
  it("buckets orders across paid/preparing/ready, consolidates multi-Round served tickets per table, and orders ready before served", () => {
    const orders: KdsOrder[] = [
      makeOrder({ id: "o-new", status: "paid", createdAt: 1000 }),
      makeOrder({ id: "o-legacy-new", status: "pending_payment", createdAt: 1500 }),
      makeOrder({ id: "o-prep", status: "preparing", createdAt: 2000 }),
      makeOrder({ id: "o-served-r2", status: "served", tableId: "t2", table: "2", createdAt: 4000, total: 29_000 }),
      makeOrder({ id: "o-ready", status: "ready", tableId: "t3", table: "3", createdAt: 5000, total: 35_000 }),
      makeOrder({ id: "o-served-r1", status: "served", tableId: "t2", table: "2", createdAt: 3000, total: 25_000 }),
    ]

    const columns = buildKdsBoardColumns(orders)

    expect(columns.paid.map((t) => t.order.id)).toEqual(["o-new", "o-legacy-new"])
    expect(columns.preparing.map((t) => t.order.id)).toEqual(["o-prep"])

    // Ready column puts "ready" ticket FIRST, followed by consolidated Table 2 (r1 + r2 = 54,000)
    expect(columns.ready).toHaveLength(2)
    expect(columns.ready[0]!.order.id).toBe("o-ready")
    expect(columns.ready[1]!.order.id).toBe("o-served-r1")
    expect(columns.ready[1]!.order.total).toBe(54_000)
    expect(columns.ready[1]!.mergedOrders.map((o) => o.id)).toEqual(["o-served-r1", "o-served-r2"])
  })
})

describe("KDS Ticket status rule (mirrors trg_order_items_sync_order_status)", () => {
  it.each([
    [["preparing", "ready"], "preparing"],
    [["ready", "served"], "ready"],
    [["served", "served"], "served"],
    [["ready"], "ready"],
  ] as const)("items %j -> %s", (statuses, expected) => {
    expect(deriveTicketStatus(statuses.map((status) => ({ status })))).toBe(expected)
  })

  it("allows only one step forward or back per item", () => {
    expect(isItemTransitionAllowed("preparing", "ready")).toBe(true)
    expect(isItemTransitionAllowed("ready", "served")).toBe(true)
    expect(isItemTransitionAllowed("served", "ready")).toBe(true)
    expect(isItemTransitionAllowed("ready", "preparing")).toBe(true)
    expect(isItemTransitionAllowed("preparing", "served")).toBe(false)
    expect(isItemTransitionAllowed("served", "preparing")).toBe(false)
    expect(isItemTransitionAllowed("ready", "ready")).toBe(false)
  })
})
