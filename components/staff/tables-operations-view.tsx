"use client"

import { deriveTicketStatus } from "@/lib/kds-ticket-model"
import { useEffect, useState, useSyncExternalStore } from "react"
import { useLocale, useTranslations } from "next-intl"
import QRCode from "qrcode"
import {
  QrCode,
  Download,
  RefreshCw,
  Plus,
  Pencil,
  Check,
  X,
  ConciergeBell,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDialog, DialogTitle } from "@/components/ui/dialog"
import { BottomSheet } from "@/components/motion/bottom-sheet"
import { AnimatePresence, MotionConfig, motion } from "framer-motion"
import { cn } from "@/lib/utils"
import { useTables } from "@/hooks/useTables"
import { useKitchenOrders } from "@/hooks/useKitchenOrders"
import {
  selectAwaitingPaymentOrders,
  selectReadyOrderIds,
  useTableSettlement,
} from "@/hooks/useTableSettlement"
import { ConfirmCashPayment } from "@/components/staff/confirm-cash-payment"

// Payment is collected per order on the KDS now (QR / cash, 2026-12-30);
// the table-level cash settlement is hidden, not deleted.
const SHOW_TABLE_CASH_SETTLEMENT = false
import { TableForm } from "@/components/staff/table-form"
import { SegmentedControl } from "@/components/motion/segmented-control"
import { formatVND } from "@/lib/format"

// Staff "Operations" area, Tables tab (Task 16 merge): table list + binary
// open-session badge + "Xác nhận đã thu tiền"/"Served" actions (moved
// wholesale from the old KDS board's 4th column, kitchen-tables-column.tsx)
// combined with table CRUD (add/rename/QR view/regenerate token, moved from
// components/admin/tables-management.tsx + table-form.tsx). Reachable by
// staff|manager|admin alike (previously CRUD was manager/admin-only under
// /admin/tables) -- see app/[locale]/staff/tables/page.tsx.
const TABLET_QUERY = "(min-width: 768px)"

// Tablet+ shows the detail panel inline; phones get a modal bottom sheet.
// Defaults to tablet when matchMedia is unavailable (server, jsdom).
function useIsTabletUp() {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window.matchMedia !== "function") return () => {}
      const query = window.matchMedia(TABLET_QUERY)
      query.addEventListener("change", onChange)
      return () => query.removeEventListener("change", onChange)
    },
    () => (typeof window.matchMedia === "function" ? window.matchMedia(TABLET_QUERY).matches : true),
    () => true
  )
}

