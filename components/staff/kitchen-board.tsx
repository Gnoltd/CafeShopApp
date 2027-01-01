"use client"

import { useMemo, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Banknote, Check, CheckCircle2, Coffee, MessageSquareQuote, QrCode, ShoppingBag, Undo2, Utensils, XCircle } from "lucide-react"
import { cn } from "@/lib/utils"
import { formatOrderId, formatVND } from "@/lib/format"
import { SegmentedControl } from "@/components/motion/segmented-control"
import { FormDialog } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { KdsStatus, KdsOrder } from "@/hooks/useKitchenOrders"
import type { RealPaymentMethod } from "@/lib/supabase/order-mapping"
import {
  buildKdsBoardColumns,
  consolidateServedTickets,
  formatElapsed,
  itemOptionsText,
  paymentActionForOrder,
  regressTargetFor,
  sortTicketItemsForDisplay,
  urgencyLevelFor,
  type BoardTicket,
  type PaymentAction,
  type UrgencyLevel,
} from "@/lib/kds-ticket-model"

export {
  consolidateServedTickets,
  formatElapsed,
  itemOptionsText,
  paymentActionForOrder,
  regressTargetFor,
  sortTicketItemsForDisplay,
  urgencyLevelFor,
  type BoardTicket,
  type PaymentAction,
  type UrgencyLevel,
}

const COLUMNS: { status: KdsStatus; key: "columnNew" | "columnPreparing" | "columnReady"; dot: string }[] = [
  { status: "paid", key: "columnNew", dot: "bg-primary" },
  { status: "preparing", key: "columnPreparing", dot: "bg-amber-600" },
  { status: "ready", key: "columnReady", dot: "bg-success" },
]

