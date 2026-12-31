import { afterEach, describe, expect, it, vi } from "vitest"
import { HttpApiError, requestJson, requestJsonOrNull } from "./http-client"
import { createApiKdsPreparationAdapter } from "./kds-tables-adapter"
import { createApiMenuAdapter } from "./menu-adapter"

describe("Shared HTTP API client & deepened Cloudflare adapters", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("requestJson attaches same-origin credentials, JSON headers, and throws HttpApiError preserving code & status", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: "stale_cart_item", error: "Conflict" }), {
          status: 409,
          headers: { "Content-Type": "application/json" },
        })
      )
      .mockResolvedValueOnce(new Response("Bad gateway", { status: 502 }))
    vi.stubGlobal("fetch", fetchMock)

    expect(await requestJson<{ ok: boolean }>("/api/test", { method: "POST", body: { a: 1 } })).toEqual({
      ok: true,
    })
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/api/test",
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        headers: expect.objectContaining({ "Content-Type": "application/json" }),
        body: JSON.stringify({ a: 1 }),
      })
    )

    await expect(requestJson("/api/conflict", { preferCodeMessage: true })).rejects.toMatchObject({
      name: "HttpApiError",
      status: 409,
      code: "stale_cart_item",
      message: "stale_cart_item",
    })

    await expect(requestJson("/api/down")).rejects.toBeInstanceOf(HttpApiError)
  })

  it("requestJsonOrNull returns null on 404 without throwing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Not Found", { status: 404 })))
    expect(await requestJsonOrNull("/api/missing")).toBeNull()
  })

  it("createApiKdsPreparationAdapter.getKdsSnapshot fetches /api/staff/kds/orders exactly once", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          kitchenOrders: [{ id: "o1" }],
          pendingPaymentOrders: [{ id: "o2" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    )
    vi.stubGlobal("fetch", fetchMock)

    const adapter = createApiKdsPreparationAdapter()
    expect(adapter.getKdsSnapshot).toBeDefined()
    const snapshot = await adapter.getKdsSnapshot!()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(snapshot.kitchenOrders).toHaveLength(1)
    expect(snapshot.pendingPaymentOrders).toHaveLength(1)
  })

  it("createApiMenuAdapter.saveMenuItem saves item and commits categories, modifiers, and sizes in ONE links PUT", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            item: {
              id: "item-1",
              categoryIds: [],
              nameVi: "Cà Phê",
              nameEn: "Coffee",
              descriptionVi: "",
              descriptionEn: "",
              basePrice: 30000,
              icon: "coffee",
              isAvailable: true,
              isPopular: false,
              imageUrl: null,
              hasSizeOptions: true,
              sizes: [],
              modifierGroups: [],
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )
    vi.stubGlobal("fetch", fetchMock)

    const adapter = createApiMenuAdapter()
    const saved = await adapter.saveMenuItem({
      editingId: null,
      item: {
        categoryIds: ["cat-1"],
        nameVi: "Cà Phê",
        nameEn: "Coffee",
        descriptionVi: "",
        descriptionEn: "",
        basePrice: 30000,
        icon: "coffee",
        isAvailable: true,
        isPopular: false,
        imageUrl: null,
        hasSizeOptions: true,
      },
      extraGroupIds: ["mod-1"],
      sizes: [
        { name: "M", priceDelta: 0 },
        { name: "L", priceDelta: 8000 },
      ],
    })

    expect(saved.id).toBe("item-1")
    // Exactly 2 HTTP calls total (POST /items + 1 combined PUT /items/item-1/links), NOT 4!
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/admin/menu/items/item-1/links",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({
          categoryIds: ["cat-1"],
          modifierGroupIds: ["mod-1"],
          sizes: [
            { name: "M", priceDelta: 0 },
            { name: "L", priceDelta: 8000 },
          ],
        }),
      })
    )
  })
})