export function TablesOperationsView() {
  const isTabletUp = useIsTabletUp()
  const locale = useLocale()
  const t = useTranslations("AdminTables")
  const tKds = useTranslations("KitchenDisplay")
  const { tables, openSessionTableIds, addTable, renameTable, updateLocation, regenerateToken, getQrTokens } =
    useTables()
  const { orders } = useKitchenOrders()
  const { serveTableReadyOrders, settleTableCash } = useTableSettlement()

  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftNumber, setDraftNumber] = useState("")
  const [draftLocationVi, setDraftLocationVi] = useState("")
  const [draftLocationEn, setDraftLocationEn] = useState("")
  const [qrCodes, setQrCodes] = useState<Record<string, string>>({})
  // tables.qr_code_token isn't in the shared TablesProvider list at all (see
  // hooks/useTables.tsx) -- this view fetches it separately via the
  // role-gated get_tables_admin RPC. get_tables_admin/regenerate_table_qr_token
  // already allow plain `staff` (not just manager/admin) as of migration
  // 0046 -- this route's staff|manager|admin gate matches what the DB
  // already permitted, no backend change needed for this merge.
  const [tokensById, setTokensById] = useState<Record<string, string>>({})
  const [showAddForm, setShowAddForm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Regenerating a token silently kills every already-printed QR code sitting
  // on a physical table, so the button only stages the table id here and the
  // confirmation dialog below does the actual regeneration.
  const [tableIdPendingRegen, setTableIdPendingRegen] = useState<string | null>(null)
  // Keyed "<tableId>:serve" / "<tableId>:pay" -- disables only the tapped
  // table's own action button while its mutation is in flight, so a
  // double-tap can't fire two concurrent RPCs for the same table.
  const [pendingActionKeys, setPendingActionKeys] = useState<Set<string>>(new Set())
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [qrOpenId, setQrOpenId] = useState<string | null>(null)
  const [filter, setFilter] = useState<"all" | "occupied" | "empty" | "bill">("all")

  useEffect(() => {
    let cancelled = false
    getQrTokens().then((tokens) => {
      if (!cancelled) setTokensById(tokens)
    })
    return () => {
      cancelled = true
    }
    // Runs once on mount; getQrTokens is stable within a TablesProvider lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const inServiceCount = tables.filter((table) => openSessionTableIds.has(table.id)).length
  const availableCount = tables.length - inServiceCount

  useEffect(() => {
    let cancelled = false
    const origin = window.location.origin

    Promise.all(
      tables
        .filter((table) => tokensById[table.id])
        .map(async (table) => {
          const url = `${origin}/table/${tokensById[table.id]}`
          const dataUrl = await QRCode.toDataURL(url, { width: 256, margin: 1 })
          return [table.id, dataUrl] as const
        })
    ).then((entries) => {
      if (!cancelled) setQrCodes(Object.fromEntries(entries))
    })

    return () => {
      cancelled = true
    }
  }, [tables, tokensById])

  function downloadQr(tableNumber: string, dataUrl: string) {
    const link = document.createElement("a")
    link.href = dataUrl
    link.download = `table-${tableNumber}-qr.png`
    link.click()
  }

  function startEditing(id: string, currentNumber: string, locationVi: string, locationEn: string) {
    setEditingId(id)
    setDraftNumber(currentNumber)
    setDraftLocationVi(locationVi)
    setDraftLocationEn(locationEn)
  }

  async function saveEditing(id: string) {
    setError(null)
    const trimmed = draftNumber.trim()
    try {
      if (trimmed) await renameTable(id, trimmed)
      await updateLocation(id, draftLocationVi.trim(), draftLocationEn.trim())
      setEditingId(null)
    } catch {
      setError(t("tableNumberTakenError"))
    }
  }

  function cancelEditing() {
    setEditingId(null)
  }

  async function runTableAction(key: string, action: () => Promise<void>) {
    setError(null)
    setPendingActionKeys((prev) => new Set(prev).add(key))
    try {
      await action()
    } catch {
      setError(tKds("updateError"))
    } finally {
      setPendingActionKeys((prev) => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })
    }
  }

  // Per-table view of the board: unpaid orders = this table session's Rounds.
  const tableSummaries = new Map(
    tables.map((table) => {
      const unpaid = selectAwaitingPaymentOrders(orders, table.id).sort((x, y) => x.createdAt - y.createdAt)
      const readyItemCount = unpaid
        .flatMap((order) => order.items)
        .filter((item) => item.status === "ready")
        .reduce((sum, item) => sum + item.quantity, 0)
      return [
        table.id,
        {
          occupied: openSessionTableIds.has(table.id),
          rounds: unpaid,
          total: unpaid.reduce((sum, order) => sum + order.total, 0),
          readyItemCount,
          // checkout_table_session stamps payment_method once the guest taps "Yêu cầu tính tiền".
          billRequested: unpaid.some((order) => order.paymentMethod !== null),
        },
      ] as const
    })
  )
  const summaryOf = (tableId: string) => tableSummaries.get(tableId)!
  const billRequestedCount = tables.filter((table) => summaryOf(table.id).billRequested).length
  const visibleTables = tables.filter((table) => {
    const summary = summaryOf(table.id)
    if (filter === "occupied") return summary.occupied
    if (filter === "empty") return !summary.occupied
    if (filter === "bill") return summary.billRequested
    return true
  })
  // Tablet+: the panel always shows a table (the tapped one, else the first occupied one).
  // Phone: the bottom sheet opens only after a tap.
  const panelTable =
    tables.find((table) => table.id === selectedId) ??
    tables.find((table) => summaryOf(table.id).occupied) ??
    tables[0]
  const filterChips = [
    { value: "all" as const, label: t("filterAll"), count: tables.length },
    { value: "occupied" as const, label: tKds("tableInService"), count: inServiceCount },
    { value: "empty" as const, label: tKds("tableAvailable"), count: availableCount },
    { value: "bill" as const, label: t("filterBillRequested"), count: billRequestedCount },
  ]
  const timeFormatter = new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Ho_Chi_Minh",
  })

  function renderPanel(table: (typeof tables)[number]) {
    const summary = summaryOf(table.id)
    const isEditing = editingId === table.id
    const location = locale === "vi" ? table.locationVi : table.locationEn
    const readyOrderIds = selectReadyOrderIds(orders, table.id)
    return (
      <>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b-2 border-border p-5 pb-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <h2 className="truncate text-2xl font-bold text-card-foreground">
              {t("table")} {table.number}
            </h2>
            <StatusBadge occupied={summary.occupied} label={summary.occupied ? tKds("tableInService") : tKds("tableAvailable")} />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => (isEditing ? cancelEditing() : startEditing(table.id, table.number, table.locationVi, table.locationEn))}
              aria-pressed={isEditing}
              className="nb-border-sm nb-shadow-sm nb-press-sm flex h-10 items-center gap-1 rounded-xl bg-muted px-3 text-sm font-bold text-card-foreground"
            >
              <Pencil className="h-4 w-4" />
              {t("editTable")}
            </button>
            <button
              type="button"
              onClick={() => setQrOpenId(qrOpenId === table.id ? null : table.id)}
              aria-pressed={qrOpenId === table.id}
              className="nb-border-sm nb-shadow-sm nb-press-sm flex h-10 items-center gap-1 rounded-xl bg-muted px-3 text-sm font-bold text-card-foreground"
            >
              <QrCode className="h-4 w-4" />
              {t("qrCode")}
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {location && !isEditing && <p className="-mt-2 text-xs italic text-muted-foreground">{location}</p>}

          {isEditing && (
            <div className="nb-border-sm flex flex-col gap-2 rounded-xl bg-muted/60 p-4">
              <label className="text-xs font-bold text-muted-foreground" htmlFor={`table-number-${table.id}`}>
                {t("tableNumberLabel")}
              </label>
              <input
                id={`table-number-${table.id}`}
                autoFocus
                value={draftNumber}
                onChange={(e) => setDraftNumber(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") saveEditing(table.id)
                  if (e.key === "Escape") cancelEditing()
                }}
                className="nb-border-sm h-10 rounded-lg bg-card px-3 font-bold text-card-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
              <input
                value={draftLocationVi}
                onChange={(e) => setDraftLocationVi(e.target.value)}
                placeholder={t("locationViLabel")}
                aria-label={t("locationViLabel")}
                className="nb-border-sm h-10 rounded-lg bg-card px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
              <input
                value={draftLocationEn}
                onChange={(e) => setDraftLocationEn(e.target.value)}
                placeholder={t("locationEnLabel")}
                aria-label={t("locationEnLabel")}
                className="nb-border-sm h-10 rounded-lg bg-card px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
              <div className="flex gap-2 pt-1">
                <Button variant="neubrutal" size="sm" className="h-10 flex-1 gap-1.5" onClick={() => saveEditing(table.id)}>
                  <Check className="h-4 w-4" />
                  {t("save")}
                </Button>
                <Button variant="outline" size="sm" className="nb-border-sm h-10 flex-1 gap-1.5" onClick={cancelEditing}>
                  <X className="h-4 w-4" />
                  {t("cancel")}
                </Button>
              </div>
            </div>
          )}

          {qrOpenId === table.id && (
            <div className="nb-border-sm flex flex-col items-center gap-3 rounded-xl bg-muted/60 p-4">
              <div className="nb-border-sm flex h-40 w-40 items-center justify-center rounded-xl bg-card">
                {qrCodes[table.id] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={qrCodes[table.id]}
                    alt={`${t("table")} ${table.number} QR`}
                    className="h-full w-full rounded-xl object-contain p-2"
                  />
                ) : (
                  <QrCode className="h-16 w-16 text-muted-foreground" />
                )}
              </div>
              <p className="font-mono text-[10px] text-muted-foreground">{tokensById[table.id]}</p>
              <div className="flex w-full gap-2">
                <Button
                  variant="neubrutal"
                  size="sm"
                  className="h-10 flex-1 gap-1.5"
                  disabled={!qrCodes[table.id]}
                  onClick={() => downloadQr(table.number, qrCodes[table.id])}
                >
                  <Download className="h-3.5 w-3.5" />
                  {t("downloadQr")}
                </Button>
                <Button
                  variant="neubrutal"
                  size="sm"
                  className="h-10 flex-1 gap-1.5 bg-secondary"
                  onClick={() => setTableIdPendingRegen(table.id)}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {t("regenerateCode")}
                </Button>
              </div>
            </div>
          )}

          {summary.rounds.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("noRounds")}</p>
          ) : (
            summary.rounds.map((order, index) => {
              const readyCount = order.items.filter((item) => item.status === "ready").reduce((sum, item) => sum + item.quantity, 0)
              const allServed = deriveTicketStatus(order.items) === "served"
              return (
                <div key={order.id} className="nb-border-sm rounded-xl bg-muted/60 p-4">
                  <div className="mb-3 flex items-center justify-between gap-2 border-b border-border pb-2">
                    <span className="text-base font-bold text-card-foreground">
                      {t("roundLabel", { number: index + 1 })} · {timeFormatter.format(order.createdAt)}
                    </span>
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wide",
                        readyCount > 0 ? "nb-border-sm bg-accent text-accent-foreground" : "bg-card text-muted-foreground"
                      )}
                    >
                      {readyCount > 0
                        ? t("readyItemsCount", { count: readyCount })
                        : allServed
                          ? t("roundServed")
                          : tKds("itemPreparing")}
                    </span>
                  </div>
                  <ul className="space-y-2.5">
                    {order.items.map((item) => (
                      <li key={item.id} className="flex items-center justify-between gap-2 text-sm text-card-foreground">
                        <span className="min-w-0">
                          <strong className="font-semibold">{item.quantity}x</strong> {locale === "vi" ? item.nameVi : item.nameEn}
                        </span>
                        {item.unitPrice !== undefined && (
                          <span className="shrink-0 font-semibold">{formatVND(item.unitPrice * item.quantity)}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )
            })
          )}
        </div>

        <div className="shrink-0 space-y-3 border-t-2 border-ink bg-card p-5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold uppercase tracking-wide text-muted-foreground">{t("totalLabel")}</span>
            <span className="text-2xl font-extrabold text-price">{formatVND(summary.total)}</span>
          </div>
          {readyOrderIds.length > 0 && (
            <button
              type="button"
              onClick={() => void runTableAction(`${table.id}:serve`, () => serveTableReadyOrders(orders, table.id))}
              disabled={pendingActionKeys.has(`${table.id}:serve`)}
              className="nb-border nb-shadow-sm nb-press flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent text-sm font-bold text-accent-foreground disabled:opacity-60"
            >
              <ConciergeBell className="h-5 w-5" />
              {t("serveReadyItems")}
            </button>
          )}
          {SHOW_TABLE_CASH_SETTLEMENT && summary.rounds.length > 0 && (
            <ConfirmCashPayment
              className="min-h-12 w-full rounded-xl bg-primary text-sm text-primary-foreground"
              disabled={pendingActionKeys.has(`${table.id}:pay`)}
              onConfirm={() => void runTableAction(`${table.id}:pay`, () => settleTableCash(table.id))}
            />
          )}
        </div>
      </>
    )
  }

  return (
    <div className="flex h-full overflow-hidden">
      <section className="flex min-w-0 flex-1 flex-col overflow-hidden p-4 md:p-5 md:pr-4">
        <div className="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-3">
          <h2 className="hidden text-xl font-bold text-card-foreground md:block">{t("floorPlanTitle")}</h2>
          {/* Same chip row as the customer menu: shared SegmentedControl + right-edge fade. */}
          <div className="relative min-w-0 flex-1 md:flex-none">
            <SegmentedControl
              variant="chips"
              layoutId="tables-filter-pill"
              className="md:flex-wrap md:pr-1.5"
              value={filter}
              onChange={setFilter}
              options={filterChips.map((chip) => ({ value: chip.value, label: `${chip.label} ${chip.count}` }))}
            />
            <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background to-transparent md:hidden" />
          </div>
          <Button variant="neubrutal" className="hidden h-11 gap-2 rounded-full px-4 md:inline-flex" onClick={() => setShowAddForm(true)}>
            <Plus className="h-4 w-4" />
            {t("addTable")}
          </Button>
        </div>

        {error && <p className="mb-3 shrink-0 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

        {/* overflow-x-hidden + overscroll-contain: card shadows poke a few px past the
            edge, which let iOS pan this scroller sideways and rubber-band it.
            pt-1/pl-1 (+ matching negative margin) reserves clearance for the
            selected card's -translate-x-0.5 -translate-y-0.5 lift so its top/left
            borders are never sheared off by the scroll clip. */}
        <div className="-mt-1 -ml-1 min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain pt-1 pr-1.5 pb-24 pl-1 md:pb-4">
          <MotionConfig reducedMotion="user">
          <motion.div layout className="grid grid-cols-2 gap-3 md:gap-3.5 lg:grid-cols-3">
            <AnimatePresence initial={false} mode="popLayout">
            {visibleTables.map((table) => {
              const summary = summaryOf(table.id)
              const selected = panelTable?.id === table.id
              return (
                <motion.button
                  key={table.id}
                  layout
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ duration: 0.18, ease: "easeOut" }}
                  type="button"
                  onClick={() => setSelectedId(table.id)}
                  aria-pressed={selected}
                  className={cn(
                    // Same border width selected or not (no 0.5px content jump); selection lifts the card instead.
                    "nb-border-sm flex min-h-[126px] min-w-0 flex-col justify-between rounded-xl p-3 text-left transition-[background-color,box-shadow,translate] duration-200 md:min-h-32 md:p-3.5",
                    selected
                      ? "-translate-x-0.5 -translate-y-0.5 bg-primary/10 shadow-[4px_4px_0_var(--ink)]"
                      : cn("shadow-[2px_2px_0_var(--ink)] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none", summary.occupied ? "bg-card hover:bg-muted/60" : "bg-muted/60 hover:bg-muted")
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-1 md:items-start md:gap-2">
                    <span className="min-w-0 truncate text-base font-extrabold text-card-foreground md:text-lg md:font-bold">
                      {t("table")} {table.number}
                    </span>
                    <StatusBadge
                      occupied={summary.occupied}
                      selected={selected}
                      label={summary.occupied ? tKds("tableInService") : tKds("tableAvailable")}
                    />
                  </div>
                  <div className="mt-2">
                    {summary.occupied && summary.rounds.length === 0 ? (
                      <p className="text-sm text-muted-foreground">{t("noOrdersYet")}</p>
                    ) : summary.occupied ? (
                      <>
                        <p className="text-lg font-extrabold text-card-foreground md:text-xl md:font-bold">{formatVND(summary.total)}</p>
                        {(summary.readyItemCount > 0 || summary.billRequested) && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {summary.readyItemCount > 0 && (
                              <span className="nb-border-sm rounded-lg bg-accent px-2 py-0.5 text-[11px] font-extrabold text-accent-foreground">
                                {t("readyItemsCount", { count: summary.readyItemCount })}
                              </span>
                            )}
                            {summary.billRequested && (
                              <span className="nb-border-sm rounded-lg bg-destructive/15 px-2 py-0.5 text-[11px] font-extrabold text-destructive">
                                {t("filterBillRequested")}
                              </span>
                            )}
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="text-sm text-muted-foreground">{t("readyToServe")}</p>
                    )}
                  </div>
                </motion.button>
              )
            })}
            </AnimatePresence>
          </motion.div>
          </MotionConfig>
        </div>
      </section>

      {panelTable && isTabletUp && (
        <aside
          aria-label={`${t("table")} ${panelTable.number}`}
          className="flex h-full w-[380px] shrink-0 flex-col border-l-2 border-ink bg-card lg:w-[420px]"
        >
          {/* Cross-fade the panel when switching tables instead of swapping content in one frame. */}
          <motion.div
            key={panelTable.id}
            initial={{ opacity: 0, x: 12 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="flex min-h-0 flex-1 flex-col"
          >
            {renderPanel(panelTable)}
          </motion.div>
        </aside>
      )}
      {panelTable && !isTabletUp && selectedId !== null && (
        <BottomSheet onClose={() => setSelectedId(null)}>
          <DialogTitle className="sr-only">
            {t("table")} {panelTable.number}
          </DialogTitle>
          <div className="flex justify-center pt-2" aria-hidden>
            <span className="h-1.5 w-12 rounded-full bg-border" />
          </div>
          <div className="flex max-h-[80dvh] flex-col">{renderPanel(panelTable)}</div>
        </BottomSheet>
      )}

      {/* Phone: floating add-table button (tablet+ has it in the toolbar). */}
      <button
        type="button"
        onClick={() => setShowAddForm(true)}
        aria-label={t("addTable")}
        className="nb-border nb-shadow nb-press fixed bottom-6 right-5 z-30 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground md:hidden"
      >
        <Plus className="h-6 w-6" />
      </button>

      <ConfirmDialog
        open={tableIdPendingRegen !== null}
        onOpenChange={(open) => {
          if (!open) setTableIdPendingRegen(null)
        }}
        destructive
        title={t("regenerateConfirmTitle")}
        description={t("regenerateConfirmBody", {
          table: tables.find((table) => table.id === tableIdPendingRegen)?.number ?? "",
        })}
        confirmLabel={t("regenerateCode")}
        onConfirm={async () => {
          const id = tableIdPendingRegen
          if (!id) return
          try {
            const updated = await regenerateToken(id)
            if (updated.qrToken) {
              setTokensById((prev) => ({ ...prev, [id]: updated.qrToken! }))
            }
          } catch (err) {
            setError(t("updateError"))
            // Rethrow so ConfirmDialog's own catch keeps the dialog open
            // and shows the failure, instead of closing as if it worked.
            throw err
          }
        }}
      />

      {showAddForm && (
        <TableForm
          onCancel={() => setShowAddForm(false)}
          onSave={async (input) => {
            await addTable(input)
            setShowAddForm(false)
          }}
        />
      )}
    </div>
  )
}

function StatusBadge({ occupied, selected, label }: { occupied: boolean; selected?: boolean; label: string }) {
  return (
    <span
      className={cn(
        "shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-extrabold md:px-2.5 md:uppercase md:tracking-wide",
        selected && occupied
          ? "bg-primary text-primary-foreground"
          : occupied
            ? "bg-secondary text-secondary-foreground"
            : "border border-border bg-muted text-muted-foreground"
      )}
    >
      {label}
    </span>
  )
}
