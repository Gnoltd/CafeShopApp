import type {
  KdsOrderRow,
  KdsPreparationPort,
  OrderItemStatus,
  RevenuePort,
  SettleableOrder,
  TableSettlementPort,
} from "@/lib/supabase/order-kds"
import type { RealPaymentMethod } from "@/lib/supabase/order-mapping"
import type { TableInput, TableRecord } from "@/lib/supabase/tables-data"
import { requestJson } from "./http-client"
import { subscribeOpsRealtime } from "./ops-realtime-client"

const CODE_OPTS = { preferCodeMessage: true } as const

export function createApiKdsPreparationAdapter(): KdsPreparationPort {
  return {
    async getKdsSnapshot(): Promise<{
      kitchenOrders: KdsOrderRow[]
      pendingPaymentOrders: KdsOrderRow[]
    }> {
      return requestJson("/api/staff/kds/orders", CODE_OPTS)
    },

    async getKitchenOrders(): Promise<KdsOrderRow[]> {
      const data = await requestJson<{ kitchenOrders: KdsOrderRow[] }>(
        "/api/staff/kds/orders",
        CODE_OPTS
      )
      return data.kitchenOrders
    },

    async getPendingPaymentOrders(): Promise<KdsOrderRow[]> {
      const data = await requestJson<{ pendingPaymentOrders: KdsOrderRow[] }>(
        "/api/staff/kds/orders",
        CODE_OPTS
      )
      return data.pendingPaymentOrders
    },

    async updateItemStatus(itemId: string, newStatus: OrderItemStatus): Promise<void> {
      await requestJson<{ ok: boolean }>(`/api/staff/kds/items/${encodeURIComponent(itemId)}`, {
        ...CODE_OPTS,
        method: "PATCH",
        body: { status: newStatus },
      })
    },

    async markOrdersServed(orderIds: string[]): Promise<void> {
      if (orderIds.length === 0) return
      await requestJson<{ ok: boolean }>("/api/staff/kds/serve", {
        ...CODE_OPTS,
        method: "POST",
        body: { orderIds },
      })
    },

    async confirmOrder(orderId: string): Promise<void> {
      await requestJson<{ ok: boolean }>(
        `/api/staff/kds/orders/${encodeURIComponent(orderId)}/confirm`,
        { ...CODE_OPTS, method: "POST" }
      )
    },

    async cancelOrder(orderId: string, reason: string): Promise<void> {
      await requestJson<{ ok: boolean }>(
        `/api/staff/kds/orders/${encodeURIComponent(orderId)}/cancel`,
        { ...CODE_OPTS, method: "POST", body: { reason } }
      )
    },

    async recallLastCompletedOrder(): Promise<void> {
      await requestJson<{ ok: boolean }>("/api/staff/kds/recall", {
        ...CODE_OPTS,
        method: "POST",
      })
    },

    subscribe({ onChange, onConnectionChange }) {
      return subscribeOpsRealtime({
        topic: "kds",
        onEvent: () => onChange(),
        onConnectionChange,
      })
    },
  }
}

export function createApiTableSettlementAdapter(): TableSettlementPort {
  return {
    async serveOrders(orderIds: string[]): Promise<void> {
      if (orderIds.length === 0) return
      await requestJson<{ ok: boolean }>("/api/staff/kds/serve", {
        ...CODE_OPTS,
        method: "POST",
        body: { orderIds },
      })
    },

    async settleTable(
      tableId: string,
      method: RealPaymentMethod = "cash",
      amountReceived?: number
    ): Promise<number> {
      const data = await requestJson<{ settledCount: number }>(
        `/api/staff/tables/${encodeURIComponent(tableId)}/settle`,
        {
          ...CODE_OPTS,
          method: "POST",
          body: amountReceived !== undefined ? { method, amountReceived } : { method },
        }
      )
      return data.settledCount
    },

    async settleOrder(
      order: SettleableOrder,
      method: RealPaymentMethod = "cash",
      amountReceived?: number
    ): Promise<void> {
      await requestJson<{ ok: boolean }>(
        `/api/staff/kds/orders/${encodeURIComponent(order.id)}/settle`,
        {
          ...CODE_OPTS,
          method: "POST",
          body:
            amountReceived !== undefined
              ? { status: order.status, method, amountReceived }
              : { status: order.status, method },
        }
      )
    },

    async settleOrders(
      orders: SettleableOrder[],
      method: RealPaymentMethod = "cash",
      amountReceived?: number
    ): Promise<void> {
      if (orders.length === 0) return
      if (orders.length === 1) {
        await this.settleOrder(orders[0]!, method, amountReceived)
        return
      }
      const [primary, ...rest] = orders
      await requestJson<{ ok: boolean }>(
        `/api/staff/kds/orders/${encodeURIComponent(primary!.id)}/settle`,
        {
          ...CODE_OPTS,
          method: "POST",
          body: {
            status: "served",
            method,
            mergeOrderIds: rest.map((o) => o.id),
            ...(amountReceived !== undefined ? { amountReceived } : {}),
          },
        }
      )
    },
  }
}

export function createApiRevenueAdapter(): RevenuePort {
  return {
    async getPaidOrders(fromIso: string, toIso: string): Promise<KdsOrderRow[]> {
      const params = new URLSearchParams({ from: fromIso, to: toIso })
      const data = await requestJson<{ orders: KdsOrderRow[] }>(
        `/api/admin/revenue?${params.toString()}`,
        CODE_OPTS
      )
      return data.orders
    },
    async getRevenueSnapshot(
      fromIso: string,
      toIso: string
    ): Promise<{ orders: KdsOrderRow[]; cancelledOrders: KdsOrderRow[] }> {
      const params = new URLSearchParams({ from: fromIso, to: toIso })
      const data = await requestJson<{ orders: KdsOrderRow[]; cancelledOrders?: KdsOrderRow[] }>(
        `/api/admin/revenue?${params.toString()}`,
        CODE_OPTS
      )
      return {
        orders: data.orders,
        cancelledOrders: data.cancelledOrders ?? [],
      }
    },
  }
}

export async function fetchApiStaffTables(): Promise<{
  tables: TableRecord[]
  activeSessionTableIds: string[]
}> {
  return requestJson("/api/staff/tables", CODE_OPTS)
}

export async function createApiTable(input: TableInput): Promise<TableRecord> {
  const data = await requestJson<{ table: TableRecord }>("/api/staff/tables", {
    ...CODE_OPTS,
    method: "POST",
    body: input,
  })
  return data.table
}

export async function updateApiTable(
  id: string,
  patch: { number?: string; locationVi?: string; locationEn?: string }
): Promise<TableRecord> {
  const data = await requestJson<{ table: TableRecord }>(
    `/api/staff/tables/${encodeURIComponent(id)}`,
    { ...CODE_OPTS, method: "PATCH", body: patch }
  )
  return data.table
}

export async function regenerateApiTableQrToken(id: string): Promise<TableRecord> {
  const data = await requestJson<{ table: TableRecord }>(
    `/api/staff/tables/${encodeURIComponent(id)}/qr`,
    { ...CODE_OPTS, method: "POST" }
  )
  return data.table
}
