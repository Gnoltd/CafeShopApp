"use client"

import { useMemo, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { AnimatePresence, motion } from "framer-motion"
import { Search, Plus, Ban } from "lucide-react"
import { useRouter } from "@/i18n/navigation"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { formatVND } from "@/lib/format"
import type { MenuItemSelection } from "@/lib/menu-selection-types"
import { ItemImage } from "@/components/customer/item-image"
import { QuickAddPopup } from "@/components/customer/quick-add-popup"
import { SizeExtrasSheet } from "@/components/shared/size-extras-sheet"
import { QrScannerOverlay } from "@/components/customer/qr-scanner-overlay"
import { useGuestActiveTable } from "@/lib/guest-active-table"
import { SegmentedControl } from "@/components/motion/segmented-control"
import { MenuOrderingNotice } from "@/components/customer/menu-ordering-notice"
import { StaggerList, StaggerItem } from "@/components/motion/stagger-list"
import { TAP_SCALE, TAP_TRANSITION } from "@/components/motion/press-feedback"
import type { MenuCategory, MenuItem } from "@/lib/supabase/menu-data"

const ALL_CATEGORY = "all"

export function MenuBrowser({
  categories,
  items,
  onAddItem,
  cartItemCount = 0,
  cartSubtotal = 0,
  onViewCart,
  canOrder = true,
}: {
  categories: MenuCategory[]
  items: MenuItem[]
  onAddItem?: (item: MenuItemSelection) => void
  cartItemCount?: number
  cartSubtotal?: number
  onViewCart?: () => void
  canOrder?: boolean
}) {
  const locale = useLocale()
  const t = useTranslations("Menu")
  const router = useRouter()
  const addToCart = onAddItem
  const displayItemCount = cartItemCount
  const displaySubtotal = cartSubtotal

  const [selectedCategory, setSelectedCategory] = useState<string>(ALL_CATEGORY)
  const [searchQuery, setSearchQuery] = useState("")
  const [quickAddItem, setQuickAddItem] = useState<MenuItem | null>(null)
  // Public /menu (canOrder=false): item details open in a sheet from data
  // already on the client — no route change, so it's instant.
  const [previewItem, setPreviewItem] = useState<MenuItem | null>(null)
  const [scanning, setScanning] = useState(false)
  const activeTable = useGuestActiveTable()

  const name = (item: MenuItem) => (locale === "vi" ? item.nameVi : item.nameEn)
  const description = (item: MenuItem) => (locale === "vi" ? item.descriptionVi : item.descriptionEn)
  const categoryLabel = (c: MenuCategory) => (locale === "vi" ? c.nameVi : c.nameEn)

  const visibleItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    return items.filter((item) => {
      const matchesCategory = selectedCategory === ALL_CATEGORY || item.categoryIds.includes(selectedCategory)
      const matchesQuery =
        query === "" ||
        item.nameVi.toLowerCase().includes(query) ||
        item.nameEn.toLowerCase().includes(query)
      return matchesCategory && matchesQuery
    })
  }, [items, selectedCategory, searchQuery])

  function openItem(item: MenuItem) {
    if (!item.isAvailable) return
    if (canOrder && onAddItem) {
      setQuickAddItem(item)
      return
    }
    setPreviewItem(item)
  }

  // shortcut: the size/extras picked in the preview are not carried over to the
  // table session; carry them if guests ask for it.
  function orderFromPreview() {
    if (activeTable?.qrToken) router.push(`/table/${activeTable.qrToken}`)
    else setScanning(true)
  }

  function quickAdd(item: MenuItem) {
    if (!item.isAvailable || !canOrder) return
    const needsChoice = (item.hasSizeOptions && item.sizes.length > 0) || item.modifierGroups.length > 0
    if (needsChoice) {
      setQuickAddItem(item)
      return
    }
    addToCart?.({
      menuItemId: item.id,
      sizeId: null,
      modifierIds: [],
    })
  }

  return (
    <div className="mx-auto w-full max-w-2xl px-4 pb-32 pt-4 sm:px-6 md:max-w-6xl md:px-8">
      {!canOrder && <MenuOrderingNotice />}
      <div className="relative mb-4">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={t("searchPlaceholder")}
          aria-label={t("searchPlaceholder")}
          className="nb-border h-11 rounded-lg bg-card pl-9"
        />
      </div>

      <SegmentedControl
        variant="chips"
        layoutId="menu-category-pill"
        className="-mx-4 mb-6 px-4 sm:-mx-6 sm:px-6 md:mx-0 md:flex-wrap md:px-0"
        value={selectedCategory}
        onChange={setSelectedCategory}
        options={[
          { value: ALL_CATEGORY, label: t("allCategories") },
          ...categories.map((category) => ({ value: category.id, label: categoryLabel(category) })),
        ]}
      />

      {visibleItems.length === 0 && (
        <p className="py-12 text-center text-sm text-muted-foreground">{t("emptyResults")}</p>
      )}

      <StaggerList staggerKey={selectedCategory + searchQuery} className="flex flex-col gap-3 md:grid md:grid-cols-3 lg:grid-cols-4 md:gap-6">
        {visibleItems.map((item) => (
          <StaggerItem key={item.id} className="h-full">
            {/* A <button> can't nest another interactive element (the quick-add
                control below), so "open item" and "quick add" are sibling
                controls here rather than parent/child: an absolutely
                positioned full-card button underneath handles "open item" for
                any tap that lands outside quick-add's own hit area (the same
                area quick-add previously stopped propagation on), while the
                visible content sits above it with pointer-events disabled
                except on quick-add itself, which stays independently
                reachable/activatable via Tab + Enter/Space. */}
            <div
              className={cn(
                "relative flex w-full items-center gap-3 rounded-xl border border-border bg-card p-3 text-left transition-colors hover:border-primary/50 md:h-full md:flex-col md:items-stretch md:p-0 md:overflow-hidden",
                !item.isAvailable && "opacity-70"
              )}
            >
              <button
                type="button"
                onClick={() => openItem(item)}
                disabled={!item.isAvailable}
                aria-label={name(item)}
                className="absolute inset-0 z-0 rounded-xl focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default"
              />
              <ItemImage
                item={item}
                className={cn(
                  "relative z-10 pointer-events-none h-28 w-28 shrink-0 rounded-lg md:h-48 md:w-full md:rounded-none",
                  !item.isAvailable && "grayscale"
                )}
                sizes="(max-width: 768px) 112px, 400px"
              />
              <div className="relative z-10 pointer-events-none flex min-w-0 flex-1 flex-col gap-1 md:p-4">
                <div className="flex items-start justify-between gap-2">
                  <span className="line-clamp-2 font-semibold text-card-foreground md:text-base">{name(item)}</span>
                  {item.isPopular && (
                    <Badge variant="secondary" className="shrink-0">
                      {t("popular")}
                    </Badge>
                  )}
                </div>
                <p className="line-clamp-1 text-xs text-muted-foreground md:line-clamp-2 md:text-sm md:h-10">{description(item)}</p>
                <div className="mt-1 flex items-center justify-between">
                  <span className="font-extrabold text-price md:text-base">{formatVND(item.basePrice)}</span>
                  {item.isAvailable ? (
                    <motion.button
                      type="button"
                      aria-label={canOrder ? t("add") : t("orderNow")}
                      whileTap={TAP_SCALE}
                      transition={TAP_TRANSITION}
                      onClick={() => (canOrder ? quickAdd(item) : setPreviewItem(item))}
                      className="pointer-events-auto nb-border-sm flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
                    >
                      <Plus className="h-5 w-5" />
                    </motion.button>
                  ) : (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <Ban className="h-4 w-4" />{t("unavailable")}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </StaggerItem>
        ))}
      </StaggerList>

      {displayItemCount > 0 && onViewCart && (
        <button
          type="button"
          onClick={onViewCart}
          className="nb-border nb-shadow nb-press fixed inset-x-4 bottom-20 z-40 mx-auto flex max-w-md items-center justify-between rounded-2xl bg-secondary px-5 py-4 text-secondary-foreground transition-colors hover:opacity-95 md:bottom-6 md:max-w-lg md:px-6"
        >
          <span className="font-semibold">
            {t("viewCart")} · {t("itemCount", { count: displayItemCount })}
          </span>
          <span className="text-lg font-bold">{formatVND(displaySubtotal)}</span>
        </button>
      )}

      <AnimatePresence>
        {quickAddItem && canOrder && onAddItem && (
          <QuickAddPopup key="quick-add-popup" item={quickAddItem} onClose={() => setQuickAddItem(null)} onAdd={onAddItem} />
        )}
        {previewItem && !canOrder && (
          <SizeExtrasSheet
            key="menu-preview-sheet"
            item={previewItem}
            onClose={() => setPreviewItem(null)}
            onAdd={orderFromPreview}
            actionLabel={activeTable?.qrToken ? t("orderAtTable", { number: activeTable.number }) : t("scanAndOrder")}
          />
        )}
      </AnimatePresence>
      {scanning && <QrScannerOverlay onClose={() => setScanning(false)} />}
    </div>
  )
}
