import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { KitchenBoard } from "./kitchen-board"
import type { KdsOrder } from "@/hooks/useKitchenOrders"

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: (namespace: string) => (key: string) => `${namespace}.${key}`,
}))

function makeOrder(overrides: Partial<KdsOrder> = {}): KdsOrder {
  return {
    id: "order-1",
    orderType: "pickup",
    status: "paid",
    paymentStatus: "paid",
    paymentMethod: "cash",
    createdAt: 0,
    total: 50_000,
    items: [
      { id: "item-a", nameVi: "A", nameEn: "Coffee A", quantity: 1, note: null, status: "preparing", sizeName: null, modifierNames: [] },
      { id: "item-b", nameVi: "B", nameEn: "Coffee B", quantity: 1, note: null, status: "preparing", sizeName: null, modifierNames: [] },
    ],
    ...overrides,
  }
}

const noop = () => {}
const item = (id: string, status: "preparing" | "ready" | "served") => ({
  id,
  nameVi: id,
  nameEn: `Coffee ${id}`,
  quantity: 1,
  note: null,
  status,
  sizeName: null,
  modifierNames: [],
})

function renderBoard(orders: KdsOrder[], handlers: Partial<React.ComponentProps<typeof KitchenBoard>> = {}) {
  return render(
    <KitchenBoard
      orders={orders}
      now={0}
      onAdvanceItem={noop}
      onRegressItem={noop}
      onHandOver={noop}
      isItemPending={() => false}
      onConfirmPayment={noop}
      onConfirmOrder={noop}
      {...handlers}
    />
  )
}

