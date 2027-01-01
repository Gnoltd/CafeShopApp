import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { KitchenOrdersProvider } from "@/hooks/useKitchenOrders"
import { TableSettlementProvider } from "@/hooks/useTableSettlement"
import {
  NOTHING_TO_RECALL_ERROR,
  type KdsOrderRow,
  type KdsPreparationPort,
  type TableSettlementPort,
} from "@/lib/supabase/order-kds"
import { KitchenDisplay } from "./kitchen-display"

// Seam: KitchenDisplay inside the real KitchenOrdersProvider + TableSettlementProvider,
// with in-memory KdsPreparationPort / TableSettlementPort fakes standing in for the HTTP adapters.

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: (ns: string) => (key: string) => `${ns}.${key}`,
}))
// Hidden header chrome only; not part of this seam.
vi.mock("@/components/shared/theme-toggle", () => ({ ThemeToggle: () => null }))
vi.mock("@/components/shared/language-switcher", () => ({ LanguageSwitcher: () => null }))
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
  usePathname: () => "/staff/orders",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}))

const item = (id: string, status: "preparing" | "ready" | "served") => ({
  id,
  nameVi: id,
  nameEn: `Drink ${id}`,
  quantity: 1,
  unitPrice: 30000,
  note: null,
  status,
  sizeName: null,
  modifierNames: [],
})

function order(over: Partial<KdsOrderRow> & { id: string }): KdsOrderRow {
  return {
    orderType: "dine-in",
    table: "5",
    tableId: "t5",
    status: "preparing",
    paymentStatus: "pending",
    paymentMethod: null,
    createdAt: Date.now() - 60_000,
    items: [item(`${over.id}-i`, "preparing")],
    total: 30000,
    ...over,
  } as KdsOrderRow
}

function setup(initial: KdsOrderRow[], overrides: Partial<KdsPreparationPort> = {}, settleOverrides: Partial<TableSettlementPort> = {}) {
  let orders = initial.map((o) => ({ ...o, items: o.items.map((i) => ({ ...i })) }))
  const calls: string[] = []
  const kds: KdsPreparationPort = {
    getKdsSnapshot: vi.fn(async () => ({ kitchenOrders: orders, pendingPaymentOrders: [] })),
    getKitchenOrders: vi.fn(async () => orders),
    getPendingPaymentOrders: vi.fn(async () => []),
    updateItemStatus: vi.fn(async () => {}),
    confirmOrder: vi.fn(async (id: string) => {
      orders = orders.map((o) => (o.id === id ? { ...o, status: "preparing" } : o))
    }),
    markOrdersServed: vi.fn(async (ids: string[]) => {
      calls.push(`serve:${ids.join(",")}`)
      orders = orders.map((o) =>
        ids.includes(o.id) ? { ...o, status: "served", items: o.items.map((i) => ({ ...i, status: "served" as const })) } : o
      )
    }),
    cancelOrder: vi.fn(async (id: string) => {
      orders = orders.filter((o) => o.id !== id)
    }),
    recallLastCompletedOrder: vi.fn(async () => {}),
    ...overrides,
  } as KdsPreparationPort
  const settle: TableSettlementPort = {
    serveOrders: vi.fn(async () => {}),
    settleTable: vi.fn(async () => 0),
    settleOrder: vi.fn(async (o: { id: string; status: string }) => {
      calls.push(`settle:${o.id}:${o.status}`)
      orders = orders.filter((x) => x.id !== o.id)
    }),
    settleOrders: vi.fn(async (os: { id: string }[]) => {
      calls.push(`merge:${os.map((o) => o.id).join(",")}`)
      orders = orders.filter((x) => !os.some((o) => o.id === x.id))
    }),
    ...settleOverrides,
  }
  render(
    <KitchenOrdersProvider port={kds}>
      <TableSettlementProvider port={settle}>
        <KitchenDisplay />
      </TableSettlementProvider>
    </KitchenOrdersProvider>
  )
  return { kds, settle, calls }
}

const btn = (key: string) => screen.findByRole("button", { name: `KitchenDisplay.${key}` })

