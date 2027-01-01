import { NextRequest } from "next/server"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { createD1StaffMember } from "@/lib/cloudflare/auth"
import { createRealSqliteD1 } from "@/lib/cloudflare/d1-test-harness"
import { createD1Table } from "@/lib/cloudflare/kds-tables-d1"
import { createD1MenuItem } from "@/lib/cloudflare/menu-d1"
import { NOTHING_TO_RECALL_ERROR } from "@/lib/supabase/order-kds"
import { HttpApiError } from "./http-client"
import {
  createApiKdsPreparationAdapter,
  createApiRevenueAdapter,
  createApiTable,
  createApiTableSettlementAdapter,
  fetchApiStaffTables,
  regenerateApiTableQrToken,
  updateApiTable,
} from "./kds-tables-adapter"
import { createApiMenuAdapter } from "./menu-adapter"
import {
  createApiStaffAccount,
  fetchApiStaffMembers,
  fetchCurrentStaffUser,
  loginWithCloudflareAuth,
  logoutCloudflareAuth,
  updateApiStaffMember,
} from "./staff-adapter"
import { createApiGuestTableLookupAdapter, createApiTableSessionAdapter } from "./table-session-adapter"

// Seam: the browser-side HTTP adapters (the ports the UI uses), with global fetch wired straight
// into the real App Router handlers + real SQLite D1. No hand-written responses, so no mock drift.

const state = vi.hoisted(() => ({ db: null as D1Database | null }))
vi.mock("@/lib/cloudflare/env", () => ({
  requireD1Database: async () => ({ db: state.db!, env: { DB: state.db!, AUTH_SESSION_PEPPER: "pep" } }),
  getOptionalCloudflareEnv: async () => (state.db ? { DB: state.db, AUTH_SESSION_PEPPER: "pep" } : null),
}))
vi.mock("@/lib/cloudflare/realtime-notify", () => ({ notifyOpsHub: async () => {} }))