describe("KitchenBoard ticket workflow", () => {
  it("a new ticket is read-only with a single confirm-order action", () => {
    const onConfirmOrder = vi.fn()
    const onAdvanceItem = vi.fn()
    renderBoard([makeOrder()], { onConfirmOrder, onAdvanceItem })

    expect(screen.queryByRole("button", { name: /Coffee A/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByText("1× Coffee A"))
    expect(onAdvanceItem).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "KitchenDisplay.confirmOrder" }))
    expect(onConfirmOrder).toHaveBeenCalledWith("order-1")
  })

  it("while preparing, floats unfinished items to the top above already-ticked items and Undo reverts the last tick", () => {
    const onAdvanceItem = vi.fn()
    const onRegressItem = vi.fn()
    renderBoard(
      [
        makeOrder({
          status: "preparing",
          items: [item("a", "ready"), item("b", "preparing"), item("c", "preparing")],
        }),
      ],
      { onAdvanceItem, onRegressItem }
    )

    // Unfinished items (b, c) must appear above done item (a) in DOM order.
    const itemButtons = screen.getAllByRole("button", { name: /Coffee / })
    expect(itemButtons.map((btn) => btn.textContent)).toEqual(["1× Coffee b", "1× Coffee c", "1× Coffee a"])

    fireEvent.click(screen.getByRole("button", { name: /Coffee b/ }))
    expect(onAdvanceItem).toHaveBeenCalledWith("order-1", "b")

    fireEvent.click(screen.getByRole("button", { name: /Coffee a/ }))
    expect(onRegressItem).toHaveBeenCalledWith("order-1", "a")

    fireEvent.click(screen.getByRole("button", { name: "KitchenDisplay.undoTick" }))
    expect(onRegressItem).toHaveBeenLastCalledWith("order-1", "a")
  })

  it("a paid ready order completes straight to hand-over", () => {
    const onHandOver = vi.fn()
    renderBoard([makeOrder({ id: "order-ready", status: "ready", items: [item("a", "ready")] })], { onHandOver })
    fireEvent.click(screen.getByRole("button", { name: "KitchenDisplay.confirmComplete" }))
    expect(onHandOver).toHaveBeenCalledWith("order-ready")
  })

  it("an unpaid ready order asks QR or cash after Complete; Cancel goes back", () => {
    const onConfirmPayment = vi.fn()
    const onHandOver = vi.fn()
    const order = makeOrder({ id: "order-ready", status: "ready", paymentStatus: "pending", items: [item("a", "ready")] })
    renderBoard([order], { onConfirmPayment, onHandOver })

    fireEvent.click(screen.getByRole("button", { name: "KitchenDisplay.confirmComplete" }))
    fireEvent.click(screen.getByRole("button", { name: "KitchenDisplay.cancel" }))
    expect(screen.getByRole("button", { name: "KitchenDisplay.confirmComplete" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "KitchenDisplay.confirmComplete" }))
    fireEvent.click(screen.getByRole("button", { name: "KitchenDisplay.payQr" }))
    expect(onConfirmPayment).toHaveBeenCalledWith(order, "qr")
    expect(onHandOver).not.toHaveBeenCalled()
  })

  it("a served unpaid order shows the payment choice directly", () => {
    const onConfirmPayment = vi.fn()
    const order = makeOrder({ id: "order-served", orderType: "dine-in", tableId: "t1", status: "served", paymentStatus: "pending", items: [item("a", "served")] })
    renderBoard([order], { onConfirmPayment })
    fireEvent.click(screen.getByRole("button", { name: "KitchenDisplay.payCash" }))
    expect(onConfirmPayment).toHaveBeenCalledWith(order, "cash")
  })

  it("clicking Complete on an unpaid ready dine-in order hands it over to merge into the table's consolidated payment card", () => {
    const onHandOver = vi.fn()
    const onConfirmPayment = vi.fn()
    const readyDineIn = makeOrder({
      id: "order-ready-dinein",
      orderType: "dine-in",
      tableId: "t2",
      table: "2",
      status: "ready",
      paymentStatus: "pending",
      createdAt: 5000,
      items: [item("ready-drink", "ready")],
    })
    const round1 = makeOrder({
      id: "order-r1",
      orderType: "dine-in",
      tableId: "t1",
      table: "1",
      status: "served",
      paymentStatus: "pending",
      createdAt: 1000,
      total: 25_000,
      items: [item("a", "served")],
    })
    const round2 = makeOrder({
      id: "order-r2",
      orderType: "dine-in",
      tableId: "t1",
      table: "1",
      status: "served",
      paymentStatus: "pending",
      createdAt: 2000,
      total: 35_000,
      items: [item("b", "served")],
    })

    // Pass older served rounds before the newer ready ticket — ready must still appear FIRST!
    renderBoard([round1, round2, readyDineIn], { onHandOver, onConfirmPayment })

    const articles = screen.getAllByRole("article")
    expect(articles).toHaveLength(2)
    expect(articles[0]).toHaveTextContent("1× Coffee ready-drink")
    expect(articles[1]).toHaveTextContent("1× Coffee a")
    expect(articles[1]).toHaveTextContent("1× Coffee b")

    fireEvent.click(screen.getByRole("button", { name: "KitchenDisplay.confirmComplete" }))
    expect(onHandOver).toHaveBeenCalledWith("order-ready-dinein")

    // Table 1's two served rounds merge into one payment card showing both items and 1 QR/Cash choice.
    expect(screen.getByText("1× Coffee a")).toBeInTheDocument()
    expect(screen.getByText("1× Coffee b")).toBeInTheDocument()
    expect(screen.getByText("KitchenDisplay.mergedRoundsBadge")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "KitchenDisplay.payQr" }))
    expect(onConfirmPayment).toHaveBeenCalledWith(
      expect.objectContaining({ id: "order-r1", total: 60_000 }),
      "qr",
      [round1, round2]
    )
  })

  it("validates cash tendered input, passes amountReceived, and requires a reason before cancelling an order", async () => {
    const onConfirmPayment = vi.fn()
    const onCancelOrder = vi.fn()
    const order = makeOrder({
      id: "order-cash-cancel",
      orderType: "dine-in",
      tableId: "t1",
      status: "served",
      paymentStatus: "pending",
      total: 50_000,
      items: [item("a", "served")],
    })
    renderBoard([order], { onConfirmPayment, onCancelOrder })

    // Entering less than order.total blocks cash confirmation with an error.
    const cashInput = screen.getByLabelText("KitchenDisplay.cashReceivedLabel")
    fireEvent.change(cashInput, { target: { value: "30000" } })
    fireEvent.click(screen.getByRole("button", { name: "KitchenDisplay.payCash" }))
    expect(onConfirmPayment).not.toHaveBeenCalled()
    expect(screen.getByText("KitchenDisplay.insufficientCashError")).toBeInTheDocument()

    // Entering 100,000 passes amountReceived=100000 cleanly.
    fireEvent.change(cashInput, { target: { value: "100000" } })
    fireEvent.click(screen.getByRole("button", { name: "KitchenDisplay.payCash" }))
    await waitFor(() => {
      expect(onConfirmPayment).toHaveBeenCalledWith(order, "cash", undefined, 100_000)
    })

    // Wait for async pay() submitting flag to settle before clicking Cancel order.
    const cancelActionBtn = screen.getByRole("button", { name: "KitchenDisplay.cancelOrderAction" })
    await waitFor(() => expect(cancelActionBtn).not.toBeDisabled())
    fireEvent.click(cancelActionBtn)

    const confirmCancelBtn = await screen.findByRole("button", { name: "KitchenDisplay.confirmCancelOrder" })
    expect(confirmCancelBtn).toBeDisabled()
    fireEvent.change(screen.getByLabelText("KitchenDisplay.cancelReasonLabel"), {
      target: { value: "Customer left early" },
    })
    expect(confirmCancelBtn).not.toBeDisabled()
    fireEvent.click(confirmCancelBtn)
    await waitFor(() => {
      expect(onCancelOrder).toHaveBeenCalledWith("order-cash-cancel", "Customer left early")
    })
  })
})
