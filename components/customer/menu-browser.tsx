"use client"

import { useMemo, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { AnimatePresence, motion } from "framer-motion"
import { Search, Plus, Ban, ShoppingBag } from "lucide-react"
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
import { addSelectionToActiveTable } from "@/lib/customer-active-table-order"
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

  async function orderFromPreview(selection?: MenuItemSelection) {
    if (!activeTable?.qrToken) {
      setScanning(true)
      return
    }
    if (selection) {
      const outcome = await addSelectionToActiveTable(activeTable.qrToken, selection)
      if (outcome === "rescan_required") {
        setScanning(true)
        return
      }
    }
    router.push(`/table/${activeTable.qrToken}`)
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

  const categoryCount = (categoryId: string) =>
    categoryId === ALL_CATEGORY ? items.length : items.filter((item) => item.categoryIds.includes(categoryId)).length
  const categoryOptions = [
    { value: ALL_CATEGORY, label: t("allCategories") },
    ...categories.map((category) => ({ value: category.id, label: categoryLabel(category) })),
  ]

  return (
    <div className="mx-auto w-full max-w-2xl px-3.5 pb-32 pt-3 sm:px-6 md:max-w-6xl md:px-8 lg:max-w-[1200px] lg:pt-8">
      {!canOrder && <MenuOrderingNotice />}
      <div className="lg:flex lg:items-start lg:gap-8">
        <aside className="lg:sticky lg:top-24 lg:w-[280px] lg:shrink-0">
          <div className="relative mb-4 lg:mb-6">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("searchPlaceholder")}
              aria-label={t("searchPlaceholder")}
              className="nb-border nb-shadow-sm h-12 rounded-xl bg-card pl-11"
            />
          </div>

          <div className="relative mb-3 lg:hidden">
            <SegmentedControl
              variant="chips"
              layoutId="menu-category-pill"
              className="md:flex-wrap md:pr-1.5"
              value={selectedCategory}
              onChange={setSelectedCategory}
              options={categoryOptions}
            />
            <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background to-transparent md:hidden" />
          </div>

          {/* Desktop: vertical category list with per-category item counts. */}
          <div className="hidden flex-col gap-2.5 lg:flex">
            {categoryOptions.map((option) => {
              const active = option.value === selectedCategory
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedCategory(option.value)}
                  className={cn(
                    "nb-border nb-press-sm flex h-11 w-full items-center justify-between rounded-full px-4 text-sm font-bold transition-colors",
                    active ? "nb-shadow-sm bg-primary text-primary-foreground" : "bg-muted text-card-foreground hover:bg-accent/40"
                  )}
                >
                  <span className="truncate">{option.label}</span>
                  <span className={cn("text-[11px] font-extrabold", active ? "opacity-90" : "text-muted-foreground")}>
                    {categoryCount(option.value)}
                  </span>
                </button>
              )
            })}
          </div>
        </aside>

        <section className="min-w-0 flex-1">
          {visibleItems.length === 0 && (
            <p className="py-12 text-center text-sm text-muted-foreground">{t("emptyResults")}</p>
          )}

          <StaggerList staggerKey={selectedCategory + searchQuery} className="flex flex-col gap-3.5 md:grid md:grid-cols-2 md:gap-6 xl:grid-cols-3">
            {visibleItems.map((item) => (
              <StaggerItem key={item.id} className="h-full">
                {/* A <button> can't nest another interactive element (the quick-add
                    control below), so "open item" and "quick add" are sibling
                    controls here rather than parent/child: an absolutely
                    positioned full-card button underneath handles "open item" for
                    any tap that lands outside quick-add's own hit area, while the
                    visible content sits above it with pointer-events disabled
                    except on quick-add itself, which stays independently
                    reachable/activatable via Tab + Enter/Space. */}
                <div
                  className={cn(
                    "nb-border nb-shadow relative flex w-full items-stretch gap-3 rounded-xl bg-card p-3 text-left md:h-full md:flex-col md:gap-0 md:overflow-hidden md:p-0",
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
                  <div className="pointer-events-none relative z-10 h-24 w-24 shrink-0 md:h-48 md:w-full">
                    <ItemImage
                      item={item}
                      className={cn(
                        "nb-border-sm h-full w-full rounded-lg md:rounded-none md:border-0 md:border-b-[2.5px]",
                        !item.isAvailable && "grayscale"
                      )}
                      sizes="(max-width: 768px) 96px, 400px"
                    />
                    {item.isPopular && (
                      <Badge variant="secondary" className="nb-border-sm absolute left-3 top-3 hidden h-auto px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide md:inline-flex">
                        {t("popular")}
                      </Badge>
                    )}
                  </div>
                  <div className="pointer-events-none relative z-10 flex min-w-0 flex-1 flex-col justify-between md:p-4">
                    <div>
                      {item.isPopular && (
                        <Badge variant="secondary" className="mb-1 h-auto px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wide md:hidden">
                          {t("popular")}
                        </Badge>
                      )}
                      <p className="line-clamp-2 text-base font-bold leading-snug text-card-foreground">{name(item)}</p>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground md:mt-1.5 md:line-clamp-2 md:whitespace-normal">{description(item)}</p>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2 md:mt-4">
                      <span className="text-base font-extrabold text-price md:text-lg">{formatVND(item.basePrice)}</span>
                      {item.isAvailable ? (
                        <motion.button
                          type="button"
                          aria-label={canOrder ? t("add") : t("orderNow")}
                          whileTap={TAP_SCALE}
                          transition={TAP_TRANSITION}
                          onClick={() => (canOrder ? quickAdd(item) : setPreviewItem(item))}
                          className="nb-border-sm nb-shadow-sm pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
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
        </section>
      </div>

      {displayItemCount > 0 && onViewCart && (
        <button
          type="button"
          onClick={onViewCart}
          className="nb-border nb-shadow nb-press fixed inset-x-3.5 bottom-20 z-40 mx-auto flex h-14 max-w-2xl items-center justify-between gap-3 rounded-2xl bg-secondary px-4 text-secondary-foreground transition-colors hover:opacity-95 sm:inset-x-4 md:bottom-6"
        >
          <span className="flex min-w-0 items-center gap-2 text-sm font-bold">
            <ShoppingBag className="h-5 w-5 shrink-0" />
            <span className="truncate">
              {t("itemCount", { count: displayItemCount })} · {t("viewCart")}
            </span>
          </span>
          <span className="shrink-0 text-base font-extrabold">{formatVND(displaySubtotal)}</span>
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
