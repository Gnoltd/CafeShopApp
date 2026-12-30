"use client"

import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { AnimatePresence } from "framer-motion"
import { Plus } from "lucide-react"
import { useRouter } from "@/i18n/navigation"
import { ItemImage } from "@/components/customer/item-image"
import { QrScannerOverlay } from "@/components/customer/qr-scanner-overlay"
import { SizeExtrasSheet } from "@/components/shared/size-extras-sheet"
import { formatVND } from "@/lib/format"
import { useGuestActiveTable } from "@/lib/guest-active-table"
import { addSelectionToActiveTable } from "@/lib/customer-active-table-order"
import type { MenuItemSelection } from "@/lib/menu-selection-types"
import type { MenuItem } from "@/lib/supabase/menu-data"

export function HomeBestSellers({ items }: { items: MenuItem[] }) {
  const locale = useLocale()
  const t = useTranslations("Home")
  const tMenu = useTranslations("Menu")
  const router = useRouter()
  const activeTable = useGuestActiveTable()
  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null)
  const [scanning, setScanning] = useState(false)

  if (items.length === 0) return null

  async function handleOrderFromBestSeller(selection: MenuItemSelection) {
    if (!activeTable?.qrToken) {
      setScanning(true)
      return
    }
    const outcome = await addSelectionToActiveTable(activeTable.qrToken, selection)
    if (outcome === "rescan_required") {
      setScanning(true)
      return
    }
    router.push(`/table/${activeTable.qrToken}`)
  }

  return (
    <section className="home-rise space-y-3" style={{ animationDelay: "90ms" }}>
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-extrabold text-card-foreground">{t("bestSellers")}</h2>
        <span className="nb-border-sm rounded-full bg-secondary px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide text-secondary-foreground">
          {tMenu("popular")}
        </span>
      </div>
      <div className="relative">
        <ul className="flex snap-x snap-mandatory gap-3.5 overflow-x-auto pr-6 pb-2 [scrollbar-width:none] md:grid md:grid-cols-3 md:overflow-visible md:pr-0 lg:grid-cols-6">
          {items.map((item) => {
            const name = locale === "vi" ? item.nameVi : item.nameEn
            return (
              <li key={item.id} className="w-[168px] shrink-0 snap-start md:w-auto">
                <button
                  type="button"
                  onClick={() => setSelectedItem(item)}
                  className="nb-border nb-shadow nb-press flex h-full w-full flex-col overflow-hidden rounded-xl bg-card text-left"
                >
                  <ItemImage
                    item={item}
                    className="h-[132px] w-full border-b-[2.5px] border-ink"
                    sizes="(max-width: 768px) 168px, 200px"
                  />
                  <div className="flex flex-1 flex-col justify-between gap-2 p-3">
                    <p className="line-clamp-2 text-base font-bold leading-snug text-card-foreground">
                      {name}
                    </p>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-extrabold text-price">{formatVND(item.basePrice)}</p>
                      <span
                        aria-hidden
                        className="nb-border-sm nb-shadow-sm flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
                      >
                        <Plus className="h-4 w-4" />
                      </span>
                    </div>
                  </div>
                </button>
              </li>
            )
          })}
        </ul>
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background to-transparent md:hidden"
        />
      </div>

      <AnimatePresence>
        {selectedItem && (
          <SizeExtrasSheet
            key="home-best-seller-sheet"
            item={selectedItem}
            onClose={() => setSelectedItem(null)}
            onAdd={handleOrderFromBestSeller}
            actionLabel={
              activeTable?.qrToken
                ? tMenu("orderAtTable", { number: activeTable.number })
                : tMenu("scanAndOrder")
            }
          />
        )}
      </AnimatePresence>
      {scanning && <QrScannerOverlay onClose={() => setScanning(false)} />}
    </section>
  )
}
