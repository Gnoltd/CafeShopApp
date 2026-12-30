import type { GuestTableLookupPort } from "@/lib/guest-active-table"
import type { TableRecord } from "@/lib/supabase/tables-data"
import type {
  AddCartItemInput,
  PlaceTableRoundResult,
  TableSession,
  TableSessionPort,
} from "@/lib/supabase/table-session-data"

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let message = `Request failed (${response.status})`
    try {
      const err = (await response.json()) as { error?: string; code?: string }
      if (err?.code) message = err.code
      else if (err?.error) message = err.error
    } catch {
      // ignore
    }
    throw new Error(message)
  }
  return (await response.json()) as T
}

export function createApiGuestTableLookupAdapter(): GuestTableLookupPort<TableRecord> {
  let lastQrToken = ""
  return {
    async findByQrToken(qrToken: string): Promise<TableRecord | null> {
      lastQrToken = qrToken
      const response = await fetch(`/api/table/${encodeURIComponent(qrToken)}`, {
        credentials: "same-origin",
      })
      if (response.status === 404) return null
      const data = await readJson<{ table: TableRecord | null }>(response)
      return data.table
    },
    async recordScan(tableId: string): Promise<TableRecord> {
      const target = lastQrToken || tableId
      const data = await readJson<{ table: TableRecord }>(
        await fetch(`/api/table/${encodeURIComponent(target)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ tableId }),
        })
      )
      return data.table
    },
  }
}

export function createApiTableSessionAdapter(): TableSessionPort {
  return {
    async getSession(qrToken: string): Promise<TableSession> {
      return readJson<TableSession>(
        await fetch(`/api/table/${encodeURIComponent(qrToken)}/session`, {
          credentials: "same-origin",
        })
      )
    },

    async addCartItem(qrToken: string, input: AddCartItemInput): Promise<void> {
      await readJson<{ id: string }>(
        await fetch(`/api/table/${encodeURIComponent(qrToken)}/cart`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            menuItemId: input.menuItemId,
            sizeId: input.sizeId ?? null,
            modifierIds: [...input.modifierIds].sort(),
            note: input.note ?? null,
            quantity: input.quantity ?? 1,
          }),
        })
      )
    },

    async updateCartItemQuantity(
      qrToken: string,
      cartItemId: string,
      delta: number,
      expectedVersion?: number
    ): Promise<void> {
      await readJson<unknown>(
        await fetch(`/api/table/${encodeURIComponent(qrToken)}/cart`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            cartItemId,
            delta,
            expectedVersion: expectedVersion ?? null,
          }),
        })
      )
    },

    async removeCartItem(qrToken: string, cartItemId: string): Promise<void> {
      await readJson<unknown>(
        await fetch(
          `/api/table/${encodeURIComponent(qrToken)}/cart?cartItemId=${encodeURIComponent(cartItemId)}`,
          {
            method: "DELETE",
            credentials: "same-origin",
          }
        )
      )
    },

    async placeRound(
      qrToken: string,
      submissionId = crypto.randomUUID()
    ): Promise<PlaceTableRoundResult> {
      return readJson<PlaceTableRoundResult>(
        await fetch(`/api/table/${encodeURIComponent(qrToken)}/round`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ submissionId }),
        })
      )
    },

    async abandonSession(qrToken: string): Promise<boolean> {
      const data = await readJson<{ abandoned: boolean }>(
        await fetch(`/api/table/${encodeURIComponent(qrToken)}/abandon`, {
          method: "POST",
          credentials: "same-origin",
        })
      )
      return data.abandoned
    },

    async requestBill(qrToken: string): Promise<void> {
      await readJson<unknown>(
        await fetch(`/api/table/${encodeURIComponent(qrToken)}/checkout`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ method: "cash" }),
        })
      )
    },
  }
}
