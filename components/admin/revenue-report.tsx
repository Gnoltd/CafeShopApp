"use client"

import { useEffect, useMemo, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Banknote, Download, QrCode, ReceiptText, TrendingUp, Wallet } from "lucide-react"
import { SegmentedControl } from "@/components/motion/segmented-control"
import { createClient } from "@/lib/supabase/client"
import { isCloudflareD1Backend } from "@/lib/backend-mode"
import { createApiRevenueAdapter } from "@/lib/api/kds-tables-adapter"
import { createSupabaseRevenueAdapter, type KdsOrderRow, type RevenuePort } from "@/lib/supabase/order-kds"
import { formatOrderId, formatVND } from "@/lib/format"
import { methodOf, rangeBounds, summarizeRevenue, type RevenueMethod, type RevenueRange } from "@/lib/revenue-summary"
import { cn } from "@/lib/utils"

const PAGE_SIZE = 10

const METHOD_STYLES: Record<RevenueMethod, { bar: string; pill: string }> = {
  qr: { bar: "bg-chart-qr", pill: "bg-primary text-primary-foreground" },
  cash: { bar: "bg-chart-cash", pill: "bg-success text-white" },
  other: { bar: "bg-muted-foreground", pill: "bg-muted text-card-foreground" },
}

/** /admin/revenue: paid orders by day and method (Stitch "Doanh thu" screen). */
export function RevenueReport({ port: injectedPort }: { port?: RevenuePort }) {
  const t = useTranslations("AdminRevenue")
  const locale = useLocale()
  const [port] = useState<RevenuePort>(
    () =>
      injectedPort ??
      (isCloudflareD1Backend() ? createApiRevenueAdapter() : createSupabaseRevenueAdapter(createClient()))
  )
  const [range, setRange] = useState<RevenueRange>("today")
  const [orders, setOrders] = useState<KdsOrderRow[]>([])
  const [cancelledOrders, setCancelledOrders] = useState<KdsOrderRow[]>([])
  const [state, setState] = useState<"loading" | "ready" | "error">("loading")
  const [page, setPage] = useState(0)
  const [hoverDay, setHoverDay] = useState<string | null>(null)

  // Day buckets are anchored to when the page opened, so they stay stable while it is open.
  const [openedAt] = useState(() => Date.now())
  const bounds = useMemo(() => rangeBounds(range, openedAt), [range, openedAt])

  useEffect(() => {
    let cancelled = false
    const loader = port.getRevenueSnapshot
      ? port.getRevenueSnapshot(bounds.fromIso, bounds.toIso)
      : port.getPaidOrders(bounds.fromIso, bounds.toIso).then((rows) => ({
          orders: rows,
          cancelledOrders: [] as KdsOrderRow[],
        }))
    loader
      .then((snap) => {
        if (cancelled) return
        setOrders(snap.orders)
        setCancelledOrders(snap.cancelledOrders)
        setState("ready")
      })
      .catch(() => !cancelled && setState("error"))
    return () => {
      cancelled = true
    }
  }, [port, bounds])

  const summary = useMemo(() => summarizeRevenue(orders, bounds.days, locale), [orders, bounds.days, locale])
  const maxDay = Math.max(1, ...summary.perDay.map((d) => d.total))
  const pageCount = Math.max(1, Math.ceil(orders.length / PAGE_SIZE))
  const paged = orders.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE)
  const methodLabel = (method: RevenueMethod) => (method === "qr" ? t("qr") : method === "cash" ? t("cash") : t("otherMethod"))
  const timeLabel = (time: number) =>
    new Date(time).toLocaleString(locale === "vi" ? "vi-VN" : "en-US", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Asia/Ho_Chi_Minh",
    })
  const dayLabel = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`

  function exportCsv() {
    const header = [
      t("colTime"),
      t("colOrder"),
      t("colTable"),
      t("colItems"),
      t("colMethod"),
      t("colCashier"),
      t("colReceived"),
      t("colAmount"),
    ]
    const rows = orders.map((o) => [
      new Date(o.paidAt ?? o.createdAt).toISOString(),
      formatOrderId(o.id),
      o.table ?? "",
      String(o.items.reduce((n, i) => n + i.quantity, 0)),
      methodLabel(methodOf(o)),
      o.paidByName ?? "",
      String(o.amountReceived ?? o.total),
      String(o.total),
    ])
    const csv = [header, ...rows].map((r) => r.map((c) => `"${c.replaceAll('"', '""')}"`).join(",")).join("\n")
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }))
    const link = document.createElement("a")
    link.href = url
    link.download = `doanh-thu-${bounds.days[0]}_${bounds.days.at(-1)}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  const kpis = [
    { label: t("totalRevenue"), value: formatVND(summary.total), Icon: TrendingUp, tone: "bg-primary text-primary-foreground" },
    { label: t("cash"), value: formatVND(summary.byMethod.cash), Icon: Banknote, tone: "bg-card" },
    { label: t("qr"), value: formatVND(summary.byMethod.qr), Icon: QrCode, tone: "bg-card" },
    { label: t("orderCount"), value: String(summary.orderCount), Icon: ReceiptText, tone: "bg-card" },
    { label: t("avgPerOrder"), value: formatVND(summary.average), Icon: Wallet, tone: "bg-card" },
  ]

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div>
          <h2 className="text-2xl font-bold text-card-foreground">{t("title")}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <button
          type="button"
          onClick={exportCsv}
          disabled={orders.length === 0}
          className="nb-border-sm nb-shadow-sm nb-press flex h-11 w-fit items-center gap-2 rounded-xl bg-card px-4 text-sm font-bold disabled:opacity-50"
        >
          <Download className="size-4" />
          {t("exportCsv")}
        </button>
      </div>

      <SegmentedControl
        variant="chips"
        layoutId="revenue-range"
        className="md:pr-1.5"
        value={range}
        onChange={(value) => {
          setRange(value)
          setPage(0)
          setState("loading")
        }}
        options={[
          { value: "today", label: t("rangeToday") },
          { value: "7d", label: t("range7") },
          { value: "30d", label: t("range30") },
        ]}
      />

      {state === "error" && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{t("loadError")}</p>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {kpis.map(({ label, value, Icon, tone }, index) => (
          <div key={label} className={cn("nb-border nb-shadow-sm flex flex-col gap-1 rounded-xl p-3.5", tone, index === 0 && "col-span-2 md:col-span-1")}>
            <span className="flex items-center gap-1.5 text-[11px] font-extrabold tracking-wide uppercase opacity-80">
              <Icon className="size-4" aria-hidden />
              {label}
            </span>
            <span className="text-xl font-extrabold tabular-nums">{state === "loading" ? "…" : value}</span>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <section className="nb-border nb-shadow-sm rounded-xl bg-card p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-extrabold">{t("dailyChart")}</h3>
            <div className="flex items-center gap-3 text-xs font-bold text-card-foreground">
              <span className="flex items-center gap-1.5"><span className="size-3 rounded-sm bg-chart-cash" aria-hidden />{t("cash")}</span>
              <span className="flex items-center gap-1.5"><span className="size-3 rounded-sm bg-chart-qr" aria-hidden />{t("qr")}</span>
            </div>
          </div>
          <div className="relative flex h-48 items-end gap-1 border-b-2 border-border" role="img" aria-label={t("dailyChart")}>
            {summary.perDay.map((d) => (
              <div
                key={d.day}
                className="group relative flex h-full min-w-0 flex-1 cursor-default flex-col justify-end"
                onMouseEnter={() => setHoverDay(d.day)}
                onMouseLeave={() => setHoverDay(null)}
              >
                {/* Stacked: cash at the baseline, QR above, 2px surface gap between fills. */}
                <div className="mx-auto flex w-full max-w-10 flex-col-reverse gap-0.5">
                  {d.cash > 0 && <div className={cn("w-full", METHOD_STYLES.cash.bar, d.qr === 0 && d.other === 0 && "rounded-t")} style={{ height: `${(d.cash / maxDay) * 176}px` }} />}
                  {d.other > 0 && <div className={cn("w-full", METHOD_STYLES.other.bar, d.qr === 0 && "rounded-t")} style={{ height: `${(d.other / maxDay) * 176}px` }} />}
                  {d.qr > 0 && <div className={cn("w-full rounded-t", METHOD_STYLES.qr.bar)} style={{ height: `${(d.qr / maxDay) * 176}px` }} />}
                </div>
                {hoverDay === d.day && (
                  <div className="nb-border-sm pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 w-max -translate-x-1/2 rounded-lg bg-card px-2.5 py-1.5 text-[11px] font-bold shadow-md">
                    <p>{dayLabel(d.day)} · {formatVND(d.total)}</p>
                    <p className="text-muted-foreground">{t("cash")} {formatVND(d.cash)} · {t("qr")} {formatVND(d.qr)}</p>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="mt-1.5 flex gap-1 text-[10px] font-semibold text-muted-foreground">
            {summary.perDay.map((d, i) => (
              <span key={d.day} className="min-w-0 flex-1 truncate text-center">
                {summary.perDay.length <= 7 || i % 5 === 0 ? dayLabel(d.day) : ""}
              </span>
            ))}
          </div>
        </section>

        <section className="nb-border nb-shadow-sm rounded-xl bg-card p-4">
          <h3 className="mb-3 text-base font-extrabold">{t("topItems")}</h3>
          {summary.topItems.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("empty")}</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {summary.topItems.map((item, i) => (
                <li key={item.name} className="flex items-center gap-3 rounded-lg bg-muted/60 px-3 py-2">
                  <span className="nb-border-sm flex size-7 shrink-0 items-center justify-center rounded-full bg-card text-xs font-extrabold">{i + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold">{item.name}</span>
                    <span className="text-xs text-muted-foreground">{t("qtySold", { count: item.quantity })}</span>
                  </span>
                  <span className="text-sm font-extrabold tabular-nums text-price">{formatVND(item.revenue)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <section className="nb-border nb-shadow-sm overflow-hidden rounded-xl bg-card">
        <h3 className="border-b-2 border-ink px-4 py-3 text-base font-extrabold">{t("transactions")}</h3>
        {state === "loading" ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t("loading")}</p>
        ) : orders.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground uppercase">
                  <th className="px-4 py-2.5 font-bold">{t("colTime")}</th>
                  <th className="px-4 py-2.5 font-bold">{t("colOrder")}</th>
                  <th className="px-4 py-2.5 font-bold">{t("colTable")}</th>
                  <th className="px-4 py-2.5 text-right font-bold">{t("colItems")}</th>
                  <th className="px-4 py-2.5 font-bold">{t("colMethod")}</th>
                  <th className="px-4 py-2.5 font-bold">{t("colCashier")}</th>
                  <th className="px-4 py-2.5 text-right font-bold">{t("colReceived")}</th>
                  <th className="px-4 py-2.5 text-right font-bold">{t("colAmount")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {paged.map((o) => {
                  const method = methodOf(o)
                  return (
                    <tr key={o.id}>
                      <td className="px-4 py-2.5 whitespace-nowrap tabular-nums">{timeLabel(o.paidAt ?? o.createdAt)}</td>
                      <td className="px-4 py-2.5 font-bold whitespace-nowrap">#{formatOrderId(o.id)}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{o.table ?? "—"}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{o.items.reduce((n, i) => n + i.quantity, 0)}</td>
                      <td className="px-4 py-2.5">
                        <span className={cn("nb-border-sm inline-block rounded-full px-2.5 py-0.5 text-[11px] font-extrabold whitespace-nowrap", METHOD_STYLES[method].pill)}>
                          {methodLabel(method)}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">{o.paidByName ?? "—"}</td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap tabular-nums text-muted-foreground">
                        {formatVND(o.amountReceived ?? o.total)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-extrabold whitespace-nowrap tabular-nums">{formatVND(o.total)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {orders.length > PAGE_SIZE && (
          <div className="flex items-center justify-between gap-3 border-t px-4 py-3 text-xs text-muted-foreground">
            <span>{t("showing", { from: page * PAGE_SIZE + 1, to: Math.min(orders.length, (page + 1) * PAGE_SIZE), total: orders.length })}</span>
            <div className="flex gap-2">
              <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)} className="nb-border-sm min-h-11 rounded-full px-4 font-bold disabled:opacity-40">{t("prev")}</button>
              <button type="button" disabled={page >= pageCount - 1} onClick={() => setPage((p) => p + 1)} className="nb-border-sm min-h-11 rounded-full px-4 font-bold disabled:opacity-40">{t("next")}</button>
            </div>
          </div>
        )}
      </section>

      {cancelledOrders.length > 0 && (
        <section className="nb-border nb-shadow-sm overflow-hidden rounded-xl bg-card">
          <h3 className="border-b-2 border-ink px-4 py-3 text-base font-extrabold text-destructive">
            {t("cancelledSection", { count: cancelledOrders.length })}
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground uppercase">
                  <th className="px-4 py-2.5 font-bold">{t("colTime")}</th>
                  <th className="px-4 py-2.5 font-bold">{t("colOrder")}</th>
                  <th className="px-4 py-2.5 font-bold">{t("colTable")}</th>
                  <th className="px-4 py-2.5 font-bold">{t("colCancelledBy")}</th>
                  <th className="px-4 py-2.5 font-bold">{t("colCancelReason")}</th>
                  <th className="px-4 py-2.5 text-right font-bold">{t("colAmount")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {cancelledOrders.map((o) => (
                  <tr key={o.id}>
                    <td className="px-4 py-2.5 whitespace-nowrap tabular-nums">{timeLabel(o.cancelledAt ?? o.createdAt)}</td>
                    <td className="px-4 py-2.5 font-bold whitespace-nowrap">#{formatOrderId(o.id)}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{o.table ?? "—"}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{o.cancelledByName ?? "—"}</td>
                    <td className="px-4 py-2.5 text-muted-foreground">{o.cancelReason ?? "—"}</td>
                    <td className="px-4 py-2.5 text-right font-bold whitespace-nowrap tabular-nums text-destructive">{formatVND(o.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}
