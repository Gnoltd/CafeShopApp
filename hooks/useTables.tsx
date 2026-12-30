"use client"

import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import { createClient } from "@/lib/supabase/client"
import { useRealtimeChannel } from "@/hooks/useRealtimeChannel"
import { isCloudflareD1Backend } from "@/lib/backend-mode"
import {
  createApiTable,
  fetchApiStaffTables,
  regenerateApiTableQrToken,
  updateApiTable,
} from "@/lib/api/kds-tables-adapter"
import { subscribeOpsRealtime } from "@/lib/api/ops-realtime-client"
import {
  createTable as createTableQuery,
  getActiveSessionTableIds,
  getTables,
  getTablesWithQrTokens,
  mapTableRow,
  regenerateQrToken as regenerateQrTokenQuery,
  renameTable as renameTableQuery,
  updateTableLocation,
  type TableInput,
  type TableOccupancyStatus,
  type TableRecord,
  type TableRow,
} from "@/lib/supabase/tables-data"

export type { TableRecord, TableInput, TableOccupancyStatus }

type TablesContextValue = {
  tables: TableRecord[]
  addTable: (input: TableInput) => Promise<void>
  renameTable: (id: string, number: string) => Promise<void>
  updateLocation: (id: string, locationVi: string, locationEn: string) => Promise<void>
  // Binary "has an open session" signal (rebuild Decision 12) -- the set of
  // table ids that currently have an active `table_sessions` row. Kept
  // alongside `tables`/`status` (still the 3-state DB enum, untouched)
  // rather than folded into TableRecord itself: `table_sessions` is a
  // separate table with its own Realtime stream, and TableRecord is also
  // consumed by admin surfaces that still read the 3-state `status` field.
  openSessionTableIds: Set<string>
  regenerateToken: (id: string) => Promise<TableRecord>
  // Admin/staff-only: fetches every table's qrToken via the role-gated
  // get_tables_admin RPC (see tables-data.ts) -- the general `tables` list
  // above deliberately never carries qr_code_token.
  getQrTokens: () => Promise<Record<string, string>>
}

const TablesContext = createContext<TablesContextValue | null>(null)

export function TablesProvider({ children }: { children: ReactNode }) {
  const useCloudflareApi = isCloudflareD1Backend()
  const [supabase] = useState(() => (useCloudflareApi ? null : createClient()))
  const [tables, setTables] = useState<TableRecord[]>([])
  const [openSessionTableIds, setOpenSessionTableIds] = useState<Set<string>>(new Set())

  useEffect(() => {
    let cancelled = false

    if (useCloudflareApi) {
      let wsConnected = false
      const refresh = () => {
        fetchApiStaffTables()
          .then((res) => {
            if (!cancelled) {
              setTables(res.tables)
              setOpenSessionTableIds(new Set(res.activeSessionTableIds))
            }
          })
          .catch(() => {
            // Retain last-good table list on transient glitch.
          })
      }
      refresh()
      const unsubscribe = subscribeOpsRealtime({
        topic: "tables",
        onEvent: () => refresh(),
        onConnectionChange: (connected) => {
          wsConnected = connected
        },
      })
      // Safety fallback poll only if WebSocket is temporarily disconnected.
      const timer = window.setInterval(() => {
        if (!wsConnected && document.visibilityState === "visible") refresh()
      }, 15_000)
      return () => {
        cancelled = true
        unsubscribe()
        window.clearInterval(timer)
      }
    }

    getTables(supabase!).then((rows) => {
      if (!cancelled) setTables(rows)
    })

    return () => {
      cancelled = true
    }
  }, [supabase, useCloudflareApi])

  useEffect(() => {
    if (useCloudflareApi || !supabase) return
    let cancelled = false

    getActiveSessionTableIds(supabase).then((ids) => {
      if (!cancelled) setOpenSessionTableIds(new Set(ids))
    })

    return () => {
      cancelled = true
    }
  }, [supabase, useCloudflareApi])

  useRealtimeChannel(supabase, "tables-changes", [
    {
      table: "tables",
      event: "*",
      onChange: (payload) => {
        if (payload.eventType === "DELETE") {
          const oldId = (payload.old as { id?: string }).id
          if (!oldId) return
          setTables((prev) => prev.filter((t) => t.id !== oldId))
          return
        }
        const mapped = mapTableRow(payload.new as TableRow)
        setTables((prev) =>
          prev.some((t) => t.id === mapped.id) ? prev.map((t) => (t.id === mapped.id ? mapped : t)) : [...prev, mapped]
        )
      },
    },
    {
      // Unfiltered refetch, matching this project's Realtime convention
      // (a server-side `filter` doesn't reliably combine with RLS-gated
      // Realtime) -- table_sessions opening/closing is low-frequency, so a
      // full re-list on any change is cheap and simplest to reason about.
      table: "table_sessions",
      event: "*",
      onChange: () => {
        if (!supabase) return
        getActiveSessionTableIds(supabase)
          .then((ids) => setOpenSessionTableIds(new Set(ids)))
          .catch(() => {
            // A missed refresh just leaves the badge briefly stale until
            // the next change event corrects it -- not worth surfacing.
          })
      },
    },
  ])

  async function addTable(input: TableInput) {
    if (useCloudflareApi) {
      const created = await createApiTable(input)
      setTables((prev) => [...prev, created])
      return
    }
    await createTableQuery(supabase!, input)
  }

  async function renameTable(id: string, number: string) {
    if (useCloudflareApi) {
      const updated = await updateApiTable(id, { number })
      setTables((prev) => prev.map((t) => (t.id === id ? updated : t)))
      return
    }
    await renameTableQuery(supabase!, id, number)
  }

  async function updateLocation(id: string, locationVi: string, locationEn: string) {
    if (useCloudflareApi) {
      const updated = await updateApiTable(id, { locationVi, locationEn })
      setTables((prev) => prev.map((t) => (t.id === id ? updated : t)))
      return
    }
    await updateTableLocation(supabase!, id, locationVi, locationEn)
  }

  async function regenerateToken(id: string): Promise<TableRecord> {
    if (useCloudflareApi) {
      const updated = await regenerateApiTableQrToken(id)
      setTables((prev) => prev.map((t) => (t.id === id ? updated : t)))
      return updated
    }
    return regenerateQrTokenQuery(supabase!, id)
  }

  async function getQrTokens(): Promise<Record<string, string>> {
    if (useCloudflareApi) {
      const { tables: fresh } = await fetchApiStaffTables()
      return Object.fromEntries(fresh.map((row) => [row.id, row.qrToken ?? ""]))
    }
    const rows = await getTablesWithQrTokens(supabase!)
    return Object.fromEntries(rows.map((row) => [row.id, row.qrToken ?? ""]))
  }

  return (
    <TablesContext.Provider
      value={{
        tables,
        addTable,
        renameTable,
        updateLocation,
        openSessionTableIds,
        regenerateToken,
        getQrTokens,
      }}
    >
      {children}
    </TablesContext.Provider>
  )
}

export function useTables(): TablesContextValue {
  const ctx = useContext(TablesContext)
  if (!ctx) throw new Error("useTables must be used within a TablesProvider")
  return ctx
}
