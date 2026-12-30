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
import { subscribeOpsRealtime } from "./ops-realtime-client"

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

export function createApiKdsPreparationAdapter(): KdsPreparationPort {
  return {
    async getKitchenOrders(): Promise<KdsOrderRow[]> {
      const data = await readJson<{ kitchenOrders: KdsOrderRow[] }>(
        await fetch("/api/staff/kds/orders", { credentials: "same-origin" })
      )
      return data.kitchenOrders
    },

    async getPendingPaymentOrders(): Promise<KdsOrderRow[]> {
      const data = await readJson<{ pendingPaymentOrders: KdsOrderRow[] }>(
        await fetch("/api/staff/kds/orders", { credentials: "same-origin" })
      )
      return data.pendingPaymentOrders
    },

    async updateItemStatus(itemId: string, newStatus: OrderItemStatus): Promise<void> {
      await readJson<{ ok: boolean }>(
        await fetch(`/api/staff/kds/items/${encodeURIComponent(itemId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ status: newStatus }),
        })
      )
    },

    async markOrdersServed(orderIds: string[]): Promise<void> {
      if (orderIds.length === 0) return
      await readJson<{ ok: boolean }>(
        await fetch("/api/staff/kds/serve", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ orderIds }),
        })
      )
    },

    async confirmOrder(orderId: string): Promise<void> {
      await readJson<{ ok: boolean }>(
        await fetch(`/api/staff/kds/orders/${encodeURIComponent(orderId)}/confirm`, {
          method: "POST",
          credentials: "same-origin",
        })
      )
    },

    async recallLastCompletedOrder(): Promise<void> {
      await readJson<{ ok: boolean }>(
        await fetch("/api/staff/kds/recall", {
          method: "POST",
          credentials: "same-origin",
        })
      )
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
      await readJson<{ ok: boolean }>(
        await fetch("/api/staff/kds/serve", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ orderIds }),
        })
      )
    },

    async settleTable(tableId: string, method: RealPaymentMethod = "cash"): Promise<number> {
      const data = await readJson<{ settledCount: number }>(
        await fetch(`/api/staff/tables/${encodeURIComponent(tableId)}/settle`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ method }),
        })
      )
      return data.settledCount
    },

    async settleOrder(order: SettleableOrder, method: RealPaymentMethod = "cash"): Promise<void> {
      await readJson<{ ok: boolean }>(
        await fetch(`/api/staff/kds/orders/${encodeURIComponent(order.id)}/settle`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ status: order.status, method }),
        })
      )
    },

    async settleOrders(orders: SettleableOrder[], method: RealPaymentMethod = "cash"): Promise<void> {
      if (orders.length === 0) return
      if (orders.length === 1) {
        await this.settleOrder(orders[0]!, method)
        return
      }
      const [primary, ...rest] = orders
      await readJson<{ ok: boolean }>(
        await fetch(`/api/staff/kds/orders/${encodeURIComponent(primary!.id)}/settle`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            status: "served",
            method,
            mergeOrderIds: rest.map((o) => o.id),
          }),
        })
      )
    },
  }
}

export function createApiRevenueAdapter(): RevenuePort {
  return {
    async getPaidOrders(fromIso: string, toIso: string): Promise<KdsOrderRow[]> {
      const params = new URLSearchParams({ from: fromIso, to: toIso })
      const data = await readJson<{ orders: KdsOrderRow[] }>(
        await fetch(`/api/admin/revenue?${params.toString()}`, { credentials: "same-origin" })
      )
      return data.orders
    },
  }
}

export async function fetchApiStaffTables(): Promise<{
  tables: TableRecord[]
  activeSessionTableIds: string[]
}> {
  return readJson<{ tables: TableRecord[]; activeSessionTableIds: string[] }>(
    await fetch("/api/staff/tables", { credentials: "same-origin" })
  )
}

export async function createApiTable(input: TableInput): Promise<TableRecord> {
  const data = await readJson<{ table: TableRecord }>(
    await fetch("/api/staff/tables", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(input),
    })
  )
  return data.table
}

export async function updateApiTable(
  id: string,
  patch: { number?: string; locationVi?: string; locationEn?: string }
): Promise<TableRecord> {
  const data = await readJson<{ table: TableRecord }>(
    await fetch(`/api/staff/tables/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(patch),
    })
  )
  return data.table
}

export async function regenerateApiTableQrToken(id: string): Promise<TableRecord> {
  const data = await readJson<{ table: TableRecord }>(
    await fetch(`/api/staff/tables/${encodeURIComponent(id)}/qr`, {
      method: "POST",
      credentials: "same-origin",
    })
  )
  return data.table
}
