"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Coffee, Timer } from "lucide-react"
import { SegmentedControl } from "@/components/motion/segmented-control"
import { KitchenStatsFooter } from "@/components/staff/kitchen-stats-footer"
import { formatKitchenClock } from "@/components/staff/kitchen-clock"
import { KitchenBoard } from "@/components/staff/kitchen-board"
import {
  CANCEL_ORDER_UNSUPPORTED_ERROR,
  CONFIRM_ORDER_UNSUPPORTED_ERROR,
  useKitchenOrders,
} from "@/hooks/useKitchenOrders"
import type { RealPaymentMethod } from "@/lib/supabase/order-mapping"
import { useTableSettlement } from "@/hooks/useTableSettlement"
import { NOTHING_TO_RECALL_ERROR } from "@/lib/supabase/order-kds"
import { ThemeToggle } from "@/components/shared/theme-toggle"
import { LanguageSwitcher } from "@/components/shared/language-switcher"

export function KitchenDisplay() {
  const {
    orders,
    pendingPaymentOrders,
    advanceItem,
    regressItem,
    isItemPending,
    handOverOrder,
    confirmOrder,
    cancelOrder,
    recallLastOrder,
    completedCount,
    avgTimeLabel,
  } = useKitchenOrders()
  const { settleOrder, settleOrders } = useTableSettlement()
  const t = useTranslations("KitchenDisplay")
  const locale = useLocale()
  const [now, setNow] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<"all" | "pickup" | "dine-in">("all")

  useEffect(() => {
    const immediate = setTimeout(() => setNow(Date.now()), 0)
    const interval = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      clearTimeout(immediate)
      clearInterval(interval)
    }
  }, [])

  // Stable references so this board's children don't get a fresh closure
  // on every once-a-second `now` tick.
  const handleAdvanceItem = useCallback(
    (orderId: string, itemId: string) => {
      setError(null)
      advanceItem(orderId, itemId).catch(() => setError(t("updateError")))
    },
    [advanceItem, t]
  )
  const handleRegressItem = useCallback(
    (orderId: string, itemId: string) => {
      setError(null)
      regressItem(orderId, itemId).catch(() => setError(t("updateError")))
    },
    [regressItem, t]
  )
  // "Đã Giao Khách" -- KDS single-ticket hand-over once every item is "ready".
  const handleHandOver = useCallback(
    (orderId: string) => {
      setError(null)
      handOverOrder(orderId).catch(() => setError(t("updateError")))
    },
    [handOverOrder, t]
  )
  const handleRecall = useCallback(() => {
    setError(null)
    // The RPC's rejection is the raw PostgREST error body ({code, message,
    // ...}), not an Error instance -- check .message directly rather than
    // guarding with `instanceof Error`.
    recallLastOrder().catch((err: { message?: string } | undefined) => {
      setError(err?.message === NOTHING_TO_RECALL_ERROR ? t("recallNothingError") : t("updateError"))
    })
  }, [recallLastOrder, t])
  // "Mới" -> "Đang pha": the only action on a new ticket.
  const handleConfirmOrder = useCallback(
    (orderId: string) => {
      setError(null)
      confirmOrder(orderId).catch((err: { message?: string } | undefined) =>
        setError(err?.message === CONFIRM_ORDER_UNSUPPORTED_ERROR ? t("confirmUnsupported") : t("updateError"))
      )
    },
    [confirmOrder, t]
  )
  // Payment step on a ready/served ticket (or merged multi-round table bill): QR or cash.
  const handleConfirmPayment = useCallback(
    async (
      order: (typeof orders)[number],
      method: RealPaymentMethod,
      mergedOrders?: (typeof orders)[number][],
      amountReceived?: number
    ) => {
      setError(null)
      try {
        if (mergedOrders && mergedOrders.length > 1) {
          await settleOrders(
            mergedOrders.map((o) => ({ ...o, status: "served" })),
            method,
            amountReceived
          )
          return
        }
        if (order.status === "ready") await handOverOrder(order.id)
        await settleOrder({ ...order, status: "served" }, method, amountReceived)
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : ""
        setError(msg === "insufficient_amount_received" ? t("insufficientCashError") : t("updateError"))
      }
    },
    [handOverOrder, settleOrder, settleOrders, t]
  )

  const handleCancelOrder = useCallback(
    async (orderId: string, reason: string) => {
      setError(null)
      try {
        await cancelOrder(orderId, reason)
      } catch (err: unknown) {
        const code = err instanceof Error ? err.message : ""
        if (code === "manager_required_for_served_cancel") {
          setError(t("cancelServedForbidden"))
        } else if (code === "cannot_cancel_paid_order") {
          setError(t("cancelPaidForbidden"))
        } else if (code === "cancel_reason_required") {
          setError(t("cancelReasonRequired"))
        } else if (code === CANCEL_ORDER_UNSUPPORTED_ERROR) {
          setError(t("cancelUnsupported"))
        } else {
          setError(t("updateError"))
        }
        throw err
      }
    },
    [cancelOrder, t]
  )

  const visibleOrders = useMemo(() => {
    const all = [...orders, ...pendingPaymentOrders.filter((pending) => !orders.some((order) => order.id === pending.id))]
    return all.filter((order) => filter === "all" || order.orderType === filter)
  }, [filter, orders, pendingPaymentOrders])
  const openCount = orders.filter((order) => order.status !== "served").length
  const clock = now === 0 ? "--:--:--" : formatKitchenClock(now, locale)

  return (
    <div className="flex h-full items-stretch justify-center overflow-hidden bg-background md:min-h-[680px] md:items-center md:bg-muted/60 md:p-4 lg:p-7">
      <section className="nb-border mx-auto flex h-full w-full max-w-[1180px] flex-col overflow-hidden rounded-none border-0 bg-background shadow-none md:rounded-[22px] md:border-[10px] md:shadow-[0_24px_70px_rgb(0_0_0_/_30%)] lg:h-[760px] lg:max-h-[calc(100dvh-56px)]">
        <header className="flex shrink-0 flex-col gap-2.5 bg-background px-4 pt-3 pb-2.5 md:gap-3 md:border-b-2 md:border-ink md:bg-card md:py-3 lg:flex-row lg:items-center lg:gap-5 lg:px-5">
          {/* Phone: one slim station strip (Stitch "KDS Mobile"); the app shell above already shows the brand. */}
          <div className="nb-border-sm flex items-center justify-between rounded-xl bg-muted px-3 py-2 md:hidden">
            <span className="flex items-center gap-2 text-[13px] font-bold text-card-foreground">
              <span className="live-pulse-dot" />
              {t("stationLabel")}
            </span>
            <span className="text-[13px] font-extrabold tabular-nums text-card-foreground">{clock}</span>
          </div>
          <div className="hidden items-center gap-3 md:flex">
            <div className="nb-border-sm flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Coffee className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-extrabold text-card-foreground">{t("stationLabel")}</p>
              <p className="text-xs font-semibold text-muted-foreground">PhaDinCafe</p>
            </div>
            <div className="nb-border-sm ml-1 flex items-center gap-2 rounded-full bg-chip px-3 py-1.5 text-xs font-extrabold text-card-foreground">
              <span className="live-pulse-dot" />
              <Timer className="h-3.5 w-3.5" />
              <span>{clock}</span>
            </div>
          </div>

          <SegmentedControl
            variant="tabs"
            layoutId="kds-order-filter"
            className="w-full max-w-md lg:ml-2"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: t("filterAll") },
              { value: "pickup", label: t("filterPickup") },
              { value: "dine-in", label: t("filterDineIn") },
            ]}
          />

          <div className="grid shrink-0 grid-cols-3 gap-2 md:gap-3 lg:ml-auto lg:gap-5">
            <Kpi label={t("openTickets")} value={openCount} />
            <Kpi label={t("completedLabel")} value={completedCount} tone="success" />
            <Kpi label={t("avgTimeLabel")} value={avgTimeLabel} />
          </div>

          {/* Hidden, not deleted: the shared HeaderActionsStack (top-right / ⚙ on phones) now shows these on every staff route. */}
          <div className="hidden">
            <ThemeToggle />
            <LanguageSwitcher />
          </div>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-3 md:p-3">
          {error && (
            <p className="mx-4 shrink-0 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive md:mx-0">{error}</p>
          )}
          <div className="min-h-0 flex-1 overflow-hidden">
            <KitchenBoard
              orders={visibleOrders}
              now={now}
              onAdvanceItem={handleAdvanceItem}
              onRegressItem={handleRegressItem}
              onHandOver={handleHandOver}
              isItemPending={isItemPending}
              onConfirmPayment={handleConfirmPayment}
              onConfirmOrder={handleConfirmOrder}
              onCancelOrder={handleCancelOrder}
            />
          </div>
          <KitchenStatsFooter orders={orders} now={now} onRecall={handleRecall} completedCount={completedCount} />
        </div>
      </section>
    </div>
  )
}

function Kpi({ label, value, tone }: { label: string; value: string | number; tone?: "success" }) {
  return (
    <>
    {/* Phone: compact single-line chip. */}
    <div className={tone === "success" ? "nb-border-sm flex min-w-0 items-center justify-center rounded-lg bg-success/15 px-2 py-1.5 md:hidden" : "nb-border-sm flex min-w-0 items-center justify-center rounded-lg bg-card px-2 py-1.5 md:hidden"}>
      <span className={tone === "success" ? "truncate text-[11px] font-bold tabular-nums text-success" : "truncate text-[11px] font-bold tabular-nums text-card-foreground"}>{label} {value}</span>
    </div>
    <div className="hidden min-w-0 text-center md:block lg:text-right">
      <p className="truncate text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={tone === "success" ? "text-lg font-extrabold text-success" : "text-lg font-extrabold text-card-foreground"}>
        {value}
      </p>
    </div>
    </>
  )
}
