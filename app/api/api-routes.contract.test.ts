import { NextRequest } from "next/server"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { CF_SESSION_COOKIE_NAME, authenticateStaff, createD1StaffMember } from "@/lib/cloudflare/auth"
import { createRealSqliteD1 } from "@/lib/cloudflare/d1-test-harness"
import { createD1Table } from "@/lib/cloudflare/kds-tables-d1"
import { createD1MenuItem } from "@/lib/cloudflare/menu-d1"

// Seam: every exported App Router handler under app/api, called like Next.js calls it,
// with a real SQLite D1, real staff sessions (cookie), and only the Worker bindings faked.

const state = vi.hoisted(() => ({
  db: null as D1Database | null,
  bucket: undefined as R2Bucket | undefined,
  events: [] as { topic: string; type: string }[],
}))

vi.mock("@/lib/cloudflare/env", () => ({
  requireD1Database: async () => {
    if (!state.db) throw new Error("no db")
    return { db: state.db, env: { DB: state.db, AUTH_SESSION_PEPPER: "pep", MENU_MEDIA_BUCKET: state.bucket } }
  },
  getOptionalCloudflareEnv: async () =>
    state.db ? { DB: state.db, AUTH_SESSION_PEPPER: "pep", MENU_MEDIA_BUCKET: state.bucket } : null,
}))
vi.mock("@/lib/cloudflare/realtime-notify", () => ({
  notifyOpsHub: async (e: { topic: string; type: string }) => {
    state.events.push(e)
  },
}))

type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, unknown>> }) => Promise<Response>
type Routes = Record<string, Record<string, Handler>>
const routes: Routes = {}

beforeAll(async () => {
  const load = async (name: string, mod: Promise<Record<string, unknown>>) => {
    routes[name] = (await mod) as Record<string, Handler>
  }
  await Promise.all([
    load("login", import("./auth/login/route")),
    load("logout", import("./auth/logout/route")),
    load("me", import("./auth/me/route")),
    load("menu", import("./menu/route")),
    load("settings", import("./settings/route")),
    load("media", import("./media/[...key]/route")),
    load("table", import("./table/[qrToken]/route")),
    load("session", import("./table/[qrToken]/session/route")),
    load("cart", import("./table/[qrToken]/cart/route")),
    load("round", import("./table/[qrToken]/round/route")),
    load("checkout", import("./table/[qrToken]/checkout/route")),
    load("abandon", import("./table/[qrToken]/abandon/route")),
    load("roundCancel", import("./table/[qrToken]/round/[orderId]/cancel/route")),
    load("kdsOrders", import("./staff/kds/orders/route")),
    load("kdsConfirm", import("./staff/kds/orders/[id]/confirm/route")),
    load("kdsSettle", import("./staff/kds/orders/[id]/settle/route")),
    load("kdsCancel", import("./staff/kds/orders/[id]/cancel/route")),
    load("kdsItem", import("./staff/kds/items/[id]/route")),
    load("kdsServe", import("./staff/kds/serve/route")),
    load("kdsRecall", import("./staff/kds/recall/route")),
    load("tables", import("./staff/tables/route")),
    load("tableById", import("./staff/tables/[id]/route")),
    load("tableQr", import("./staff/tables/[id]/qr/route")),
    load("tableSettle", import("./staff/tables/[id]/settle/route")),
    load("revenue", import("./admin/revenue/route")),
    load("adminSettings", import("./admin/settings/route")),
    load("staff", import("./admin/staff/route")),
    load("staffById", import("./admin/staff/[id]/route")),
    load("categories", import("./admin/menu/categories/route")),
    load("categoryById", import("./admin/menu/categories/[id]/route")),
    load("items", import("./admin/menu/items/route")),
    load("itemById", import("./admin/menu/items/[id]/route")),
    load("modifiers", import("./admin/menu/modifiers/route")),
    load("modifierById", import("./admin/menu/modifiers/[id]/route")),
    load("upload", import("./admin/menu/upload/route")),
  ])
})

