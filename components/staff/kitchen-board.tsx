"use client"

import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Check, Coffee, CornerUpLeft, MessageSquareQuote, ShoppingBag, Utensils } from "lucide-react"
import { cn } from "@/lib/utils"
import { formatOrderId } from "@/lib/format"
import { SegmentedControl } from "@/components/motion/segmented-control"
import { PREV_ITEM_STATUS } from "@/hooks/useKitchenOrders"
import type { KdsStatus, KdsOrder } from "@/hooks/useKitchenOrders"
import { ConfirmCashPayment } from "@/components/staff/confirm-cash-payment"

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

export function itemOptionsText(item: KdsOrder["items"][number], locale: string): string {
  const parts: string[] = []
  if (item.sizeName) parts.push(item.sizeName)
  for (const modifier of item.modifierNames) parts.push(locale === "vi" ? modifier.nameVi : modifier.nameEn)
  return parts.join(" · ")
}

function ticketsFor(orders: KdsOrder[], status: KdsStatus) {
  return orders.filter(
    (order) =>
      order.status === status ||
      (status === "paid" && order.status === "pending_payment") ||
      (status === "ready" && order.status === "served")
  )
}

export function KitchenBoard({
  orders,
  now,
  onAdvanceItem,
  onRegressItem,
  onHandOver,
  isItemPending,
  onConfirmPayment,
}: {
  orders: KdsOrder[]
  now: number
  onAdvanceItem: (orderId: string, itemId: string) => void
  onRegressItem: (orderId: string, itemId: string) => void
  onHandOver: (orderId: string) => void
  isItemPending: (orderId: string, itemId: string) => boolean
  onConfirmPayment: (order: KdsOrder) => void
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
                {tickets.map((order) => (
                  <Ticket
                    key={order.id}
                    order={order}
                    now={now}
                    locale={locale}
                    onAdvanceItem={onAdvanceItem}
                    onRegressItem={onRegressItem}
                    onHandOver={onHandOver}
                    isItemPending={isItemPending}
                    onConfirmPayment={onConfirmPayment}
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
  now,
  locale,
  onAdvanceItem,
  onRegressItem,
  onHandOver,
  isItemPending,
  onConfirmPayment,
}: {
  order: KdsOrder
  now: number
  locale: string
  onAdvanceItem: (orderId: string, itemId: string) => void
  onRegressItem: (orderId: string, itemId: string) => void
  onHandOver: (orderId: string) => void
  isItemPending: (orderId: string, itemId: string) => boolean
  onConfirmPayment: (order: KdsOrder) => void
}) {
  const t = useTranslations("KitchenDisplay")
  const done = order.items.filter((item) => item.status !== "preparing").length
  const late = now - order.createdAt >= 600000
  const paymentAction = paymentActionForOrder(order)
  const regressTarget = regressTargetFor(order)

  return (
    <article className="nb-border nb-shadow flex flex-col gap-3 rounded-xl bg-card p-3.5 md:p-3 md:shadow-[2px_2px_0_var(--ink)]">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[22px] leading-none font-extrabold tabular-nums md:text-[17px]">#{formatOrderId(order.id)}</p>
          <div className="mt-1.5 flex items-center gap-1.5">
            <span
              className={cn(
                "nb-border-sm inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold",
                order.orderType === "pickup" ? "bg-chip" : "bg-accent text-accent-foreground"
              )}
            >
              {order.orderType === "pickup" ? <ShoppingBag className="size-3" /> : <Utensils className="size-3" />}
              {order.orderType === "pickup" ? t("pickup") : t("table", { table: order.table ?? "" })}
            </span>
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
          <p className="mt-1 text-[10px] font-bold text-muted-foreground">
            {done}/{order.items.length} {t("itemsLabel")}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-2.5">
        {order.items.map((item) => {
          // One tap, straight to done-looking (green/checked/struck) --
          // matches the reference's per-item checklist exactly. The real
          // status underneath is "ready", not "served" (see
          // NEXT_ITEM_STATUS's comment for why) -- visually identical
          // either way, so the checkbox only cares whether it's still
          // "preparing" or not.
          const done = item.status !== "preparing"
          const optionsText = itemOptionsText(item, locale)
          return (
            <div key={item.id} className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => onAdvanceItem(order.id, item.id)}
                disabled={done || order.status === "pending_payment" || isItemPending(order.id, item.id)}
                className="nb-border-sm flex min-h-12 items-start gap-2.5 rounded-xl bg-muted p-2.5 text-left disabled:pointer-events-none md:min-h-0 md:gap-2 md:rounded-none md:border-0 md:bg-transparent md:p-0"
              >
                <span
                  className={cn(
                    "nb-border-sm mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md md:size-5 md:rounded-[5px]",
                    done ? "bg-success text-white" : "bg-card"
                  )}
                >
                  {done && <Check className="size-3" />}
                </span>
                <span className={cn("min-w-0 flex-1 text-[15px] font-bold leading-snug md:text-sm md:font-extrabold md:leading-tight", done && "text-muted-foreground line-through")}>
                  {item.quantity}× {locale === "vi" ? item.nameVi : item.nameEn}
                  {optionsText && (
                    <span className="mt-0.5 block text-[11px] font-semibold text-muted-foreground no-underline">{optionsText}</span>
                  )}
                </span>
              </button>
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

      {paymentAction === "confirm-payment" ? (
        <ConfirmCashPayment onConfirm={() => onConfirmPayment(order)} />
      ) : order.status === "ready" ? (
        // Every item is "ready" -- the one deliberate tap that hands the
        // whole order over (and, if already paid, is what actually
        // completes it). Never an automatic side effect of the last
        // per-item tap; see NEXT_ITEM_STATUS's comment for why that
        // distinction is the whole point of this branch.
        <div className="flex items-center gap-2">
          {regressTarget && (
            <button
              type="button"
              onClick={() => onRegressItem(order.id, regressTarget.id)}
              disabled={isItemPending(order.id, regressTarget.id)}
              aria-label={t("undoItem")}
              title={t("undoItem")}
              className="nb-border nb-shadow-sm nb-press flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-card text-muted-foreground disabled:opacity-40 md:h-10 md:w-10 md:rounded-lg"
            >
              <CornerUpLeft className="size-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onHandOver(order.id)}
            className="nb-border nb-shadow nb-press h-12 flex-1 rounded-xl bg-success text-sm font-extrabold uppercase tracking-wider text-white md:h-10 md:rounded-lg md:text-xs md:tracking-wide"
          >
            {t("markServed")}
          </button>
        </div>
      ) : regressTarget ? (
        // Some items are still "preparing" -- each item's own row above is
        // the only way to advance it (tapping it directly). This ticket-level
        // control is undo-only here on purpose: a bottom-of-card "advance"
        // button used to silently tick whichever item happened to be first
        // in line, which looked like "move this order to Preparing" but
        // actually marked a specific, arbitrary drink done -- a real bug,
        // not a shortcut worth keeping.
        <button
          type="button"
          onClick={() => onRegressItem(order.id, regressTarget.id)}
          disabled={isItemPending(order.id, regressTarget.id)}
          aria-label={t("undoItem")}
          title={t("undoItem")}
          className="nb-border nb-shadow-sm nb-press flex h-12 w-12 shrink-0 items-center justify-center self-start rounded-xl bg-card text-muted-foreground disabled:opacity-40 md:h-10 md:w-10 md:rounded-lg"
        >
          <CornerUpLeft className="size-4" />
        </button>
      ) : null}
    </article>
  )
}