type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, unknown>> }) => Promise<Response>
type Mod = Record<string, Handler>
const table: [RegExp, string[], () => Promise<unknown>][] = [
  [/^\/api\/auth\/login$/, [], () => import("@/app/api/auth/login/route")],
  [/^\/api\/auth\/logout$/, [], () => import("@/app/api/auth/logout/route")],
  [/^\/api\/auth\/me$/, [], () => import("@/app/api/auth/me/route")],
  [/^\/api\/table\/([^/]+)$/, ["qrToken"], () => import("@/app/api/table/[qrToken]/route")],
  [/^\/api\/table\/([^/]+)\/session$/, ["qrToken"], () => import("@/app/api/table/[qrToken]/session/route")],
  [/^\/api\/table\/([^/]+)\/cart$/, ["qrToken"], () => import("@/app/api/table/[qrToken]/cart/route")],
  [/^\/api\/table\/([^/]+)\/round$/, ["qrToken"], () => import("@/app/api/table/[qrToken]/round/route")],
  [/^\/api\/table\/([^/]+)\/abandon$/, ["qrToken"], () => import("@/app/api/table/[qrToken]/abandon/route")],
  [/^\/api\/table\/([^/]+)\/round\/([^/]+)\/cancel$/, ["qrToken", "orderId"], () => import("@/app/api/table/[qrToken]/round/[orderId]/cancel/route")],
  [/^\/api\/table\/([^/]+)\/checkout$/, ["qrToken"], () => import("@/app/api/table/[qrToken]/checkout/route")],
  [/^\/api\/staff\/kds\/orders$/, [], () => import("@/app/api/staff/kds/orders/route")],
  [/^\/api\/staff\/kds\/orders\/([^/]+)\/confirm$/, ["id"], () => import("@/app/api/staff/kds/orders/[id]/confirm/route")],
  [/^\/api\/staff\/kds\/orders\/([^/]+)\/settle$/, ["id"], () => import("@/app/api/staff/kds/orders/[id]/settle/route")],
  [/^\/api\/staff\/kds\/orders\/([^/]+)\/cancel$/, ["id"], () => import("@/app/api/staff/kds/orders/[id]/cancel/route")],
  [/^\/api\/staff\/kds\/items\/([^/]+)$/, ["id"], () => import("@/app/api/staff/kds/items/[id]/route")],
  [/^\/api\/staff\/kds\/serve$/, [], () => import("@/app/api/staff/kds/serve/route")],
  [/^\/api\/staff\/kds\/recall$/, [], () => import("@/app/api/staff/kds/recall/route")],
  [/^\/api\/staff\/tables$/, [], () => import("@/app/api/staff/tables/route")],
  [/^\/api\/staff\/tables\/([^/]+)$/, ["id"], () => import("@/app/api/staff/tables/[id]/route")],
  [/^\/api\/staff\/tables\/([^/]+)\/qr$/, ["id"], () => import("@/app/api/staff/tables/[id]/qr/route")],
  [/^\/api\/staff\/tables\/([^/]+)\/settle$/, ["id"], () => import("@/app/api/staff/tables/[id]/settle/route")],
  [/^\/api\/admin\/revenue$/, [], () => import("@/app/api/admin/revenue/route")],
  [/^\/api\/admin\/staff$/, [], () => import("@/app/api/admin/staff/route")],
  [/^\/api\/admin\/staff\/([^/]+)$/, ["id"], () => import("@/app/api/admin/staff/[id]/route")],
  [/^\/api\/admin\/menu\/categories$/, [], () => import("@/app/api/admin/menu/categories/route")],
  [/^\/api\/admin\/menu\/categories\/([^/]+)$/, ["id"], () => import("@/app/api/admin/menu/categories/[id]/route")],
  [/^\/api\/admin\/menu\/items$/, [], () => import("@/app/api/admin/menu/items/route")],
  [/^\/api\/admin\/menu\/items\/([^/]+)$/, ["id"], () => import("@/app/api/admin/menu/items/[id]/route")],
  [/^\/api\/admin\/menu\/items\/([^/]+)\/links$/, ["id"], () => import("@/app/api/admin/menu/items/[id]/links/route")],
  [/^\/api\/admin\/menu\/modifiers$/, [], () => import("@/app/api/admin/menu/modifiers/route")],
  [/^\/api\/admin\/menu\/modifiers\/([^/]+)$/, ["id"], () => import("@/app/api/admin/menu/modifiers/[id]/route")],
]
const mods = new Map<string, Mod>()

let jar = "" // browser cookie jar for same-origin requests
const requests: { method: string; path: string }[] = []

async function fakeFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(String(input), "https://cafe.test")
  const method = (init.method ?? "GET").toUpperCase()
  requests.push({ method, path: url.pathname })
  for (const [re, names, load] of table) {
    const m = url.pathname.match(re)
    if (!m) continue
    const key = re.source
    if (!mods.has(key)) mods.set(key, (await load()) as Mod)
    const handler = mods.get(key)![method]
    if (!handler) return new Response(null, { status: 405 })
    const params = Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1]!)]))
    const headers = new Headers(init.headers)
    if (jar) headers.set("cookie", jar)
    headers.set("cf-connecting-ip", "198.51.100.1")
    const res = await handler(new NextRequest(url, { method, headers, body: init.body as BodyInit }), {
      params: Promise.resolve(params),
    })
    const setCookie = res.headers.get("set-cookie")
    if (setCookie) {
      const pair = setCookie.split(";")[0]!
      jar = /Max-Age=0/i.test(setCookie) ? "" : pair
    }
    return res
  }
  return new Response(JSON.stringify({ error: "no route" }), { status: 404 })
}

let close: () => void
let token: string
let tableId: string
let itemId: string
const passwords: Record<string, string> = {}

beforeAll(() => {
  vi.stubGlobal("fetch", fakeFetch)
})

