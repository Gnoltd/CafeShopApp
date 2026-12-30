"use client"

import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Banknote, Check, CheckCircle2, Coffee, MessageSquareQuote, QrCode, ShoppingBag, Undo2, Utensils } from "lucide-react"
import { cn } from "@/lib/utils"
import { formatOrderId, formatVND } from "@/lib/format"
import { SegmentedControl } from "@/components/motion/segmented-control"
import { PREV_ITEM_STATUS } from "@/hooks/useKitchenOrders"
import type { KdsStatus, KdsOrder } from "@/hooks/useKitchenOrders"
import type { RealPaymentMethod } from "@/lib/supabase/order-mapping"

const COLUMNS: { status: KdsStatus; key: "columnNew" | "columnPreparing" | "columnReady"; dot: string }[] = [
  { status: "paid", key: "columnNew", dot: "bg-primary" },
  { status: "preparing", key: "columnPreparing", dot: "bg-amber-600" },
  { status: "ready", key: "columnReady", dot: "bg-success" },
]

export function formatElapsed(createdAt: number, now: number) {
  const seconds = Math.max(0, Math.floor((now - createdAt) / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

export type UrgencyLevel = "normal" | "warning" | "critical"

export function urgencyLevelFor(createdAt: number, now: number): UrgencyLevel {
  const minutes = (now - createdAt) / 60000
  return minutes >= 15 ? "critical" : minutes >= 10 ? "warning" : "normal"
}

export type PaymentAction = "confirm-payment" | null

// The old "confirm-pickup-cash" branch (pending_payment + pickup + cash --
// the pre-serve cash confirmation for a Pickup order placed through the
// old individual Pay-Now checkout) is gone: Pickup as an order type and
// the individual cart/checkout flow that could ever create a
// "pending_payment" order were both deleted earlier in this rebuild
// (every order now places through place_table_round, dine-in only,
// always landing at "pending" -- never "pending_payment"). That combination
// of conditions can no longer occur, so the branch was removed rather than
// simplified.
export function paymentActionForOrder(order: KdsOrder): PaymentAction {
  if (order.status === "served" && order.paymentStatus === "pending") return "confirm-payment"
  return null
}

// The item furthest along the preparing->ready->served sequence -- the one
// a mis-tap most likely just advanced. Mirrors `next` (the first
// not-yet-served item the main CTA advances) from the opposite end, so a
// single "back" affordance stays meaningful without tracking a full
// per-item undo history.
export function regressTargetFor(order: KdsOrder) {
  return [...order.items].reverse().find((item) => PREV_ITEM_STATUS[item.status] !== null) ?? null
}

/**
 * While a ticket is actively being prepared, keeps unfinished items (`preparing`)
 * pinned at the top and sinks already-ticked items (`ready`/`served`) to the bottom
 * (stable order within each group) so baristas never have to scroll past done drinks.
 */
export function sortTicketItemsForDisplay(
  items: KdsOrder["items"],
  isPreparing: boolean
): KdsOrder["items"] {
  if (!isPreparing) return items
  return [
    ...items.filter((item) => item.status === "preparing"),
    ...items.filter((item) => item.status !== "preparing"),
  ]
}

export function itemOptionsText(item: KdsOrder["items"][number], locale: string): string {
  const parts: string[] = []
  if (item.sizeName) parts.push(item.sizeName)
  for (const modifier of item.modifierNames) parts.push(locale === "vi" ? modifier.nameVi : modifier.nameEn)
  return parts.join(" · ")
}

export type BoardTicket = {
  order: KdsOrder
  mergedOrders: KdsOrder[]
}

/**
 * Groups served, unpaid dine-in orders belonging to the same table into a
 * single consolidated payment ticket so staff can hand over multiple rounds
 * during a meal and collect one merged QR / cash bill at the end.
 */
export function consolidateServedTickets(orders: KdsOrder[]): BoardTicket[] {
  const result: BoardTicket[] = []
  const servedByTable = new Map<string, KdsOrder[]>()
  const slotByTable = new Map<string, number>()

  for (const order of orders) {
    if (
      order.orderType === "dine-in" &&
      order.status === "served" &&
      order.paymentStatus === "pending" &&
      order.tableId
    ) {
      const existing = servedByTable.get(order.tableId)
      if (existing) {
        existing.push(order)
      } else {
        servedByTable.set(order.tableId, [order])
        slotByTable.set(order.tableId, result.length)
        result.push({ order, mergedOrders: [order] })
      }
    } else {
      result.push({ order, mergedOrders: [order] })
    }
  }

  for (const [tableId, group] of servedByTable.entries()) {
    const sorted = [...group].sort((a, b) => a.createdAt - b.createdAt)
    const primary = sorted[0]!
    const merged: KdsOrder =
      sorted.length === 1
        ? primary
        : {
            ...primary,
            items: sorted.flatMap((o) => o.items),
            total: sorted.reduce((sum, o) => sum + o.total, 0),
          }
    result[slotByTable.get(tableId)!] = { order: merged, mergedOrders: sorted }
  }

  // Put tickets still needing completion confirmation ("ready") FIRST,
  // and tickets already served & awaiting payment ("served") AFTER.
  return [
    ...result.filter((ticket) => ticket.order.status !== "served"),
    ...result.filter((ticket) => ticket.order.status === "served"),
  ]
}

function ticketsFor(orders: KdsOrder[], status: KdsStatus): BoardTicket[] {
  const filtered = orders.filter(
    (order) =>
      order.status === status ||
      (status === "paid" && order.status === "pending_payment") ||
      (status === "ready" && order.status === "served")
  )
  return status === "ready"
    ? consolidateServedTickets(filtered)
    : filtered.map((order) => ({ order, mergedOrders: [order] }))
}

export function KitchenBoard({
  orders,
  now,
  onAdvanceItem,
  onRegressItem,
  onHandOver,
  isItemPending,
  onConfirmPayment,
  onConfirmOrder,
}: {
  orders: KdsOrder[]
  now: number
  onAdvanceItem: (orderId: string, itemId: string) => void
  onRegressItem: (orderId: string, itemId: string) => void
  onHandOver: (orderId: string) => void
  isItemPending: (orderId: string, itemId: string) => boolean
  onConfirmPayment: (order: KdsOrder, method: RealPaymentMethod, mergedOrders?: KdsOrder[]) => void | Promise<void>
  onConfirmOrder: (orderId: string) => void
}) {
  const t = useTranslations("KitchenDisplay")
  const locale = useLocale()
  const [mobileColumn, setMobileColumn] = useState<KdsStatus>("paid")

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="shrink-0 border-y-2 border-ink bg-background px-4 py-2 md:hidden">
        <SegmentedControl
          variant="tabs"
          layoutId="kds-mobile-columns"
          value={mobileColumn}
          onChange={setMobileColumn}
          options={COLUMNS.map(({ status, key }) => ({ value: status, label: t(key), badge: ticketsFor(orders, status).length }))}
        />
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-3">
        {COLUMNS.map((column, index) => {
          const tickets = ticketsFor(orders, column.status)
          return (
            <section
              key={column.status}
              className={cn(
                "min-h-0 flex-col overflow-hidden border-border md:flex md:border-r-2",
                index === 2 && "md:border-r-0",
                mobileColumn === column.status ? "flex" : "hidden md:flex"
              )}
            >
              <header className="hidden shrink-0 items-center gap-2.5 border-b-[2.5px] border-ink bg-chip px-4 py-3 md:flex">
                <span className={cn("size-2.5 rounded-sm", column.dot)} />
                <h2 className="flex-1 text-[13px] font-extrabold">{t(column.key)}</h2>
                <span className="nb-border-sm rounded-full bg-card px-2 py-0.5 text-xs font-extrabold">{tickets.length}</span>
              </header>
              <div className="kds-col flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-3 pb-4 md:gap-3 md:p-3.5">
                {tickets.length === 0 && (
                  <div className="flex flex-col items-center gap-2 rounded-xl border-[2.5px] border-dashed border-border px-4 py-7 text-center text-xs font-bold text-muted-foreground">
                    <Coffee className="size-6" />
                    {t("empty")}
                  </div>
                )}
                {tickets.map(({ order, mergedOrders }) => (
                  <Ticket
                    key={order.id}
                    order={order}
                    mergedOrders={mergedOrders}
                    now={now}
                    locale={locale}
                    onAdvanceItem={onAdvanceItem}
                    onRegressItem={onRegressItem}
                    onHandOver={onHandOver}
                    isItemPending={isItemPending}
                    onConfirmPayment={onConfirmPayment}
                    onConfirmOrder={onConfirmOrder}
                  />
                ))}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}

function Ticket({
  order,
  mergedOrders,
  now,
  locale,
  onAdvanceItem,
  onRegressItem,
  onHandOver,
  isItemPending,
  onConfirmPayment,
  onConfirmOrder,
}: {
  order: KdsOrder
  mergedOrders: KdsOrder[]
  now: number
  locale: string
  onAdvanceItem: (orderId: string, itemId: string) => void
  onRegressItem: (orderId: string, itemId: string) => void
  onHandOver: (orderId: string) => void
  isItemPending: (orderId: string, itemId: string) => boolean
  onConfirmPayment: (order: KdsOrder, method: RealPaymentMethod, mergedOrders?: KdsOrder[]) => void | Promise<void>
  onConfirmOrder: (orderId: string) => void
}) {
  const t = useTranslations("KitchenDisplay")
  // Local only: "Xác nhận hoàn thành" opens the QR / cash choice; nothing is written until a method is picked.
  const [isPaying, setIsPaying] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const done = order.items.filter((item) => item.status !== "preparing").length
  const late = now - order.createdAt >= 600000
  const isNew = order.status === "paid" || order.status === "pending_payment"
  const isPreparing = order.status === "preparing"
  const isUnpaid = order.paymentStatus !== "paid"
  const showPayment = (order.status === "ready" && isUnpaid && isPaying) || paymentActionForOrder(order) === "confirm-payment"
  const regressTarget = regressTargetFor(order)
  const undoTarget = regressTarget && regressTarget.status === "ready" ? regressTarget : null

  async function pay(method: RealPaymentMethod) {
    setIsSubmitting(true)
    try {
      if (mergedOrders.length > 1) {
        await onConfirmPayment(order, method, mergedOrders)
      } else {
        await onConfirmPayment(order, method)
      }
    } finally {
      setIsSubmitting(false)
      setIsPaying(false)
    }
  }

  return (
    <article className="nb-border nb-shadow flex flex-col gap-3 rounded-xl bg-card p-3.5 md:p-3 md:shadow-[2px_2px_0_var(--ink)]">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[22px] leading-none font-extrabold tabular-nums md:text-[17px]">#{formatOrderId(order.id)}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                "nb-border-sm inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold",
                order.orderType === "pickup" ? "bg-chip" : "bg-accent text-accent-foreground"
              )}
            >
              {order.orderType === "pickup" ? <ShoppingBag className="size-3" /> : <Utensils className="size-3" />}
              {order.orderType === "pickup" ? t("pickup") : t("table", { table: order.table ?? "" })}
            </span>
            {mergedOrders.length > 1 && (
              <span className="nb-border-sm inline-flex items-center rounded-full bg-warn/20 px-2 py-0.5 text-[10px] font-extrabold text-card-foreground">
                {t("mergedRoundsBadge", { count: mergedOrders.length })}
              </span>
            )}
            {order.status === "served" && isUnpaid && (
              <span className="nb-border-sm inline-flex items-center rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-extrabold text-primary">
                {t("awaitingPaymentBadge")}
              </span>
            )}
            <span className="text-[11px] font-semibold text-muted-foreground">
              {new Date(order.createdAt).toLocaleTimeString(locale === "vi" ? "vi-VN" : "en-US", {
                hour: "2-digit",
                minute: "2-digit",
                timeZone: "Asia/Ho_Chi_Minh",
              })}
            </span>
          </div>
        </div>
        <div className="text-right">
          <p className={cn("text-xl leading-none font-extrabold", late ? "text-destructive" : "text-card-foreground")}>
            {formatElapsed(order.createdAt, now)}
          </p>
          {!isNew && (
            <p className="mt-1 text-[10px] font-bold text-muted-foreground">
              {done}/{order.items.length} {t("itemsLabel")}
            </p>
          )}
        </div>
      </div>

      {isPreparing && (
        <div className="nb-border-sm h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div className="h-full bg-success transition-[width] duration-200" style={{ width: `${(done / Math.max(1, order.items.length)) * 100}%` }} />
        </div>
      )}

      <div className="flex flex-col gap-2">
        {sortTicketItemsForDisplay(order.items, isPreparing).map((item) => {
          const checked = item.status !== "preparing"
          const optionsText = itemOptionsText(item, locale)
          // New tickets are read-only until confirmed; after that a tap ticks
          // (preparing -> ready) or unticks (ready -> preparing). Served items stay put.
          const toggleable = !isNew && !showPayment && item.status !== "served"
          const name = (
            <span className={cn("min-w-0 flex-1 text-[15px] font-bold leading-snug md:text-sm", checked && !isNew && "text-muted-foreground line-through")}>
              {item.quantity}× {locale === "vi" ? item.nameVi : item.nameEn}
              {optionsText && <span className="mt-0.5 block text-[11px] font-semibold text-muted-foreground no-underline">{optionsText}</span>}
            </span>
          )
          return (
            <div key={item.id} className="flex flex-col gap-1.5">
              {isNew ? (
                <div className="flex items-start gap-2 rounded-xl bg-muted/60 px-2.5 py-2">{name}</div>
              ) : (
                <button
                  type="button"
                  aria-pressed={checked}
                  onClick={() => (item.status === "preparing" ? onAdvanceItem(order.id, item.id) : onRegressItem(order.id, item.id))}
                  disabled={!toggleable || isItemPending(order.id, item.id)}
                  className={cn(
                    "nb-border-sm nb-press-sm flex min-h-[52px] items-start gap-2.5 rounded-xl p-2.5 text-left transition-colors disabled:pointer-events-none",
                    checked ? "bg-success/15" : "bg-card hover:bg-muted"
                  )}
                >
                  <span
                    className={cn(
                      "nb-border-sm mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md",
                      checked ? "bg-success text-white" : "bg-card"
                    )}
                  >
                    {checked && <Check className="size-4" />}
                  </span>
                  {name}
                </button>
              )}
              {item.note && (
                <div className="nb-border-sm ml-7 flex items-start gap-2 rounded-md bg-warn/15 px-2.5 py-1.5">
                  <MessageSquareQuote className="mt-0.5 size-3.5 shrink-0 text-warn" />
                  <span className="text-[11px] font-bold leading-tight">{item.note}</span>
                </div>
              )}
            </div>
          )
        })}
      </div>

      {isNew ? (
        <button
          type="button"
          onClick={() => onConfirmOrder(order.id)}
          className="nb-border nb-shadow-sm nb-press flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary text-sm font-extrabold tracking-wide text-primary-foreground uppercase"
        >
          <Check className="size-5" />
          {t("confirmOrder")}
        </button>
      ) : showPayment ? (
        <div className="flex flex-col gap-2">
          <p className="text-center text-[13px] font-extrabold tabular-nums">{t("collectPayment", { total: formatVND(order.total) })}</p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => pay("qr")}
              className="nb-border-sm nb-shadow-sm nb-press flex min-h-12 items-center justify-center gap-1.5 rounded-xl bg-primary text-sm font-bold text-primary-foreground disabled:opacity-50"
            >
              <QrCode className="size-5" />
              {t("payQr")}
            </button>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => pay("cash")}
              className="nb-border-sm nb-shadow-sm nb-press flex min-h-12 items-center justify-center gap-1.5 rounded-xl bg-success text-sm font-bold text-white disabled:opacity-50"
            >
              <Banknote className="size-5" />
              {t("payCash")}
            </button>
          </div>
          {order.status === "ready" && (
            <button type="button" onClick={() => setIsPaying(false)} className="min-h-11 self-center px-3 text-xs font-bold text-muted-foreground underline">
              {t("cancel")}
            </button>
          )}
        </div>
      ) : order.status === "ready" ? (
        <button
          type="button"
          // Dine-in unpaid rounds hand over straight into the table's consolidated
          // "Chờ thanh toán" card (merging rounds on the same table). Already-paid
          // orders also hand over directly; legacy unpaid pickup opens QR / cash inline.
          onClick={() => (isUnpaid && order.orderType === "pickup" ? setIsPaying(true) : onHandOver(order.id))}
          className="nb-border nb-shadow-sm nb-press flex min-h-12 items-center justify-center gap-2 rounded-xl bg-success text-sm font-extrabold tracking-wide text-white uppercase"
        >
          <CheckCircle2 className="size-5" />
          {t("confirmComplete")}
        </button>
      ) : isPreparing ? (
        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            onClick={() => undoTarget && onRegressItem(order.id, undoTarget.id)}
            disabled={!undoTarget || isItemPending(order.id, undoTarget.id)}
            className="nb-border-sm nb-shadow-sm nb-press flex min-h-12 items-center justify-center gap-2 rounded-xl bg-card text-sm font-bold hover:bg-muted disabled:opacity-40"
          >
            <Undo2 className="size-5" />
            {t("undoTick")}
          </button>
          <p className="text-center text-[11px] font-medium text-muted-foreground">{t("autoReadyHint")}</p>
        </div>
      ) : null}
    </article>
  )
}
