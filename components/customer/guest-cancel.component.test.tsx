import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { TableOrderingSession } from "./table-ordering-session"
import type { TableSession, TableSessionPort, TableSessionRound } from "@/lib/supabase/table-session-data"

// Seam: TableOrderingSession (real useTableSession + TableCartPanel) with an in-memory TableSessionPort
// whose cancelRound / cancelRoundItem follow the server contract (status 'paid' + pending only).

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: (ns: string) => (key: string, values?: Record<string, unknown>) =>
    values ? `${ns}.${key}(${JSON.stringify(values)})` : `${ns}.${key}`,
}))
vi.mock("@/i18n/navigation", () => ({
  Link: () => null,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}))

const line = (id: string, nameEn: string, unitPrice: number) => ({ id, nameVi: nameEn, nameEn, quantity: 1, unitPrice, note: null })

function makeRound(over: Partial<TableSessionRound> & { id: string }): TableSessionRound {
  return {
    createdAt: 0,
    status: "paid",
    paymentStatus: "pending",
    paymentMethod: null,
    subtotal: 60000,
    taxAmount: 0,
    total: 60000,
    items: [line(`${over.id}-a`, "Latte", 40000), line(`${over.id}-b`, "Cookie", 20000)],
    ...over,
  }
}

function setup(rounds: TableSessionRound[], opts: { paymentPending?: boolean; raceToPreparing?: boolean; fail?: boolean } = {}) {
  const state: TableSession = {
    sessionId: "s1",
    hasSession: true,
    paymentPending: opts.paymentPending ?? false,
    checkoutPromoCode: null,
    checkoutDiscountAmount: 0,
    cartItems: [],
    rounds: structuredClone(rounds),
    unpaidTotal: 0,
  }
  const recompute = () => {
    state.unpaidTotal = state.rounds
      .filter((r) => r.status !== "cancelled" && r.paymentStatus === "pending")
      .reduce((s, r) => s + r.total, 0)
  }
  recompute()
  const guard = (orderId: string) => {
    const r = state.rounds.find((x) => x.id === orderId)!
    if (opts.fail) throw new Error("network down")
    if (opts.raceToPreparing) {
      r.status = "preparing" // the counter confirmed a millisecond earlier
      throw new Error("order_already_in_preparation")
    }
    return r
  }
  const port = {
    getSession: vi.fn(async () => structuredClone(state)),
    addCartItem: vi.fn(),
    updateCartItemQuantity: vi.fn(),
    removeCartItem: vi.fn(),
    placeRound: vi.fn(),
    abandonSession: vi.fn(),
    requestBill: vi.fn(),
    cancelRound: vi.fn(async (_t: string, orderId: string) => {
      const r = guard(orderId)
      r.status = "cancelled"
      r.paymentStatus = "failed"
      recompute()
    }),
    cancelRoundItem: vi.fn(async (_t: string, orderId: string, itemId: string) => {
      const r = guard(orderId)
      r.items = r.items.filter((i) => i.id !== itemId)
      r.total = r.subtotal = r.items.reduce((s, i) => s + i.unitPrice, 0)
      if (r.items.length === 0) r.status = "cancelled"
      recompute()
    }),
  } as unknown as TableSessionPort
  render(<TableOrderingSession qrToken="tok" categories={[]} items={[]} initialTab="order" port={port} />)
  return { port: port as unknown as Record<string, ReturnType<typeof vi.fn>>, getState: () => state }
}

const itemButtons = () => screen.queryAllByRole("button", { name: /TableSession\.cancelRoundItemLabel/ })
const confirm = () => screen.findByRole("button", { name: "TableSession.cancelRoundConfirmAction" })

describe("Guest self-cancel on the Table Session", () => {
  beforeEach(() => window.localStorage.clear())

  it("offers cancel controls only on a Round still waiting for the counter", async () => {
    setup([makeRound({ id: "waiting" }), makeRound({ id: "making", status: "preparing" })])
    expect(await screen.findByText("TableSession.statusPaid")).toBeInTheDocument()
    expect(screen.getByText("TableSession.roundCancellableHint")).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: "TableSession.cancelRoundButton" })).toHaveLength(1)
    expect(itemButtons()).toHaveLength(2) // the two lines of the waiting Round only
  })

  it("hides cancel controls while a Bill Request is in progress", async () => {
    setup([makeRound({ id: "waiting" })], { paymentPending: true })
    await screen.findByText("TableSession.statusPaid")
    expect(screen.queryByRole("button", { name: "TableSession.cancelRoundButton" })).not.toBeInTheDocument()
    expect(itemButtons()).toHaveLength(0)
  })

  it("cancels one item after confirming, and the Round shows the remaining item", async () => {
    const user = userEvent.setup()
    const { port } = setup([makeRound({ id: "r1" })])
    await screen.findByText("TableSession.statusPaid")
    await user.click(itemButtons()[1]!)
    await user.click(await confirm())
    await waitFor(() => expect(port.cancelRoundItem).toHaveBeenCalledWith("tok", "r1", "r1-b"))
    await waitFor(() => expect(itemButtons()).toHaveLength(1))
  })

  it("does nothing when the guest dismisses the confirmation", async () => {
    const user = userEvent.setup()
    const { port } = setup([makeRound({ id: "r1" })])
    await user.click(await screen.findByRole("button", { name: "TableSession.cancelRoundButton" }))
    const dialog = await screen.findByRole("dialog")
    const buttons = within(dialog).getAllByRole("button")
    await user.click(buttons.find((b) => b.textContent !== "TableSession.cancelRoundConfirmAction")!)
    expect(port.cancelRound).not.toHaveBeenCalled()
  })

  it("cancels the whole Round: shown as cancelled and the bill has nothing left to pay", async () => {
    const user = userEvent.setup()
    const { port, getState } = setup([makeRound({ id: "r1" })])
    await user.click(await screen.findByRole("button", { name: "TableSession.cancelRoundButton" }))
    await user.click(await confirm())
    await waitFor(() => expect(port.cancelRound).toHaveBeenCalledWith("tok", "r1"))
    expect((await screen.findAllByText("TableSession.statusCancelled")).length).toBeGreaterThan(0)
    expect(getState().unpaidTotal).toBe(0)
    expect(screen.getByRole("button", { name: "TableSession.checkBillButton" })).toBeDisabled()
    expect(screen.queryByRole("button", { name: "TableSession.cancelRoundButton" })).not.toBeInTheDocument()
  })

  it("when the counter confirmed first: polite locked message, refreshed status, controls gone", async () => {
    const user = userEvent.setup()
    setup([makeRound({ id: "r1" })], { raceToPreparing: true })
    await user.click(await screen.findByRole("button", { name: "TableSession.cancelRoundButton" }))
    await user.click(await confirm())
    expect(await screen.findByText("TableSession.cancelRoundLockedError")).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole("button", { name: "TableSession.cancelRoundButton" })).not.toBeInTheDocument())
    expect(itemButtons()).toHaveLength(0)
  })

  it("shows the generic cancel error on any other failure", async () => {
    const user = userEvent.setup()
    setup([makeRound({ id: "r1" })], { fail: true })
    await user.click((await screen.findAllByRole("button", { name: /TableSession\.cancelRoundItemLabel/ }))[0]!)
    await user.click(await confirm())
    expect(await screen.findByText("TableSession.cancelRoundError")).toBeInTheDocument()
  })
})