export function KitchenBoard({
  orders,
  now,
  onAdvanceItem,
  onRegressItem,
  onHandOver,
  isItemPending,
  onConfirmPayment,
  onConfirmOrder,
  onCancelOrder,
}: {
  orders: KdsOrder[]
  now: number
  onAdvanceItem: (orderId: string, itemId: string) => void
  onRegressItem: (orderId: string, itemId: string) => void
  onHandOver: (orderId: string) => void
  isItemPending: (orderId: string, itemId: string) => boolean
  onConfirmPayment: (
    order: KdsOrder,
    method: RealPaymentMethod,
    mergedOrders?: KdsOrder[],
    amountReceived?: number
  ) => void | Promise<void>
  onConfirmOrder: (orderId: string) => void
  onCancelOrder?: (orderId: string, reason: string) => void | Promise<void>
}) {
  const t = useTranslations("KitchenDisplay")
  const locale = useLocale()
  const [mobileColumn, setMobileColumn] = useState<KdsStatus>("paid")
  const [cancelTarget, setCancelTarget] = useState<KdsOrder | null>(null)
  const [cancelReason, setCancelReason] = useState("")
  const [isCancelling, setIsCancelling] = useState(false)
  const boardColumns = useMemo(() => buildKdsBoardColumns(orders), [orders])

  const presetReasons = [
    t("cancelPresetCustomerChanged"),
    t("cancelPresetOutOfStock"),
    t("cancelPresetMistake"),
  ]

  async function submitCancel() {
    if (!cancelTarget || !onCancelOrder) return
    const trimmed = cancelReason.trim()
    if (trimmed.length < 3) return
    setIsCancelling(true)
    try {
      await onCancelOrder(cancelTarget.id, trimmed)
      setCancelTarget(null)
      setCancelReason("")
    } catch {
      // The parent already surfaced the mapped error; keep the dialog open so staff can retry.
    } finally {
      setIsCancelling(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="shrink-0 border-y-2 border-ink bg-background px-4 py-2 md:hidden">
        <SegmentedControl
          variant="tabs"
          layoutId="kds-mobile-columns"
          value={mobileColumn}
          onChange={setMobileColumn}
          options={COLUMNS.map(({ status, key }) => ({ value: status, label: t(key), badge: boardColumns[status].length }))}
        />
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-3">
        {COLUMNS.map((column, index) => {
          const tickets = boardColumns[column.status]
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
                    onRequestCancel={
                      onCancelOrder
                        ? (target) => {
                            setCancelTarget(target)
                            setCancelReason("")
                          }
                        : undefined
                    }
                  />
                ))}
              </div>
            </section>
          )
        })}
      </div>
      {cancelTarget && (
        <FormDialog
          onClose={() => {
            if (!isCancelling) {
              setCancelTarget(null)
              setCancelReason("")
            }
          }}
          size="md"
          title={t("cancelOrderTitle", { id: formatOrderId(cancelTarget.id) })}
          isBusy={isCancelling}
          footer={
            <>
              <Button
                variant="neubrutal"
                className="bg-card text-foreground"
                disabled={isCancelling}
                onClick={() => {
                  setCancelTarget(null)
                  setCancelReason("")
                }}
              >
                {t("cancel")}
              </Button>
              <Button
                variant="neubrutal"
                className="bg-destructive text-white"
                disabled={isCancelling || cancelReason.trim().length < 3}
                onClick={submitCancel}
              >
                {t("confirmCancelOrder")}
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted-foreground">
            {cancelTarget.status === "served"
              ? t("cancelServedWarning")
              : t("cancelOrderHint")}
          </p>
          <div className="flex flex-wrap gap-2">
            {presetReasons.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setCancelReason(preset)}
                className={cn(
                  "nb-border-sm rounded-full px-3 py-1.5 text-xs font-bold transition-colors",
                  cancelReason === preset
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-card-foreground hover:bg-muted/80"
                )}
              >
                {preset}
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="cancel-order-reason" className="text-xs font-bold text-muted-foreground">
              {t("cancelReasonLabel")}
            </label>
            <Input
              id="cancel-order-reason"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder={t("cancelReasonPlaceholder")}
              maxLength={300}
              className="h-10"
            />
          </div>
        </FormDialog>
      )}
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
  onRequestCancel,
}: {
  order: KdsOrder
  mergedOrders: KdsOrder[]
  now: number
  locale: string
  onAdvanceItem: (orderId: string, itemId: string) => void
  onRegressItem: (orderId: string, itemId: string) => void
  onHandOver: (orderId: string) => void
  isItemPending: (orderId: string, itemId: string) => boolean
  onConfirmPayment: (
    order: KdsOrder,
    method: RealPaymentMethod,
    mergedOrders?: KdsOrder[],
    amountReceived?: number
  ) => void | Promise<void>
  onConfirmOrder: (orderId: string) => void
  onRequestCancel?: (order: KdsOrder) => void
}) {
  const t = useTranslations("KitchenDisplay")
  // Local only: "Xác nhận hoàn thành" opens the QR / cash choice; nothing is written until a method is picked.
  const [isPaying, setIsPaying] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [cashTenderedInput, setCashTenderedInput] = useState("")
  const [cashInputError, setCashInputError] = useState<string | null>(null)
  const done = order.items.filter((item) => item.status !== "preparing").length
  const late = now - order.createdAt >= 600000
  const isNew = order.status === "paid" || order.status === "pending_payment"
  const isPreparing = order.status === "preparing"
  const isUnpaid = order.paymentStatus !== "paid"
  const showPayment = (order.status === "ready" && isUnpaid && isPaying) || paymentActionForOrder(order) === "confirm-payment"
  const regressTarget = regressTargetFor(order)
  const undoTarget = regressTarget && regressTarget.status === "ready" ? regressTarget : null

  const trimmedCash = cashTenderedInput.replace(/[^\d]/g, "")
  const parsedCash = trimmedCash.length > 0 ? Number.parseInt(trimmedCash, 10) : undefined
  const changeAmount =
    parsedCash !== undefined && Number.isFinite(parsedCash) && parsedCash >= order.total
      ? parsedCash - order.total
      : null

  async function pay(method: RealPaymentMethod) {
    setCashInputError(null)
    if (method === "cash" && parsedCash !== undefined) {
      if (!Number.isFinite(parsedCash) || parsedCash < order.total) {
        setCashInputError(t("insufficientCashError"))
        return
      }
    }
    const explicitAmount = method === "cash" ? parsedCash : undefined
    setIsSubmitting(true)
    try {
      if (mergedOrders.length > 1) {
        if (explicitAmount !== undefined) {
          await onConfirmPayment(order, method, mergedOrders, explicitAmount)
        } else {
          await onConfirmPayment(order, method, mergedOrders)
        }
      } else if (explicitAmount !== undefined) {
        await onConfirmPayment(order, method, undefined, explicitAmount)
      } else {
        await onConfirmPayment(order, method)
      }
      setCashTenderedInput("")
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

      {showPayment && (
        <div className="flex flex-col gap-2">
          <p className="text-center text-[13px] font-extrabold tabular-nums">{t("collectPayment", { total: formatVND(order.total) })}</p>
          <div className="flex flex-col gap-1">
            <input
              type="text"
              inputMode="numeric"
              value={cashTenderedInput}
              onChange={(e) => {
                setCashTenderedInput(e.target.value)
                setCashInputError(null)
              }}
              aria-label={t("cashReceivedLabel")}
              placeholder={t("cashReceivedPlaceholder", { total: formatVND(order.total) })}
              className="nb-border-sm h-9 w-full rounded-lg bg-background px-2.5 text-xs font-semibold tabular-nums text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
            {changeAmount !== null && changeAmount > 0 && (
              <p className="text-right text-[11px] font-bold tabular-nums text-success">
                {t("cashChangeLabel", { change: formatVND(changeAmount) })}
              </p>
            )}
            {cashInputError && (
              <p className="text-[11px] font-bold text-destructive">{cashInputError}</p>
            )}
          </div>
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
      )}
      {!showPayment && isNew ? (
        <button
          type="button"
          onClick={() => onConfirmOrder(order.id)}
          className="nb-border nb-shadow-sm nb-press flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary text-sm font-extrabold tracking-wide text-primary-foreground uppercase"
        >
          <Check className="size-5" />
          {t("confirmOrder")}
        </button>
      ) : !showPayment && order.status === "ready" ? (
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
      ) : !showPayment && isPreparing ? (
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

      {isUnpaid && onRequestCancel && mergedOrders.length <= 1 && (
        <button
          type="button"
          disabled={isSubmitting}
          onClick={() => onRequestCancel(order)}
          className="flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-destructive/30 px-2.5 text-xs font-bold text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-40"
        >
          <XCircle className="size-3.5" />
          {t("cancelOrderAction")}
        </button>
      )}
    </article>
  )
}
