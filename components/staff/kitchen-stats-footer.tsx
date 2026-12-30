"use client"

import { History, Plus } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Link } from "@/i18n/navigation"
import { formatKitchenClock } from "@/components/staff/kitchen-clock"
import type { KdsOrder } from "@/hooks/useKitchenOrders"

export function KitchenStatsFooter({
  orders,
  now,
  onRecall,
  completedCount = 0,
}: {
  orders: KdsOrder[]
  now: number
  onRecall: () => void
  completedCount?: number
}) {
  const t = useTranslations("KitchenDisplay")
  const locale = useLocale()
  const qty = (status: string) =>
    orders.reduce((sum, order) => sum + order.items.filter((item) => item.status === status).reduce((n, item) => n + item.quantity, 0), 0)
  return (
    <footer className="flex shrink-0 items-center gap-3 border-t-2 border-ink bg-card px-4 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] md:px-5 md:py-3">
      <p className="hidden flex-1 text-[11px] font-semibold text-muted-foreground md:block">{t("footerHint")}</p>
      {/* Phone: live counts instead of the hint (Stitch "KDS Mobile"). */}
      <p className="min-w-0 flex-1 truncate text-xs font-bold tabular-nums text-card-foreground md:hidden">
        {t("statsLine", { preparing: qty("preparing"), ready: qty("ready"), served: completedCount })}
      </p>
      <span className="hidden text-[11px] font-bold text-success sm:inline">{formatKitchenClock(now, locale)}</span>
      {/* A walk-in/phone order has nowhere to go from the live board itself --
          staff-orders-layout-client.tsx deliberately renders no sidebar/top-bar
          on this exact route (a full-bleed terminal, matching the mockup), so
          this is the only way back to POS without leaving the page via the
          URL bar. Real navigation now, not the mockup's fabricate-a-fake-order
          simulate button -- that would recreate the stale-order clutter this
          same pass just cleaned out of the live database. */}
      {/* Hidden, not deleted: /staff/pos was removed in the 2026-09-19 rebuild, so this link 404s. */}
      <Button variant="outline" size="sm" className="hidden" render={<Link href="/staff/pos" />} nativeButton={false}>
        <Plus className="h-3.5 w-3.5" />
        {t("walkInOrder")}
      </Button>
      <Button variant="neubrutal" size="sm" onClick={onRecall} aria-label={t("recall")} className="shrink-0">
        <History className="h-4 w-4" />
        <span className="hidden sm:inline">{t("recall")}</span>
      </Button>
    </footer>
  )
}
