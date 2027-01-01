import type { GuestTableLookupPort } from "@/lib/guest-active-table"
import type { TableRecord } from "@/lib/supabase/tables-data"
import type {
  AddCartItemInput,
  PlaceTableRoundResult,
  TableSession,
  TableSessionPort,
} from "@/lib/supabase/table-session-data"
import { requestJson, requestJsonOrNull } from "./http-client"

const CODE_OPTS = { preferCodeMessage: true } as const

export function createApiGuestTableLookupAdapter(): GuestTableLookupPort<TableRecord> {
  const tokenByTableId = new Map<string, string>()
  return {
    async findByQrToken(qrToken: string): Promise<TableRecord | null> {
      const data = await requestJsonOrNull<{ table: TableRecord | null }>(
        `/api/table/${encodeURIComponent(qrToken)}`,
        CODE_OPTS
      )
      if (data?.table?.id) {
        tokenByTableId.set(data.table.id, qrToken)
      }
      return data?.table ?? null
    },
    async recordScan(tableId: string): Promise<TableRecord> {
      const qrToken = tokenByTableId.get(tableId) ?? tableId
      const data = await requestJson<{ table: TableRecord }>(
        `/api/table/${encodeURIComponent(qrToken)}`,
        { ...CODE_OPTS, method: "POST" }
      )
      return data.table
    },
  }
}

export function createApiTableSessionAdapter(): TableSessionPort {
  return {
    async getSession(qrToken: string): Promise<TableSession> {
      return requestJson<TableSession>(
        `/api/table/${encodeURIComponent(qrToken)}/session`,
        CODE_OPTS
      )
    },

    async addCartItem(qrToken: string, input: AddCartItemInput): Promise<void> {
      await requestJson<{ id: string }>(`/api/table/${encodeURIComponent(qrToken)}/cart`, {
        ...CODE_OPTS,
        method: "POST",
        body: {
          menuItemId: input.menuItemId,
          sizeId: input.sizeId ?? null,
          modifierIds: [...input.modifierIds].sort(),
          note: input.note ?? null,
          quantity: input.quantity ?? 1,
        },
      })
    },

    async updateCartItemQuantity(
      qrToken: string,
      cartItemId: string,
      delta: number,
      expectedVersion?: number
    ): Promise<void> {
      await requestJson<unknown>(`/api/table/${encodeURIComponent(qrToken)}/cart`, {
        ...CODE_OPTS,
        method: "PATCH",
        body: {
          cartItemId,
          delta,
          expectedVersion: expectedVersion ?? null,
        },
      })
    },

    async removeCartItem(qrToken: string, cartItemId: string): Promise<void> {
      await requestJson<unknown>(
        `/api/table/${encodeURIComponent(qrToken)}/cart?cartItemId=${encodeURIComponent(cartItemId)}`,
        { ...CODE_OPTS, method: "DELETE" }
      )
    },

    async placeRound(
      qrToken: string,
      submissionId = crypto.randomUUID()
    ): Promise<PlaceTableRoundResult> {
      return requestJson<PlaceTableRoundResult>(
        `/api/table/${encodeURIComponent(qrToken)}/round`,
        { ...CODE_OPTS, method: "POST", body: { submissionId } }
      )
    },

    async abandonSession(qrToken: string): Promise<boolean> {
      const data = await requestJson<{ abandoned: boolean }>(
        `/api/table/${encodeURIComponent(qrToken)}/abandon`,
        { ...CODE_OPTS, method: "POST" }
      )
      return data.abandoned
    },

    async requestBill(qrToken: string): Promise<void> {
      await requestJson<unknown>(`/api/table/${encodeURIComponent(qrToken)}/checkout`, {
        ...CODE_OPTS,
        method: "POST",
        body: { method: "cash" },
      })
    },

    async cancelRound(qrToken: string, orderId: string): Promise<void> {
      await requestJson<unknown>(
        `/api/table/${encodeURIComponent(qrToken)}/round/${encodeURIComponent(orderId)}/cancel`,
        { ...CODE_OPTS, method: "POST", body: {} }
      )
    },

    async cancelRoundItem(qrToken: string, orderId: string, itemId: string): Promise<void> {
      await requestJson<unknown>(
        `/api/table/${encodeURIComponent(qrToken)}/round/${encodeURIComponent(orderId)}/cancel`,
        { ...CODE_OPTS, method: "POST", body: { itemId } }
      )
    },
  }
}
