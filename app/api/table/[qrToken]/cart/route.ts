import type { NextRequest } from "next/server"
import { jsonNoStore } from "@/lib/cloudflare/api-auth"
import { requireD1Database } from "@/lib/cloudflare/env"
import { notifyOpsHub } from "@/lib/cloudflare/realtime-notify"
import {
  D1TableSessionError,
  addD1CartItem,
  removeD1CartItem,
  updateD1CartItemQuantityDelta,
} from "@/lib/cloudflare/table-session-d1"

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ qrToken: string }> }
) {
  try {
    const { qrToken } = await context.params
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const { db } = await requireD1Database()

    const id = await addD1CartItem(db, qrToken, {
      menuItemId: typeof body?.menuItemId === "string" ? body.menuItemId : "",
      sizeId: typeof body?.sizeId === "string" ? body.sizeId : null,
      modifierIds: Array.isArray(body?.modifierIds)
        ? body.modifierIds.filter((m): m is string => typeof m === "string")
        : [],
      note: typeof body?.note === "string" ? body.note : null,
      quantity: typeof body?.quantity === "number" ? body.quantity : 1,
    })

    await notifyOpsHub({ topic: "tables", type: "cart.item_added" })
    return jsonNoStore({ id }, { status: 201 })
  } catch (error) {
    if (error instanceof D1TableSessionError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ qrToken: string }> }
) {
  try {
    const { qrToken } = await context.params
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const { db } = await requireD1Database()

    const cartItemId = typeof body?.cartItemId === "string" ? body.cartItemId : ""
    const delta = typeof body?.delta === "number" ? body.delta : 0
    const expectedVersion =
      typeof body?.expectedVersion === "number" ? body.expectedVersion : null

    const result = await updateD1CartItemQuantityDelta(
      db,
      qrToken,
      cartItemId,
      delta,
      expectedVersion
    )
    return jsonNoStore(result)
  } catch (error) {
    if (error instanceof D1TableSessionError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ qrToken: string }> }
) {
  try {
    const { qrToken } = await context.params
    const cartItemId = request.nextUrl.searchParams.get("cartItemId") ?? ""
    const { db } = await requireD1Database()
    await removeD1CartItem(db, qrToken, cartItemId)
    return jsonNoStore({ ok: true })
  } catch (error) {
    if (error instanceof D1TableSessionError) {
      return jsonNoStore({ error: error.message, code: error.code }, { status: error.status })
    }
    return jsonNoStore({ error: "Internal server error" }, { status: 500 })
  }
}