let close: () => void
const cookies: Record<"staff" | "manager" | "admin", string> = { staff: "", manager: "", admin: "" }
const ids: Record<"staff" | "manager" | "admin", string> = { staff: "", manager: "", admin: "" }
let token: string
let tableId: string
let itemId: string

async function signIn(role: "staff" | "manager" | "admin") {
  const email = `${role}@test.vn`
  const created = await createD1StaffMember(state.db!, { fullName: `${role} name`, email, role })
  const { token: t } = await authenticateStaff(state.db!, email, created.temporaryPassword, { sessionPepper: "pep" })
  cookies[role] = `${CF_SESSION_COOKIE_NAME}=${t}`
  ids[role] = created.userId
  return created
}

beforeEach(async () => {
  const h = createRealSqliteD1()
  state.db = h.db
  state.bucket = undefined
  state.events = []
  close = h.close
  await Promise.all([signIn("staff"), signIn("manager"), signIn("admin")])
  const t = await createD1Table(h.db, { number: "R1", locationVi: "", locationEn: "" })
  token = t.qrToken!
  tableId = t.id
  itemId = (
    await createD1MenuItem(h.db, {
      categoryIds: [],
      nameVi: "Cà phê",
      nameEn: "Coffee",
      descriptionVi: "",
      descriptionEn: "",
      basePrice: 30000,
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

type CallOpts = { body?: unknown; as?: keyof typeof cookies; params?: Record<string, unknown>; ip?: string; query?: string; raw?: BodyInit }
async function call(route: string, method: string, opts: CallOpts = {}) {
  const headers: Record<string, string> = { "cf-connecting-ip": opts.ip ?? "198.51.100.7" }
  if (opts.as) headers.cookie = cookies[opts.as]
  let body: BodyInit | undefined = opts.raw
  if (opts.body !== undefined) {
    body = JSON.stringify(opts.body)
    headers["content-type"] = "application/json"
  }
  const req = new NextRequest(`https://cafe.test/api/x${opts.query ?? ""}`, { method, headers, body })
  const res = await routes[route]![method]!(req, { params: Promise.resolve(opts.params ?? {}) })
  const text = await res.text()
  let json: unknown = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = text
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test helper reads arbitrary route JSON
  return { status: res.status, headers: res.headers, json: json as Record<string, any> }
}
const guest = (route: string, method: string, opts: CallOpts = {}) =>
  call(route, method, { ...opts, params: { qrToken: token, ...opts.params } })

async function placeRound(quantity = 1) {
  await guest("cart", "POST", { body: { menuItemId: itemId, quantity } })
  return (await guest("round", "POST", { body: { submissionId: crypto.randomUUID() } })).json as {
    orderId: string
    total: number
  }
}

describe("Guest self-cancel route (POST /api/table/[qrToken]/round/[orderId]/cancel)", () => {
  const cancel = (orderId: string, body?: unknown, ip?: string) =>
    guest("roundCancel", "POST", { params: { orderId }, body, ip })
  async function placeTwoLineRound() {
    await guest("cart", "POST", { body: { menuItemId: itemId } })
    await guest("cart", "POST", { body: { menuItemId: itemId, note: "ít đá" } })
    const r = (await guest("round", "POST", { body: { submissionId: crypto.randomUUID() } })).json as { orderId: string }
    const session = (await guest("session", "GET")).json as { rounds: { id: string; items: { id: string }[] }[] }
    return { orderId: r.orderId, lineIds: session.rounds.find((x) => x.id === r.orderId)!.items.map((i) => i.id) }
  }

  it("with no body cancels the whole Round, no-store, and notifies order.cancelled", async () => {
    const r = await placeRound()
    state.events = []
    const res = await cancel(r.orderId)
    expect(res).toMatchObject({ status: 200, json: { ok: true, orderId: r.orderId, cancelledRound: true, remainingTotal: 0 } })
    expect(res.headers.get("cache-control")).toContain("no-store")
    expect(state.events).toEqual([{ topic: "all", type: "order.cancelled" }])
    const kds = (await call("kdsOrders", "GET", { as: "staff" })).json
    expect(JSON.stringify(kds)).not.toContain(r.orderId)
  })

  it("with itemId removes one line, returns the new total and notifies order.updated", async () => {
    const { orderId, lineIds } = await placeTwoLineRound()
    state.events = []
    const res = await cancel(orderId, { itemId: lineIds[0] })
    expect(res.json).toEqual({ ok: true, orderId, cancelledRound: false, remainingTotal: 30000 })
    expect(state.events).toEqual([{ topic: "all", type: "order.updated" }])
  })

  it.each([[{ itemId: "   " }], [{ itemId: 42 }], [null]])("treats a blank / non-string itemId (%j) as a whole-Round cancel", async (body) => {
    const { orderId } = await placeTwoLineRound()
    expect((await cancel(orderId, body)).json).toMatchObject({ cancelledRound: true })
  })

  it("is 409 order_already_in_preparation once staff confirmed, and staff confirm after a guest cancel is 409 order_already_cancelled", async () => {
    const a = await placeRound()
    await call("kdsConfirm", "POST", { as: "staff", params: { id: a.orderId } })
    expect(await cancel(a.orderId)).toMatchObject({ status: 409, json: { code: "order_already_in_preparation" } })

    const b = await placeRound()
    await cancel(b.orderId)
    expect(await call("kdsConfirm", "POST", { as: "staff", params: { id: b.orderId } })).toMatchObject({
      status: 409,
      json: { code: "order_already_cancelled" },
    })
  })

  it("404s for an unknown QR token and for another Table's Round", async () => {
    const r = await placeRound()
    expect((await call("roundCancel", "POST", { params: { qrToken: "nope", orderId: r.orderId } })).status).toBe(404)
    const other = await createD1Table(state.db!, { number: "R2", locationVi: "", locationEn: "" })
    await call("cart", "POST", { params: { qrToken: other.qrToken }, body: { menuItemId: itemId } })
    expect(await call("roundCancel", "POST", { params: { qrToken: other.qrToken, orderId: r.orderId } })).toMatchObject({
      status: 404,
      json: { code: "order_not_found" },
    })
  })

  it("rate-limits at 10 per minute per IP + Table with its own message, other IPs unaffected", async () => {
    for (let i = 0; i < 10; i++) expect((await cancel("missing", undefined, "203.0.113.50")).status).toBe(404)
    const limited = await cancel("missing", undefined, "203.0.113.50")
    expect(limited).toMatchObject({ status: 429, json: { error: "Too many cancellation attempts. Please wait a moment." } })
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0)
    expect((await cancel("missing", undefined, "203.0.113.51")).status).toBe(404)
    // the cart scope has its own bucket
    expect((await guest("cart", "POST", { body: { menuItemId: itemId }, ip: "203.0.113.50" })).status).toBe(201)
  })
})

describe("Staff authentication routes", () => {
  it("logs in with an httpOnly session cookie, resolves /me, and logout revokes it", async () => {
    const created = await createD1StaffMember(state.db!, { fullName: "Hoa", email: "hoa@test.vn", role: "staff" })
    const login = await routes.login!.POST!(
      new NextRequest("https://cafe.test/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: " HOA@test.vn ", password: created.temporaryPassword }),
      }),
      { params: Promise.resolve({}) }
    )
    expect(login.status).toBe(200)
    expect(login.headers.get("cache-control")).toBe("no-store")
    const setCookie = login.headers.get("set-cookie")!
    expect(setCookie).toContain(`${CF_SESSION_COOKIE_NAME}=`)
    expect(setCookie.toLowerCase()).toContain("httponly")
    expect(((await login.json()) as { user: { role: string } }).user.role).toBe("staff")

    const cookie = setCookie.split(";")[0]!
    const meReq = () => new NextRequest("https://cafe.test/api/auth/me", { headers: { cookie } })
    const me = await routes.me!.GET!(meReq(), { params: Promise.resolve({}) })
    expect(((await me.json()) as { user: { email: string } }).user.email).toBe("hoa@test.vn")

    const out = await routes.logout!.POST!(
      new NextRequest("https://cafe.test/api/auth/logout", { method: "POST", headers: { cookie } }),
      { params: Promise.resolve({}) }
    )
    expect(out.headers.get("set-cookie")).toMatch(/Max-Age=0/i)
    const after = await routes.me!.GET!(meReq(), { params: Promise.resolve({}) })
    expect(await after.json()).toEqual({ user: null })
  })

  it("rejects a wrong password with 401 and a missing body with 400, never 500", async () => {
    expect((await call("login", "POST", { body: { email: "staff@test.vn", password: "nope-nope" } })).json).toMatchObject({
      code: "invalid_credentials",
    })
    expect((await call("login", "POST", { body: { email: "staff@test.vn", password: "nope-nope" } })).status).toBe(401)
    expect((await call("login", "POST", { raw: "not json" })).status).toBe(400)
  })

  it("/me returns no user without a cookie or with a forged one", async () => {
    expect((await call("me", "GET")).json).toEqual({ user: null })
    const forged = await routes.me!.GET!(
      new NextRequest("https://cafe.test/api/auth/me", { headers: { cookie: `${CF_SESSION_COOKIE_NAME}=forged` } }),
      { params: Promise.resolve({}) }
    )
    expect(await forged.json()).toEqual({ user: null })
  })
})

describe("Role gates on every staff/admin route", () => {
  const staffRoutes: [string, string][] = [
    ["kdsOrders", "GET"],
    ["kdsConfirm", "POST"],
    ["kdsSettle", "POST"],
    ["kdsCancel", "POST"],
    ["kdsItem", "PATCH"],
    ["kdsServe", "POST"],
    ["kdsRecall", "POST"],
    ["tables", "GET"],
    ["tables", "POST"],
    ["tableById", "PATCH"],
    ["tableQr", "POST"],
    ["tableSettle", "POST"],
  ]
  const managerRoutes: [string, string][] = [
    ["revenue", "GET"],
    ["categories", "GET"],
    ["categories", "POST"],
    ["categoryById", "PATCH"],
    ["categoryById", "DELETE"],
    ["items", "GET"],
    ["items", "POST"],
    ["itemById", "GET"],
    ["itemById", "PATCH"],
    ["itemById", "DELETE"],
    ["modifiers", "GET"],
    ["modifiers", "POST"],
    ["modifierById", "PATCH"],
    ["upload", "POST"],
  ]
  const adminRoutes: [string, string][] = [
    ["adminSettings", "PATCH"],
    ["staff", "GET"],
    ["staff", "POST"],
    ["staffById", "PATCH"],
  ]
  const all = [...staffRoutes, ...managerRoutes, ...adminRoutes]

  it.each(all)("%s %s returns 401 without a session", async (route, method) => {
    const res = await call(route, method, { params: { id: "x" } })
    expect(res.status).toBe(401)
    expect(res.headers.get("cache-control")).toBe("no-store")
  })

  it.each([...managerRoutes, ...adminRoutes])("%s %s returns 403 for staff", async (route, method) => {
    expect((await call(route, method, { as: "staff", params: { id: "x" } })).status).toBe(403)
  })

  it.each(adminRoutes)("%s %s returns 403 for a manager", async (route, method) => {
    expect((await call(route, method, { as: "manager", params: { id: "x" } })).status).toBe(403)
  })

  it.each(all)("%s %s lets an admin through the gate", async (route, method) => {
    expect([401, 403]).not.toContain((await call(route, method, { as: "admin", params: { id: "x" } })).status)
  })

  it("a disabled staff member is locked out immediately", async () => {
    await call("staffById", "PATCH", {
      as: "admin",
      params: { id: ids.staff },
      body: { fullName: "staff name", role: "staff", isActive: false },
    })
    expect([401, 403]).toContain((await call("kdsOrders", "GET", { as: "staff" })).status)
  })
})

describe("Guest QR routes", () => {
  it("scanning counts the scan without leaking the qrToken, and an unknown token is 404", async () => {
    const res = await guest("table", "POST")
    expect(res.status).toBe(200)
    expect(res.json.table).toMatchObject({ id: tableId, number: "R1", scanCount: 1 })
    expect(JSON.stringify(res.json)).not.toContain(token)
    const bad = await call("table", "POST", { params: { qrToken: "unknown" } })
    expect(bad).toMatchObject({ status: 404, json: { code: "table_not_found" } })
    expect((await call("table", "GET", { params: { qrToken: "unknown" } })).status).toBe(404)
  })

  it("runs cart -> Round -> Bill Request over HTTP with no-store responses", async () => {
    const added = await guest("cart", "POST", { body: { menuItemId: itemId, quantity: 2, note: " ít đá " } })
    expect(added.status).toBe(201)
    const cartItemId = added.json.id as string

    const patched = await guest("cart", "PATCH", { body: { cartItemId, delta: 1, expectedVersion: 0 } })
    expect(patched.json).toEqual({ quantity: 3, version: 1 })
    const stale = await guest("cart", "PATCH", { body: { cartItemId, delta: 1, expectedVersion: 0 } })
    expect(stale).toMatchObject({ status: 409, json: { code: "stale_cart_item" } })

    const session = await guest("session", "GET")
    expect(session.headers.get("cache-control")).toBe("no-store")
    expect(session.json.cartItems[0]).toMatchObject({ quantity: 3, note: "ít đá", unitPrice: 30000 })

    const r = await guest("round", "POST", { body: { submissionId: "s-1" } })
    expect(r).toMatchObject({ status: 201, json: { total: 90000 } })
    expect((await guest("round", "POST", { body: { submissionId: "s-1" } })).json).toEqual(r.json)

    const bill = await guest("checkout", "POST")
    expect(bill.json).toMatchObject({ chargeTotal: 90000, orderIds: [r.json.orderId] })
    expect(state.events.map((e) => e.type)).toEqual(
      expect.arrayContaining(["cart.item_added", "round.placed", "bill.requested"])
    )
  })

  it("ignores wrongly-typed body fields instead of trusting them", async () => {
    const res = await guest("cart", "POST", {
      body: { menuItemId: itemId, quantity: "50", modifierIds: "x", sizeId: 7, note: 9, unitPrice: 1 },
    })
    expect(res.status).toBe(201)
    expect((await guest("session", "GET")).json.cartItems[0]).toMatchObject({
      quantity: 1,
      modifierIds: [],
      sizeId: null,
      note: null,
      unitPrice: 30000,
    })
    expect((await guest("cart", "POST", { raw: "{oops" })).json).toMatchObject({ code: "menu_item_unavailable" })
  })

  it("removes a line by query parameter and refuses another Table's line", async () => {
    const other = await createD1Table(state.db!, { number: "R2", locationVi: "", locationEn: "" })
    const { json } = await guest("cart", "POST", { body: { menuItemId: itemId } })
    const foreign = await call("cart", "DELETE", { params: { qrToken: other.qrToken }, query: `?cartItemId=${json.id}` })
    expect(foreign).toMatchObject({ status: 404, json: { code: "cart_item_not_found" } })
    expect((await guest("cart", "DELETE", { query: `?cartItemId=${json.id}` })).json).toEqual({ ok: true })
  })

  it("abandons a draft-only session and reports false afterwards", async () => {
    await guest("cart", "POST", { body: { menuItemId: itemId } })
    expect((await guest("abandon", "POST")).json).toEqual({ abandoned: true })
    expect((await guest("abandon", "POST")).json).toEqual({ abandoned: false })
  })

  it("rate-limits QR scans per IP + Table with 429 and Retry-After, without affecting other IPs", async () => {
    for (let i = 0; i < 30; i++) expect((await guest("table", "POST", { ip: "203.0.113.9" })).status).toBe(200)
    const limited = await guest("table", "POST", { ip: "203.0.113.9" })
    expect(limited.status).toBe(429)
    expect(limited.json.code).toBe("rate_limited")
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0)
    expect((await guest("table", "POST", { ip: "203.0.113.10" })).status).toBe(200)
  })

  it("rate-limits cart updates at 60 per minute with the cart-specific message", async () => {
    const { json } = await guest("cart", "POST", { body: { menuItemId: itemId } })
    for (let i = 0; i < 59; i++) {
      expect((await guest("cart", "PATCH", { body: { cartItemId: json.id, delta: 1 } })).status).toBe(200)
    }
    const limited = await guest("cart", "PATCH", { body: { cartItemId: json.id, delta: 1 } })
    expect(limited).toMatchObject({ status: 429, json: { error: "Too many cart updates. Please wait a moment." } })
  })
})

describe("KDS & Table Settlement routes", () => {
  it("lists, confirms, advances, serves and settles a KDS Ticket with the signed-in staff recorded", async () => {
    const r = await placeRound(2)
    const list = await call("kdsOrders", "GET", { as: "staff" })
    expect(list.json.kitchenOrders.map((o: { id: string }) => o.id)).toEqual([r.orderId])
    const itemId0 = list.json.kitchenOrders[0].items[0].id

    expect((await call("kdsConfirm", "POST", { as: "staff", params: { id: r.orderId } })).json).toEqual({ ok: true })
    expect((await call("kdsItem", "PATCH", { as: "staff", params: { id: itemId0 }, body: { status: "cooked" } })).status).toBe(400)
    await call("kdsItem", "PATCH", { as: "staff", params: { id: itemId0 }, body: { status: "ready" } })
    await call("kdsServe", "POST", { as: "staff", body: { orderIds: [r.orderId, 42] } })

    const short = await call("kdsSettle", "POST", {
      as: "staff",
      params: { id: r.orderId },
      body: { method: "cash", amountReceived: 1000 },
    })
    expect(short).toMatchObject({ status: 400, json: { code: "insufficient_amount_received" } })

    const paid = await call("kdsSettle", "POST", {
      as: "staff",
      params: { id: r.orderId },
      body: { method: "qr", amountReceived: 60000 },
    })
    expect(paid.json).toEqual({ ok: true, primaryOrderId: r.orderId, settledCount: 1 })
    expect((await call("kdsOrders", "GET", { as: "staff" })).json.kitchenOrders).toEqual([])

    const { from, to } = { from: new Date(Date.now() - 3.6e6).toISOString(), to: new Date(Date.now() + 3.6e6).toISOString() }
    const rev = await call("revenue", "GET", { as: "manager", query: `?from=${from}&to=${to}` })
    expect(rev.json.orders[0]).toMatchObject({ id: r.orderId, paymentMethod: "qr", paidByName: "staff name", paidBy: ids.staff })
  })

  it("merges Rounds passed in mergeOrderIds into one paid bill", async () => {
    const r1 = await placeRound(1)
    const r2 = await placeRound(2)
    await call("kdsServe", "POST", { as: "staff", body: { orderIds: [r1.orderId, r2.orderId] } })
    const res = await call("kdsSettle", "POST", {
      as: "staff",
      params: { id: r2.orderId },
      body: { method: "cash", mergeOrderIds: [r1.orderId, "", 5] },
    })
    expect(res.json).toEqual({ ok: true, primaryOrderId: r1.orderId, settledCount: 2 })
  })

  it("cancels with the reason and the signed-in name; staff cannot cancel a served order but a manager can", async () => {
    const r = await placeRound()
    expect((await call("kdsCancel", "POST", { as: "staff", params: { id: r.orderId }, body: {} })).json).toMatchObject({
      code: "cancel_reason_required",
    })
    await call("kdsServe", "POST", { as: "staff", body: { orderIds: [r.orderId] } })
    expect(
      (await call("kdsCancel", "POST", { as: "staff", params: { id: r.orderId }, body: { reason: "Đổ món" } })).status
    ).toBe(403)
    const ok = await call("kdsCancel", "POST", { as: "manager", params: { id: r.orderId }, body: { reason: "Đổ món" } })
    expect(ok.json).toMatchObject({ ok: true, orderId: r.orderId, priorStatus: "served" })

    const range = `?from=${new Date(Date.now() - 3.6e6).toISOString()}&to=${new Date(Date.now() + 3.6e6).toISOString()}`
    const rev = await call("revenue", "GET", { as: "admin", query: range })
    expect(rev.json.cancelledOrders[0]).toMatchObject({ cancelledByName: "manager name", cancelReason: "Đổ món" })
  })

  it("recall reports 404 nothing_to_recall when there is nothing to recall", async () => {
    expect((await call("kdsRecall", "POST", { as: "staff" })).status).toBe(404)
  })

  it("settles a whole Table and reports how many Rounds were paid", async () => {
    await placeRound(1)
    await placeRound(1)
    expect((await call("tableSettle", "POST", { as: "staff", params: { id: tableId }, body: {} })).json).toEqual({
      settledCount: 2,
    })
    expect((await call("tableSettle", "POST", { as: "staff", params: { id: tableId }, body: {} })).json).toEqual({
      settledCount: 0,
    })
  })

  it("creates, lists, renames a Table and rotating its QR code locks out the old code", async () => {
    const created = await call("tables", "POST", { as: "staff", body: { number: "R9", locationVi: "Sân" } })
    expect(created.status).toBe(201)
    expect((await call("tables", "POST", { as: "staff", body: { number: 9 } })).json).toMatchObject({ code: "invalid_input" })

    await guest("cart", "POST", { body: { menuItemId: itemId } })
    const list = await call("tables", "GET", { as: "staff" })
    expect(list.json.tables.map((t: { number: string }) => t.number)).toEqual(expect.arrayContaining(["R1", "R9"]))
    expect(list.json.activeSessionTableIds).toEqual([tableId])

    const renamed = await call("tableById", "PATCH", { as: "staff", params: { id: tableId }, body: { locationEn: "Yard" } })
    expect(renamed.json.table).toMatchObject({ number: "R1", locationEn: "Yard" })

    const rotated = await call("tableQr", "POST", { as: "staff", params: { id: tableId } })
    expect(rotated.json.table.qrToken).not.toBe(token)
    expect((await guest("session", "GET")).status).toBe(404)
    expect((await call("session", "GET", { params: { qrToken: rotated.json.table.qrToken } })).json.cartItems).toHaveLength(1)
  })
})

describe("Admin routes", () => {
  it("revenue requires a valid from/to range", async () => {
    expect((await call("revenue", "GET", { as: "manager" })).json).toMatchObject({ code: "invalid_range" })
  })

  it("only an admin updates shop settings, and the public settings endpoint reflects it with a public cache", async () => {
    const body = { shopName: "Pha Din 2", address: "A", phone: "1", openingHours: "7-22" }
    expect((await call("adminSettings", "PATCH", { as: "manager", body })).status).toBe(403)
    expect((await call("adminSettings", "PATCH", { as: "admin", body: { shopName: "" } })).status).toBe(400)
    expect((await call("adminSettings", "PATCH", { as: "admin", body })).json).toEqual({ ok: true })
    const pub = await call("settings", "GET")
    expect(pub.json).toEqual(body)
    expect(pub.headers.get("cache-control")).toContain("public")
  })

  it("creates a Menu Item (201), rejects invalid input (400), links it and shows it on the public menu", async () => {
    const bad = await call("items", "POST", { as: "manager", body: { nameVi: "", nameEn: "X", basePrice: 1, icon: "coffee" } })
    expect(bad.status).toBe(400)
    const created = await call("items", "POST", {
      as: "manager",
      body: { nameVi: "Trà", nameEn: "Tea", basePrice: 20000, icon: "cup-soda", isAvailable: true, categoryIds: [] },
    })
    expect(created.status).toBe(201)
    const id = created.json.item.id as string
    const cat = await call("categories", "POST", { as: "manager", body: { nameVi: "Trà", nameEn: "Tea", sortOrder: 1 } })
    expect(cat.status).toBe(201)
    const linked = await call("itemById", "PATCH", {
      as: "manager",
      params: { id },
      body: {
        nameVi: "Trà",
        nameEn: "Tea",
        basePrice: 20000,
        icon: "cup-soda",
        isAvailable: true,
        categoryIds: [cat.json.category.id],
        sizes: [{ name: "L", priceDelta: 5000 }],
      },
    })
    expect(linked.json.item).toMatchObject({ categoryIds: [cat.json.category.id], sizes: [expect.objectContaining({ name: "L" })] })

    const menu = await call("menu", "GET")
    expect(menu.json.items.map((i: { nameEn: string }) => i.nameEn)).toContain("Tea")
    expect((await call("itemById", "GET", { as: "manager", params: { id: "ghost" } })).status).toBe(404)
    expect((await call("categoryById", "DELETE", { as: "manager", params: { id: cat.json.category.id } })).status).toBe(409)
  })

  it("an admin creates staff with a one-time password, cannot create duplicates, and cannot disable themself", async () => {
    const created = await call("staff", "POST", { as: "admin", body: { fullName: "Mai", email: "mai@test.vn", role: "staff" } })
    expect(created.status).toBe(201)
    expect(created.json.temporaryPassword).toEqual(expect.any(String))
    expect((await call("staff", "POST", { as: "admin", body: { fullName: "Mai", email: "MAI@test.vn", role: "staff" } })).status).toBe(409)
    expect((await call("staff", "POST", { as: "admin", body: { fullName: "X", email: "x@test.vn", role: "owner" } })).status).toBe(400)
    const list = await call("staff", "GET", { as: "admin" })
    expect(JSON.stringify(list.json)).not.toMatch(/password/i)
    const self = await call("staffById", "PATCH", {
      as: "admin",
      params: { id: ids.admin },
      body: { fullName: "admin name", role: "admin", isActive: false },
    })
    expect(self.json).toMatchObject({ code: "cannot_disable_self" })
  })
})

describe("Menu image upload & media serving", () => {
  function fakeBucket() {
    const store = new Map<string, { data: ArrayBuffer; contentType?: string }>()
    const bucket = {
      put: async (key: string, data: ArrayBuffer, opts?: { httpMetadata?: { contentType?: string } }) => {
        store.set(key, { data, contentType: opts?.httpMetadata?.contentType })
        return {}
      },
      get: async (key: string) => {
        const hit = store.get(key)
        return hit ? { body: new Blob([hit.data]).stream(), httpMetadata: { contentType: hit.contentType }, httpEtag: '"e1"' } : null
      },
    }
    return { bucket: bucket as unknown as R2Bucket, store }
  }
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])
  const form = (bytes: Uint8Array<ArrayBuffer>, name = "a.png", type = "image/png") => {
    const fd = new FormData()
    fd.set("file", new File([bytes], name, { type }))
    return fd
  }

  it("returns 503 when the media bucket is not bound", async () => {
    expect((await call("upload", "POST", { as: "manager", raw: form(png) })).status).toBe(503)
  })

  it("stores a verified image under menu/<uuid>.<ext> and serves it back with nosniff", async () => {
    const { bucket, store } = fakeBucket()
    state.bucket = bucket
    const up = await call("upload", "POST", { as: "manager", raw: form(png, "evil.html", "text/html") })
    expect(up.status).toBe(201)
    expect(up.json.key).toMatch(/^menu\/[0-9a-f-]{36}\.png$/)
    expect(up.json.url).toBe(`/api/media/${up.json.key}`)
    expect(store.get(up.json.key)!.contentType).toBe("image/png")

    const served = await call("media", "GET", { params: { key: up.json.key.split("/") } })
    expect(served.status).toBe(200)
    expect(served.headers.get("content-type")).toBe("image/png")
    expect(served.headers.get("x-content-type-options")).toBe("nosniff")
  })

  it("rejects disguised, empty and missing files", async () => {
    state.bucket = fakeBucket().bucket
    const html = new TextEncoder().encode("<html><script>alert(1)</script>")
    expect((await call("upload", "POST", { as: "manager", raw: form(html, "a.png") })).status).toBe(400)
    expect((await call("upload", "POST", { as: "manager", raw: form(new Uint8Array()) })).status).toBe(400)
    expect((await call("upload", "POST", { as: "manager", raw: new FormData() })).status).toBe(400)
  })

  it.each([[["..", "secret"]], [["menu", "a b.png"]], [[]], [["menu", "%2e%2e"]]])(
    "refuses unsafe media key %j",
    async (key) => {
      state.bucket = fakeBucket().bucket
      expect((await call("media", "GET", { params: { key } })).status).toBe(400)
    }
  )

  it("returns 404 for a missing media object", async () => {
    state.bucket = fakeBucket().bucket
    expect((await call("media", "GET", { params: { key: ["menu", "missing.png"] } })).status).toBe(404)
  })
})