beforeEach(async () => {
  const h = createRealSqliteD1()
  state.db = h.db
  close = h.close
  jar = ""
  requests.length = 0
  for (const role of ["staff", "manager", "admin"] as const) {
    passwords[role] = (await createD1StaffMember(h.db, { fullName: `${role} name`, email: `${role}@t.vn`, role }))
      .temporaryPassword
  }
  const t = await createD1Table(h.db, { number: "Z1", locationVi: "", locationEn: "" })
  token = t.qrToken!
  tableId = t.id
  itemId = (
    await createD1MenuItem(h.db, {
      categoryIds: [],
      nameVi: "Bạc xỉu",
      nameEn: "Bac Xiu",
      descriptionVi: "",
      descriptionEn: "",
      basePrice: 35000,
      icon: "coffee",
      isAvailable: true,
      isPopular: false,
      imageUrl: null,
      hasSizeOptions: false,
    })
  ).id
})

afterEach(() => {
  close()
  state.db = null
})

const loginAs = (role: "staff" | "manager" | "admin") => loginWithCloudflareAuth(`${role}@t.vn`, passwords[role]!)

async function guestRound(quantity = 1) {
  const port = createApiTableSessionAdapter()
  await port.addCartItem(token, { menuItemId: itemId, modifierIds: [], quantity })
  return port.placeRound(token)
}

describe("Guest Table lookup port", () => {
  it("returns null for an unknown token and the Table for a known one, then records the scan by token", async () => {
    const port = createApiGuestTableLookupAdapter()
    expect(await port.findByQrToken("unknown-token")).toBeNull()
    const found = await port.findByQrToken(token)
    expect(found).toMatchObject({ id: tableId, number: "Z1" })
    expect(((await port.recordScan(tableId)) as { scanCount: number }).scanCount).toBe(1)
    expect(requests.at(-1)).toEqual({ method: "POST", path: `/api/table/${token}` })
  })
})

