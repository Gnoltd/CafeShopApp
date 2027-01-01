import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { KdsOrderRow, RevenuePort } from "@/lib/supabase/order-kds"
import { RevenueReport } from "./revenue-report"

// Seam: RevenueReport rendered with an injected RevenuePort (the same port the API adapter implements).

vi.mock("next-intl", () => ({
  useLocale: () => "vi",
  useTranslations: (ns: string) => (key: string, values?: Record<string, unknown>) =>
    values ? `${ns}.${key}:${JSON.stringify(values)}` : `${ns}.${key}`,
}))

const now = Date.now()
function order(over: Partial<KdsOrderRow> & { id: string }): KdsOrderRow {
  return {
    orderType: "dine-in",
    table: "A1",
    tableId: "t1",
    status: "completed",
    paymentStatus: "paid",
    paymentMethod: "cash",
    createdAt: now,
    paidAt: now,
    paidBy: null,
    paidByName: "Lan",
    amountReceived: null,
    items: [],
    total: 0,
    ...over,
  } as KdsOrderRow
}

const item = (nameVi: string, quantity: number, unitPrice: number) => ({
  id: `${nameVi}-${quantity}`,
  nameVi,
  nameEn: nameVi,
  quantity,
  unitPrice,
  note: null,
  status: "served" as const,
  sizeName: null,
  modifierNames: [],
})

function portWith(orders: KdsOrderRow[], cancelledOrders: KdsOrderRow[] = []) {
  const getRevenueSnapshot = vi.fn(async () => ({ orders, cancelledOrders }))
  const getPaidOrders = vi.fn(async () => orders)
  return { port: { getRevenueSnapshot, getPaidOrders } as RevenuePort, getRevenueSnapshot, getPaidOrders }
}

const kpi = (label: string) => screen.getByText(`AdminRevenue.${label}`, { selector: "span" }).parentElement!

