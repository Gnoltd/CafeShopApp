"use client"

import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import {
  createApiTable,
  fetchApiStaffTables,
  regenerateApiTableQrToken,
  updateApiTable,
} from "@/lib/api/kds-tables-adapter"
import { subscribeOpsRealtime } from "@/lib/api/ops-realtime-client"
import type { TableInput, TableOccupancyStatus, TableRecord } from "@/lib/supabase/tables-data"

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
  const [tables, setTables] = useState<TableRecord[]>([])
  const [openSessionTableIds, setOpenSessionTableIds] = useState<Set<string>>(new Set())

  useEffect(() => {
    let cancelled = false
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
    // Safety fallback poll only while the WebSocket is disconnected.
    const timer = window.setInterval(() => {
      if (!wsConnected && document.visibilityState === "visible") refresh()
    }, 15_000)
    return () => {
      cancelled = true
      unsubscribe()
      window.clearInterval(timer)
    }
  }, [])

  async function addTable(input: TableInput) {
    const created = await createApiTable(input)
    setTables((prev) => [...prev, created])
  }

  async function renameTable(id: string, number: string) {
    const updated = await updateApiTable(id, { number })
    setTables((prev) => prev.map((t) => (t.id === id ? updated : t)))
  }

  async function updateLocation(id: string, locationVi: string, locationEn: string) {
    const updated = await updateApiTable(id, { locationVi, locationEn })
    setTables((prev) => prev.map((t) => (t.id === id ? updated : t)))
  }

  async function regenerateToken(id: string): Promise<TableRecord> {
    const updated = await regenerateApiTableQrToken(id)
    setTables((prev) => prev.map((t) => (t.id === id ? updated : t)))
    return updated
  }

  async function getQrTokens(): Promise<Record<string, string>> {
    const { tables: fresh } = await fetchApiStaffTables()
    return Object.fromEntries(fresh.map((row) => [row.id, row.qrToken ?? ""]))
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