describe("TableSessionPort over HTTP", () => {
  it("drives the whole guest flow and exposes server state", async () => {
    const port = createApiTableSessionAdapter()
    await port.addCartItem(token, { menuItemId: itemId, modifierIds: [], note: "ít ngọt", quantity: 2 })
    let s = await port.getSession(token)
    expect(s.cartItems[0]).toMatchObject({ quantity: 2, note: "ít ngọt", unitPrice: 35000, version: 0 })

    await port.updateCartItemQuantity(token, s.cartItems[0]!.id, 1, 0)
    s = await port.getSession(token)
    expect(s.cartItems[0]).toMatchObject({ quantity: 3, version: 1 })

    const r = await port.placeRound(token, "sub-x")
    expect(r.total).toBe(105000)
    expect(await port.placeRound(token, "sub-x")).toEqual(r)
    await port.requestBill(token)
    s = await port.getSession(token)
    expect(s).toMatchObject({ unpaidTotal: 105000, cartItems: [] })
    expect(s.rounds[0]).toMatchObject({ id: r.orderId, paymentMethod: "cash" })
  })

  it("surfaces server error codes as HttpApiError messages the UI maps (stale, not found, empty cart)", async () => {
    const port = createApiTableSessionAdapter()
    await port.addCartItem(token, { menuItemId: itemId, modifierIds: [] })
    const line = (await port.getSession(token)).cartItems[0]!

    const stale = await port.updateCartItemQuantity(token, line.id, 1, 5).catch((e: unknown) => e)
    expect(stale).toBeInstanceOf(HttpApiError)
    expect(stale).toMatchObject({ message: "stale_cart_item", code: "stale_cart_item", status: 409 })

    await port.removeCartItem(token, line.id)
    await expect(port.removeCartItem(token, line.id)).rejects.toMatchObject({ message: "cart_item_not_found", status: 404 })
    await expect(port.placeRound(token)).rejects.toMatchObject({ message: "empty_cart", status: 400 })
    await expect(port.getSession("bad-token")).rejects.toMatchObject({ message: "table_not_found" })
  })

  it("cancelRoundItem / cancelRound reach the guest cancel route and the UI sees the new totals", async () => {
    const port = createApiTableSessionAdapter()
    await port.addCartItem(token, { menuItemId: itemId, modifierIds: [] })
    await port.addCartItem(token, { menuItemId: itemId, modifierIds: [], note: "ít đá" })
    const r = await port.placeRound(token, "sub-c")
    const lines = (await port.getSession(token)).rounds[0]!.items

    await port.cancelRoundItem!(token, r.orderId, lines[0]!.id!)
    expect(requests.at(-1)).toEqual({ method: "POST", path: `/api/table/${token}/round/${r.orderId}/cancel` })
    let s = await port.getSession(token)
    expect(s.rounds[0]).toMatchObject({ total: 35000, items: [expect.objectContaining({ note: "ít đá" })] })
    expect(s.unpaidTotal).toBe(35000)

    const keep = await guestRound()
    await port.cancelRound!(token, r.orderId)
    s = await port.getSession(token)
    expect(s.rounds.find((x) => x.id === r.orderId)!.status).toBe("cancelled")
    expect(s.unpaidTotal).toBe(keep.total)
  })

  it("a cancel after the counter confirmed rejects with the order_already_in_preparation message the hook maps", async () => {
    const port = createApiTableSessionAdapter()
    const r = await guestRound()
    await loginAs("staff")
    await createApiKdsPreparationAdapter().confirmOrder!(r.orderId)
    await expect(port.cancelRound!(token, r.orderId)).rejects.toMatchObject({
      message: "order_already_in_preparation",
      status: 409,
    })
  })

  it("adding the same Menu Item twice merges into one Draft Cart line", async () => {
    const port = createApiTableSessionAdapter()
    await port.addCartItem(token, { menuItemId: itemId, modifierIds: [] })
    await port.addCartItem(token, { menuItemId: itemId, modifierIds: [] })
    expect((await port.getSession(token)).cartItems).toHaveLength(1)
  })

  it("abandons a draft-only session", async () => {
    const port = createApiTableSessionAdapter()
    await port.addCartItem(token, { menuItemId: itemId, modifierIds: [] })
    expect(await port.abandonSession(token)).toBe(true)
    expect((await port.getSession(token)).hasSession).toBe(false)
  })
})

describe("Staff auth adapter", () => {
  it("logs in, reads the current user, and logs out", async () => {
    expect(await fetchCurrentStaffUser()).toBeNull()
    const { user } = await loginAs("staff")
    expect(user).toMatchObject({ email: "staff@t.vn", role: "staff" })
    expect(await fetchCurrentStaffUser()).toMatchObject({ email: "staff@t.vn", isActive: true })
    await logoutCloudflareAuth()
    expect(await fetchCurrentStaffUser()).toBeNull()
  })

  it("reports invalid credentials as an HttpApiError", async () => {
    await expect(loginWithCloudflareAuth("staff@t.vn", "wrong-pass")).rejects.toMatchObject({
      status: 401,
      code: "invalid_credentials",
    })
  })

  it("lets an admin create, list and disable staff", async () => {
    await loginAs("admin")
    const created = await createApiStaffAccount({ fullName: "Vy", email: "vy@t.vn", role: "staff" })
    expect(created.temporaryPassword.length).toBeGreaterThanOrEqual(12)
    const list = await fetchApiStaffMembers()
    const vy = list.find((m) => m.email === "vy@t.vn")!
    expect(vy).toMatchObject({ role: "staff", isActive: true })
    await updateApiStaffMember(vy.id, { fullName: "Vy", role: "staff", isActive: false })
    expect((await fetchApiStaffMembers()).find((m) => m.id === vy.id)!.isActive).toBe(false)
  })

  it("is refused for non-admins", async () => {
    await loginAs("manager")
    await expect(fetchApiStaffMembers()).rejects.toMatchObject({ status: 403 })
  })
})