describe("KitchenDisplay", () => {
  it("shows tickets from the port and confirms a new one", async () => {
    const { kds } = setup([order({ id: "new1", status: "paid" })])
    fireEvent.click(await btn("confirmOrder"))
    await waitFor(() => expect(kds.confirmOrder).toHaveBeenCalledWith("new1"))
  })

  it("hands a ready ticket over BEFORE charging it, then settles it as served with the chosen method", async () => {
    const { calls, settle } = setup([order({ id: "r1", status: "ready", items: [item("r1-i", "ready")] })])
    fireEvent.click(await btn("confirmComplete"))
    fireEvent.click(await btn("payQr"))
    await waitFor(() => expect(settle.settleOrder).toHaveBeenCalled())
    expect(calls).toEqual(["serve:r1", "settle:r1:served"])
    expect(settle.settleOrder).toHaveBeenCalledWith(expect.objectContaining({ id: "r1", status: "served" }), "qr")
  })

  it("settles an already-served ticket without another hand-over", async () => {
    const { calls } = setup([order({ id: "s1", status: "served", items: [item("s1-i", "served")] })])
    fireEvent.click(await btn("payCash"))
    await waitFor(() => expect(calls).toEqual(["settle:s1:served"]))
  })

  it("settles a Table's several served Rounds as one merged bill", async () => {
    const { calls } = setup([
      order({ id: "m1", status: "served", items: [item("a", "served")] }),
      order({ id: "m2", status: "served", items: [item("b", "served")] }),
    ])
    expect(await screen.findByText("KitchenDisplay.mergedRoundsBadge")).toBeInTheDocument()
    fireEvent.click(await btn("payQr"))
    await waitFor(() => expect(calls).toEqual(["merge:m1,m2"]))
  })

  it.each([
    ["insufficient_amount_received", "KitchenDisplay.insufficientCashError"],
    ["boom", "KitchenDisplay.updateError"],
  ])("maps a settlement failure %s to %s", async (code, message) => {
    setup([order({ id: "s1", status: "served", items: [item("x", "served")] })], {}, {
      settleOrder: vi.fn(async () => {
        throw new Error(code)
      }),
    })
    fireEvent.click(await btn("payCash"))
    expect(await screen.findByText(message)).toBeInTheDocument()
  })

  it.each([
    ["manager_required_for_served_cancel", "KitchenDisplay.cancelServedForbidden"],
    ["cannot_cancel_paid_order", "KitchenDisplay.cancelPaidForbidden"],
    ["cancel_reason_required", "KitchenDisplay.cancelReasonRequired"],
    ["network down", "KitchenDisplay.updateError"],
  ])("maps a cancel failure %s to %s and keeps the dialog open to retry", async (code, message) => {
    setup([order({ id: "c1", status: "served", items: [item("x", "served")] })], {
      cancelOrder: vi.fn(async () => {
        throw new Error(code)
      }),
    })
    const action = await btn("cancelOrderAction")
    await waitFor(() => expect(action).not.toBeDisabled())
    fireEvent.click(action)
    fireEvent.change(screen.getByLabelText("KitchenDisplay.cancelReasonLabel"), { target: { value: "Khách về" } })
    fireEvent.click(await btn("confirmCancelOrder"))
    expect(await screen.findByText(message)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole("button", { name: "KitchenDisplay.confirmCancelOrder" })).not.toBeDisabled())
  })

  it("cancels a ticket with the typed reason and removes it from the board", async () => {
    const { kds } = setup([order({ id: "c2", status: "served", items: [item("x", "served")] })])
    const action = await btn("cancelOrderAction")
    await waitFor(() => expect(action).not.toBeDisabled())
    fireEvent.click(action)
    fireEvent.change(screen.getByLabelText("KitchenDisplay.cancelReasonLabel"), { target: { value: "Đổ ly" } })
    fireEvent.click(await btn("confirmCancelOrder"))
    await waitFor(() => expect(kds.cancelOrder).toHaveBeenCalledWith("c2", "Đổ ly"))
    await waitFor(() => expect(screen.queryByText("1× Drink x")).not.toBeInTheDocument())
  })

  it.each([
    [NOTHING_TO_RECALL_ERROR, "KitchenDisplay.recallNothingError"],
    ["other", "KitchenDisplay.updateError"],
  ])("maps a recall failure %s to %s", async (msg, message) => {
    setup([], {
      recallLastCompletedOrder: vi.fn(async () => {
        throw { message: msg }
      }),
    })
    fireEvent.click(await btn("recall"))
    expect(await screen.findByText(message)).toBeInTheDocument()
  })

  it("filters tickets by order type", async () => {
    setup([
      order({ id: "d1", items: [item("dine", "preparing")] }),
      order({ id: "p1", orderType: "pickup", tableId: undefined, table: undefined, items: [item("pick", "preparing")] }),
    ])
    expect(await screen.findByText("1× Drink dine")).toBeInTheDocument()
    expect(screen.getByText("1× Drink pick")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "KitchenDisplay.filterDineIn" }))
    await waitFor(() => expect(screen.queryByText("1× Drink pick")).not.toBeInTheDocument())
    expect(screen.getByText("1× Drink dine")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "KitchenDisplay.filterPickup" }))
    await waitFor(() => expect(screen.queryByText("1× Drink dine")).not.toBeInTheDocument())
  })

  it("counts open tickets, excluding served ones", async () => {
    setup([
      order({ id: "o1" }),
      order({ id: "o2", status: "ready", items: [item("r", "ready")] }),
      order({ id: "o3", status: "served", items: [item("s", "served")] }),
    ])
    await screen.findByText("1× Drink r")
    const labels = screen.getAllByText("KitchenDisplay.openTickets")
    expect(labels.some((el) => within(el.parentElement!).queryByText("2"))).toBe(true)
  })
})