describe("RevenueReport", () => {
  let blobs: Blob[]
  beforeEach(() => {
    blobs = []
    vi.stubGlobal("URL", Object.assign(URL, {
      createObjectURL: vi.fn((b: Blob) => {
        blobs.push(b)
        return "blob:x"
      }),
      revokeObjectURL: vi.fn(),
    }))
  })
  afterEach(() => vi.unstubAllGlobals())

  it("shows totals split by cash and QR, the order count and the average", async () => {
    const { port } = portWith([
      order({ id: "aaaaaaaa-1", total: 30000, paymentMethod: "cash" }),
      order({ id: "bbbbbbbb-2", total: 60000, paymentMethod: "qr" }),
    ])
    render(<RevenueReport port={port} />)
    await waitFor(() => expect(within(kpi("totalRevenue")).getByText("90.000đ")).toBeInTheDocument())
    expect(within(kpi("orderCount")).getByText("2")).toBeInTheDocument()
    expect(within(kpi("avgPerOrder")).getByText("45.000đ")).toBeInTheDocument()
    const kpiCards = screen.getAllByText("AdminRevenue.cash", { selector: "span" })
    expect(kpiCards.some((el) => within(el.parentElement!).queryByText("30.000đ"))).toBe(true)
  })

  it("ranks best-selling items by quantity", async () => {
    const { port } = portWith([
      order({ id: "o1", total: 100000, items: [item("Bạc xỉu", 1, 35000), item("Trà đào", 3, 20000)] }),
    ])
    render(<RevenueReport port={port} />)
    const top = await screen.findByText("AdminRevenue.topItems")
    const list = within(top.parentElement!).getAllByRole("listitem")
    expect(list.map((li) => li.textContent)).toEqual([
      expect.stringContaining("Trà đào"),
      expect.stringContaining("Bạc xỉu"),
    ])
    expect(list[0]).toHaveTextContent("60.000đ")
  })

  it("lists transactions with cashier and cash received, paginating by 10", async () => {
    const orders = Array.from({ length: 12 }, (_, i) =>
      order({ id: `order${String(i).padStart(3, "0")}-x`, total: 10000, amountReceived: i === 0 ? 50000 : null })
    )
    const user = userEvent.setup()
    const { port } = portWith(orders)
    render(<RevenueReport port={port} />)
    const table = await screen.findByRole("table")
    expect(within(table).getAllByRole("row")).toHaveLength(11)
    expect(within(table).getByText("#ORDER000")).toBeInTheDocument()
    expect(within(table).getByText("50.000đ")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "AdminRevenue.next" }))
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(3)
    expect(screen.getByRole("button", { name: "AdminRevenue.next" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "AdminRevenue.prev" }))
    expect(within(screen.getByRole("table")).getByText("#ORDER000")).toBeInTheDocument()
  })

  it("shows cancelled orders with who cancelled and why, excluded from revenue", async () => {
    const { port } = portWith(
      [order({ id: "paid0001", total: 30000 })],
      [order({ id: "cxl00001", total: 99000, status: "cancelled", cancelledByName: "Minh", cancelReason: "Khách về" })]
    )
    render(<RevenueReport port={port} />)
    const heading = await screen.findByText(/AdminRevenue\.cancelledSection/)
    const section = heading.closest("section")!
    expect(within(section).getByText("Minh")).toBeInTheDocument()
    expect(within(section).getByText("Khách về")).toBeInTheDocument()
    expect(within(kpi("totalRevenue")).getByText("30.000đ")).toBeInTheDocument()
  })

  it("shows an empty state with CSV export disabled", async () => {
    const { port } = portWith([])
    render(<RevenueReport port={port} />)
    expect(await screen.findAllByText("AdminRevenue.empty")).not.toHaveLength(0)
    expect(screen.getByRole("button", { name: /AdminRevenue.exportCsv/ })).toBeDisabled()
  })

  it("shows a load error when the port rejects", async () => {
    const port = { getRevenueSnapshot: vi.fn(async () => Promise.reject(new Error("x"))), getPaidOrders: vi.fn() }
    render(<RevenueReport port={port as unknown as RevenuePort} />)
    expect(await screen.findByText("AdminRevenue.loadError")).toBeInTheDocument()
  })

  it("reloads with wider whole-day bounds when the range changes", async () => {
    const user = userEvent.setup()
    const { port, getRevenueSnapshot } = portWith([])
    render(<RevenueReport port={port} />)
    await waitFor(() => expect(getRevenueSnapshot).toHaveBeenCalledTimes(1))
    const [from1, to1] = getRevenueSnapshot.mock.calls[0] as unknown as [string, string]
    expect(Date.parse(to1) - Date.parse(from1)).toBe(86_400_000)

    await user.click(screen.getByRole("button", { name: "AdminRevenue.range7" }))
    await waitFor(() => expect(getRevenueSnapshot).toHaveBeenCalledTimes(2))
    const [from7, to7] = getRevenueSnapshot.mock.calls[1] as unknown as [string, string]
    expect(Date.parse(to7) - Date.parse(from7)).toBe(7 * 86_400_000)
    expect(to7).toBe(to1)
  })

  it("falls back to getPaidOrders when the port has no snapshot method", async () => {
    const getPaidOrders = vi.fn(async () => [order({ id: "solo0001", total: 12000 })])
    render(<RevenueReport port={{ getPaidOrders } as RevenuePort} />)
    await waitFor(() => expect(within(kpi("totalRevenue")).getByText("12.000đ")).toBeInTheDocument())
  })

  it("exports a UTF-8 BOM CSV with quoted, escaped cells and received amount", async () => {
    const user = userEvent.setup()
    const { port } = portWith([
      order({ id: "abcdef12-zz", total: 30000, amountReceived: 50000, table: 'A"1', paidByName: "Lan", items: [item("x", 2, 15000)] }),
    ])
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
    render(<RevenueReport port={port} />)
    await screen.findByRole("table")
    await user.click(screen.getByRole("button", { name: /AdminRevenue.exportCsv/ }))
    expect(click).toHaveBeenCalled()
    const bytes = new Uint8Array(await blobs[0]!.arrayBuffer())
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(blobs[0]!.type).toContain("charset=utf-8")
    const [header, row] = new TextDecoder().decode(bytes).split("\n")
    expect(header).toContain('"AdminRevenue.colReceived"')
    expect(row).toContain('"ABCDEF12"')
    expect(row).toContain('"A""1"')
    expect(row).toContain('"2"')
    expect(row!.endsWith('"50000","30000"')).toBe(true)
    click.mockRestore()
  })
})