describe("KDS & Table Settlement ports over HTTP", () => {
  it("moves a ticket through the kitchen and settles it, exactly as the KDS view calls them", async () => {
    const r = await guestRound(2)
    await loginAs("staff")
    const kds = createApiKdsPreparationAdapter()
    const settle = createApiTableSettlementAdapter()

    const snap = await kds.getKdsSnapshot!()
    expect(snap.kitchenOrders.map((o) => o.id)).toEqual([r.orderId])
    await kds.confirmOrder!(r.orderId)
    const [ticket] = await kds.getKitchenOrders()
    expect(ticket!.status).toBe("preparing")
    await kds.updateItemStatus(ticket!.items[0]!.id, "ready")
    await kds.markOrdersServed([r.orderId])

    // kitchen-display.tsx shows a dedicated message when error.message === "insufficient_amount_received".
    await expect(settle.settleOrder({ ...ticket!, status: "served" }, "cash", 1)).rejects.toMatchObject({
      message: "insufficient_amount_received",
    })
    await settle.settleOrder({ ...ticket!, status: "served" }, "qr")
    expect(await kds.getKitchenOrders()).toEqual([])

    await loginAs("manager")
    const rev = await createApiRevenueAdapter().getRevenueSnapshot!(
      new Date(Date.now() - 3.6e6).toISOString(),
      new Date(Date.now() + 3.6e6).toISOString()
    )
    expect(rev.orders[0]).toMatchObject({ id: r.orderId, paymentMethod: "qr", total: 70000 })
    expect(rev.cancelledOrders).toEqual([])
  })

  it("merges several Rounds into one bill with settleOrders", async () => {
    const r1 = await guestRound(1)
    const r2 = await guestRound(1)
    await loginAs("staff")
    const settle = createApiTableSettlementAdapter()
    await settle.serveOrders([r1.orderId, r2.orderId])
    const kds = createApiKdsPreparationAdapter()
    const tickets = await kds.getKitchenOrders()
    await settle.settleOrders!(tickets.map((t) => ({ ...t, status: "served" })), "cash", 100000)
    expect(await kds.getKitchenOrders()).toEqual([])

    await loginAs("manager")
    const paid = await createApiRevenueAdapter().getPaidOrders(
      new Date(Date.now() - 3.6e6).toISOString(),
      new Date(Date.now() + 3.6e6).toISOString()
    )
    expect(paid).toHaveLength(1)
    expect(paid[0]).toMatchObject({ id: r1.orderId, total: 70000, amountReceived: 100000 })
    expect(paid.map((o) => o.id)).not.toContain(r2.orderId)
  })

  it("keeps revenue out of reach for staff", async () => {
    await loginAs("staff")
    await expect(createApiRevenueAdapter().getPaidOrders("2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z")).rejects.toMatchObject({
      status: 403,
    })
  })

  it("skips the HTTP call entirely for empty serve/settle lists", async () => {
    await loginAs("staff")
    const before = requests.length
    await createApiKdsPreparationAdapter().markOrdersServed([])
    await createApiTableSettlementAdapter().serveOrders([])
    await createApiTableSettlementAdapter().settleOrders!([])
    expect(requests.length).toBe(before)
  })

  it("settles a whole Table and reports the count, honouring amount received", async () => {
    await guestRound(1)
    await guestRound(1)
    await loginAs("staff")
    const settle = createApiTableSettlementAdapter()
    await expect(settle.settleTable(tableId, "cash", 69999)).rejects.toMatchObject({
      message: "insufficient_amount_received",
    })
    expect(await settle.settleTable(tableId, "cash", 70000)).toBe(2)
  })

  it("cancels with a reason and reports the server's guard codes", async () => {
    const r = await guestRound()
    await loginAs("staff")
    const kds = createApiKdsPreparationAdapter()
    await expect(kds.cancelOrder!(r.orderId, "x")).rejects.toMatchObject({ message: "cancel_reason_required" })
    await kds.cancelOrder!(r.orderId, "Khách về")
    expect(await kds.getKitchenOrders()).toEqual([])
    await expect(kds.cancelOrder!(r.orderId, "Khách về")).rejects.toMatchObject({ message: "already_cancelled" })
  })

  it("recall rejects with the NOTHING_TO_RECALL_ERROR message the KDS view checks", async () => {
    await loginAs("staff")
    await expect(createApiKdsPreparationAdapter().recallLastCompletedOrder()).rejects.toMatchObject({
      message: NOTHING_TO_RECALL_ERROR,
    })
  })

  it("manages Tables: create, list, rename, rotate QR", async () => {
    await loginAs("staff")
    const t = await createApiTable({ number: "Z2", locationVi: "Lầu", locationEn: "Upstairs" })
    expect(t.qrToken).toMatch(/^[0-9a-f]{32}$/)
    const { tables } = await fetchApiStaffTables()
    expect(tables.map((x) => x.number)).toEqual(expect.arrayContaining(["Z1", "Z2"]))
    expect((await updateApiTable(t.id, { number: "Z3" })).number).toBe("Z3")
    const rotated = await regenerateApiTableQrToken(t.id)
    expect(rotated.qrToken).not.toBe(t.qrToken)
    expect(await createApiGuestTableLookupAdapter().findByQrToken(t.qrToken!)).toBeNull()
  })
})

describe("MenuPort over HTTP", () => {
  it("creates and then edits a Menu Item with categories, modifier groups and sizes in one save", async () => {
    await loginAs("manager")
    const port = createApiMenuAdapter()
    const cat = await port.createCategory({ nameVi: "Trà", nameEn: "Tea", sortOrder: 3 })
    const group = await port.createModifierGroup({ nameVi: "Thêm thạch", nameEn: "Jelly", priceDelta: 5000 })
    const base = {
      categoryIds: [cat.id],
      nameVi: "Trà đào",
      nameEn: "Peach Tea",
      descriptionVi: "",
      descriptionEn: "",
      basePrice: 40000,
      icon: "cup-soda" as const,
      isAvailable: true,
      isPopular: false,
      imageUrl: null,
      hasSizeOptions: true,
    }
    const created = await port.saveMenuItem({
      editingId: null,
      item: base,
      extraGroupIds: [group.id],
      sizes: [{ name: "L", priceDelta: 6000 }],
    })
    expect(created).toMatchObject({
      nameEn: "Peach Tea",
      categoryIds: [cat.id],
      modifierGroups: [expect.objectContaining({ id: group.id })],
      sizes: [expect.objectContaining({ name: "L", priceDelta: 6000 })],
    })

    const edited = await port.saveMenuItem({
      editingId: created.id,
      item: { ...base, basePrice: 42000, categoryIds: [] },
      extraGroupIds: [],
      sizes: [],
    })
    expect(edited).toMatchObject({ id: created.id, basePrice: 42000, categoryIds: [], modifierGroups: [], sizes: [] })
    expect(await port.getMenuItemById("ghost")).toBeNull()
    expect((await port.getMenuItems()).map((i) => i.id)).toContain(created.id)
  })

  it("reports validation and in-use errors from the server", async () => {
    await loginAs("manager")
    const port = createApiMenuAdapter()
    await expect(port.createCategory({ nameVi: "", nameEn: "", sortOrder: 0 })).rejects.toMatchObject({ status: 400 })
    const cat = await port.createCategory({ nameVi: "A", nameEn: "A", sortOrder: 0 })
    await port.setItemCategories(itemId, [cat.id])
    await expect(port.deleteCategory(cat.id)).rejects.toMatchObject({ status: 409, code: "category_in_use" })
    await port.setItemCategories(itemId, [])
    await port.deleteCategory(cat.id)
    expect((await port.getCategories()).map((c) => c.id)).not.toContain(cat.id)
  })

  it("is refused for staff", async () => {
    await loginAs("staff")
    await expect(createApiMenuAdapter().getMenuItems()).rejects.toMatchObject({ status: 403 })
  })
})
