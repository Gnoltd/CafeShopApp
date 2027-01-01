"use client"

import { useMemo, useState } from "react"
import Image from "next/image"
import { useLocale, useTranslations } from "next-intl"
import { ChevronDown, Coffee, CupSoda, Cookie, Milk, Search, Plus, Pencil, Trash2 } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { formatVND } from "@/lib/format"
import { createClient } from "@/lib/supabase/client"
import { isCloudflareD1Backend } from "@/lib/backend-mode"
import { createApiMenuAdapter } from "@/lib/api/menu-adapter"
import {
  createSupabaseMenuAdapter,
  type MenuCategory,
  type MenuIcon,
  type MenuItem,
  type MenuItemInput,
  type MenuItemSizeInput,
  type MenuPort,
} from "@/lib/supabase/menu-data"
import { MenuItemForm } from "@/components/admin/menu-item-form"
import { MenuCategoriesCard } from "@/components/admin/menu-categories-card"

const ICONS: Record<MenuIcon, typeof Coffee> = {
  coffee: Coffee,
  "cup-soda": CupSoda,
  cookie: Cookie,
  milk: Milk,
}

const CATEGORY_BADGE_STYLE = "bg-accent/30 text-accent-foreground"

const PAGE_SIZE = 5

type FormMode = { type: "add" } | { type: "edit"; item: MenuItem } | null

export function MenuManagement({
  categories,
  initialItems,
  port: injectedPort,
}: {
  categories: MenuCategory[]
  initialItems: MenuItem[]
  port?: MenuPort
}) {
  const locale = useLocale()
  const t = useTranslations("AdminMenu")
  const [defaultPort] = useState<MenuPort>(() =>
    injectedPort ??
    (isCloudflareD1Backend() ? createApiMenuAdapter() : createSupabaseMenuAdapter(createClient()))
  )
  const port = injectedPort ?? defaultPort

  const [items, setItems] = useState(initialItems)
  const [categoryList, setCategoryList] = useState(categories)
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([])
  const [searchQuery, setSearchQuery] = useState("")
  const [formMode, setFormMode] = useState<FormMode>(null)
  const [currentPage, setCurrentPage] = useState(1)
  const [error, setError] = useState<string | null>(null)
  // Deleting a menu item is irreversible and takes its sizes/extras/recipe
  // links with it, so the Trash button only stages the item here — the real
  // delete runs from the confirmation dialog at the bottom of this component.
  const [itemPendingDelete, setItemPendingDelete] = useState<MenuItem | null>(null)

  const categoryLabel = (id: string) => {
    const category = categoryList.find((c) => c.id === id)
    if (!category) return id
    return locale === "vi" ? category.nameVi : category.nameEn
  }

  const itemCountByCategory = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const item of items) {
      for (const categoryId of item.categoryIds) counts[categoryId] = (counts[categoryId] ?? 0) + 1
    }
    return counts
  }, [items])

  const visibleItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    return items.filter((item) => {
      const matchesCategory =
        selectedCategoryIds.length === 0 || item.categoryIds.some((id) => selectedCategoryIds.includes(id))
      const matchesQuery =
        query === "" || item.nameVi.toLowerCase().includes(query) || item.nameEn.toLowerCase().includes(query)
      return matchesCategory && matchesQuery
    })
  }, [items, selectedCategoryIds, searchQuery])

  const totalPages = Math.max(1, Math.ceil(visibleItems.length / PAGE_SIZE))
  const visiblePage = Math.min(currentPage, totalPages)
  const pageStart = (visiblePage - 1) * PAGE_SIZE
  const pagedItems = visibleItems.slice(pageStart, pageStart + PAGE_SIZE)

  async function toggleAvailability(item: MenuItem) {
    return updateFlags(item, { isAvailable: !item.isAvailable })
  }

  async function togglePopular(item: MenuItem) {
    return updateFlags(item, { isPopular: !item.isPopular })
  }

  async function updateFlags(item: MenuItem, flags: Pick<Partial<MenuItem>, "isAvailable" | "isPopular">) {
    setError(null)
    try {
      const updated = await port.updateMenuItem(item.id, {
        categoryIds: item.categoryIds,
        nameVi: item.nameVi,
        nameEn: item.nameEn,
        descriptionVi: item.descriptionVi,
        descriptionEn: item.descriptionEn,
        basePrice: item.basePrice,
        icon: item.icon,
        isAvailable: flags.isAvailable ?? item.isAvailable,
        isPopular: flags.isPopular ?? item.isPopular,
        hasSizeOptions: item.hasSizeOptions,
        imageUrl: item.imageUrl,
      })
      setItems((prev) => prev.map((i) => (i.id === item.id ? updated : i)))
    } catch {
      setError(t("saveError"))
    }
  }

  async function removeItem(id: string) {
    setError(null)
    try {
      await port.deleteMenuItem(id)
      setItems((prev) => prev.filter((item) => item.id !== id))
    } catch (err) {
      setError(t("deleteError"))
      // Rethrow so the ConfirmDialog that invoked this can catch it too —
      // it must keep the dialog open and show the failure in place, rather
      // than resolving as if the delete had succeeded.
      throw err
    }
  }

  async function saveItem(
    input: MenuItemInput,
    extraGroupIds: string[],
    sizes: MenuItemSizeInput[],
    editingId: string | null
  ) {
    setError(null)
    try {
      const refreshed = await port.saveMenuItem({ editingId, item: input, extraGroupIds, sizes })
      setItems((prev) =>
        editingId ? prev.map((item) => (item.id === editingId ? refreshed : item)) : [refreshed, ...prev]
      )
      setFormMode(null)
    } catch {
      setError(t("saveError"))
    }
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div>
          <h2 className="text-2xl font-bold text-card-foreground">{t("title")}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <span className="nb-border-sm inline-flex w-fit shrink-0 items-center gap-2 rounded-full bg-muted px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-[0.08em] text-card-foreground">
          <span className="size-2.5 rounded-full bg-primary" />
          {t("availableCount", { count: items.filter((item) => item.isAvailable).length })}
        </span>
      </div>

      {error && (
        <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
      )}

      <ConfirmDialog
        open={itemPendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setItemPendingDelete(null)
        }}
        destructive
        title={t("deleteConfirmTitle")}
        description={t("deleteConfirmBody", {
          name: itemPendingDelete
            ? locale === "vi"
              ? itemPendingDelete.nameVi
              : itemPendingDelete.nameEn
            : "",
        })}
        confirmLabel={t("delete")}
        onConfirm={async () => {
          if (itemPendingDelete) await removeItem(itemPendingDelete.id)
        }}
      />

      {formMode && (
        <MenuItemForm
          categories={categoryList}
          initialItem={formMode.type === "edit" ? formMode.item : undefined}
          onCancel={() => setFormMode(null)}
          onSave={(input, extraGroupIds, sizes) =>
            saveItem(input, extraGroupIds, sizes, formMode?.type === "edit" ? formMode.item.id : null)
          }
          port={port}
        />
      )}

      <MenuCategoriesCard
        categories={categoryList}
        onCategoriesChange={setCategoryList}
        itemCountByCategory={itemCountByCategory}
        port={port}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-[260px] flex-1 flex-wrap items-center gap-3">
          <div className="relative min-w-[200px] flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value)
                setCurrentPage(1)
              }}
              placeholder={t("searchPlaceholder")}
              aria-label={t("searchPlaceholder")}
              className="nb-border h-12 rounded-xl bg-card pl-10"
            />
          </div>
          <div className="relative">
            <select
              value={selectedCategoryIds[0] ?? ""}
              onChange={(e) => {
                setSelectedCategoryIds(e.target.value ? [e.target.value] : [])
                setCurrentPage(1)
              }}
              aria-label={t("categoryLabel")}
              className="nb-border h-12 cursor-pointer appearance-none rounded-xl bg-card pl-4 pr-10 text-sm text-card-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
            >
              <option value="">{t("allCategoriesOption")}</option>
              {categoryList.map((category) => (
                <option key={category.id} value={category.id}>
                  {locale === "vi" ? category.nameVi : category.nameEn}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          </div>
        </div>
        <Button variant="neubrutal" className="h-12 w-full gap-2 rounded-xl px-5 tracking-wider sm:w-auto" onClick={() => setFormMode({ type: "add" })}>
          <Plus className="h-5 w-5" />
          {t("addItem")}
        </Button>
      </div>

      <div className="flex flex-col gap-3 md:hidden">
        {pagedItems.map((item) => {
          const Icon = ICONS[item.icon]
          const isAvailable = item.isAvailable
          return (
            <div key={item.id} className="nb-border nb-shadow flex flex-col gap-3 rounded-xl bg-card p-3">
              <div className="flex items-center gap-3">
                {item.imageUrl ? (
                  <Image
                    src={item.imageUrl}
                    alt=""
                    width={56}
                    height={56}
                    className="nb-border-sm h-14 w-14 shrink-0 rounded-xl object-cover"
                  />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                    <Icon className="h-6 w-6" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate font-bold text-card-foreground">
                      {locale === "vi" ? item.nameVi : item.nameEn}
                    </p>
                    {item.isPopular && (
                      <span className="nb-border-sm shrink-0 rounded-full bg-accent/30 px-1.5 py-0.5 text-[9px] font-extrabold text-accent-foreground">
                        {t("popularBadge")}
                      </span>
                    )}
                  </div>
                  <p className="truncate text-xs italic text-muted-foreground">
                    {locale === "vi" ? item.nameEn : item.nameVi}
                  </p>
                </div>
                <span className="shrink-0 font-bold text-primary">{formatVND(item.basePrice)}</span>
              </div>

              <div className="flex items-center justify-between gap-2 border-t pt-2">
                <div className="flex min-w-0 flex-wrap gap-1">
                  {item.categoryIds.map((categoryId) => (
                    <span
                      key={categoryId}
                      className={cn("nb-border-sm rounded-full px-2.5 py-1 text-xs font-extrabold", CATEGORY_BADGE_STYLE)}
                    >
                      {categoryLabel(categoryId)}
                    </span>
                  ))}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isAvailable}
                    aria-label={t("available")}
                    onClick={() => toggleAvailability(item)}
                    className={cn(
                      "relative h-6 w-11 shrink-0 rounded-full transition-colors",
                      isAvailable ? "bg-primary" : "bg-muted-foreground/30"
                    )}
                  >
                    <span
                      className={cn(
                        "absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform",
                        isAvailable ? "translate-x-5" : "translate-x-0"
                      )}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormMode({ type: "edit", item })}
                    aria-label={t("edit")}
                    title={t("edit")}
                    className="flex size-11 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-secondary/10"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setItemPendingDelete(item)}
                    aria-label={t("delete")}
                    title={t("delete")}
                    className="flex size-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          )
        })}

        <div className="flex flex-col items-center justify-between gap-3 rounded-xl border bg-muted/40 px-3 py-3">
          <span className="text-xs text-muted-foreground">
            {t("showingItems", {
              start: visibleItems.length === 0 ? 0 : pageStart + 1,
              end: Math.min(pageStart + PAGE_SIZE, visibleItems.length),
              total: visibleItems.length,
            })}
          </span>
          <div className="flex flex-wrap justify-center gap-1.5 [&>button]:min-h-11 [&>button]:min-w-11">
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={visiblePage === 1}
              className="nb-border-sm nb-press-sm rounded-lg bg-card px-3 py-1 text-xs font-extrabold text-muted-foreground disabled:pointer-events-none disabled:opacity-40"
            >
              {t("previous")}
            </button>
            {Array.from({ length: totalPages }, (_, i) => i + 1).map((page) => (
              <button
                key={page}
                type="button"
                onClick={() => setCurrentPage(page)}
                className={cn(
                  "nb-border-sm nb-press-sm rounded-lg px-3 py-1 text-xs font-extrabold",
                  page === visiblePage
                    ? "bg-primary text-primary-foreground"
                    : "bg-card text-muted-foreground"
                )}
              >
                {page}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={visiblePage === totalPages}
              className="nb-border-sm nb-press-sm rounded-lg bg-card px-3 py-1 text-xs font-extrabold text-muted-foreground disabled:pointer-events-none disabled:opacity-40"
            >
              {t("next")}
            </button>
          </div>
        </div>
      </div>

      <div className="nb-border-sm nb-shadow-sm hidden overflow-hidden rounded-xl bg-card md:block">
        <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b-2 border-ink bg-muted/60 text-left text-[11px] font-extrabold uppercase tracking-[0.08em] text-card-foreground">
              <th className="px-4 py-3.5">{t("imageColumn")}</th>
              <th className="px-4 py-3.5">{t("item")}</th>
              <th className="px-4 py-3.5">{t("categoryLabel")}</th>
              <th className="px-4 py-3.5">{t("price")}</th>
              <th className="px-4 py-3.5">{t("sizesColumn")}</th>
              <th className="px-4 py-3.5">{t("available")}</th>
              <th className="px-4 py-3.5">{t("popularColumn")}</th>
              <th className="px-4 py-3.5 text-right">{t("actions")}</th>
            </tr>
          </thead>
          <tbody className="divide-y-2 divide-border">
            {pagedItems.map((item) => {
              const Icon = ICONS[item.icon]
              const isAvailable = item.isAvailable
              return (
                <tr
                  key={item.id}
                  className={cn(
                    "transition-colors",
                    formMode?.type === "edit" && formMode.item.id === item.id ? "bg-primary/10" : "hover:bg-muted/40"
                  )}
                >
                  <td className="px-4 py-3">
                    {item.imageUrl ? (
                      <Image
                        src={item.imageUrl}
                        alt=""
                        width={48}
                        height={48}
                        className="nb-border-sm h-12 w-12 shrink-0 rounded-lg object-cover"
                      />
                    ) : (
                      <div className="nb-border-sm flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                        <Icon className="h-5 w-5" />
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <p className="text-base font-bold text-card-foreground">
                      {locale === "vi" ? item.nameVi : item.nameEn}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {locale === "vi" ? item.nameEn : item.nameVi}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {item.categoryIds.map((categoryId) => (
                        <span
                          key={categoryId}
                          className={cn("nb-border-sm rounded-full px-2.5 py-1 text-xs font-extrabold", CATEGORY_BADGE_STYLE)}
                        >
                          {categoryLabel(categoryId)}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-base font-bold text-primary">{formatVND(item.basePrice)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm text-muted-foreground">
                    {item.sizes.length > 0 ? t("sizesCount", { count: item.sizes.length }) : "—"}
                  </td>
                  <td className="px-4 py-3">
                    <ToggleSwitch checked={isAvailable} label={t("available")} onToggle={() => toggleAvailability(item)} />
                  </td>
                  <td className="px-4 py-3">
                    <ToggleSwitch checked={item.isPopular} label={t("popularColumn")} tone="secondary" onToggle={() => togglePopular(item)} />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setFormMode({ type: "edit", item })}
                        aria-label={t("edit")}
                        title={t("edit")}
                        className="nb-border-sm flex h-9 w-9 items-center justify-center rounded-lg bg-card text-card-foreground transition-colors hover:bg-muted"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setItemPendingDelete(item)}
                        aria-label={t("delete")}
                        title={t("delete")}
                        className="nb-border-sm flex h-9 w-9 items-center justify-center rounded-lg bg-card text-destructive transition-colors hover:bg-destructive/10"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        </div>

        <div className="flex flex-col items-center justify-between gap-3 border-t-2 border-border bg-muted/40 px-4 py-3 sm:flex-row">
          <span className="text-xs text-muted-foreground">
            {t("showingItems", {
              start: visibleItems.length === 0 ? 0 : pageStart + 1,
              end: Math.min(pageStart + PAGE_SIZE, visibleItems.length),
              total: visibleItems.length,
            })}
          </span>
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={visiblePage === 1}
              className="nb-border-sm nb-press-sm rounded-lg bg-card px-3 py-1 text-xs font-extrabold text-muted-foreground disabled:pointer-events-none disabled:opacity-40"
            >
              {t("previous")}
            </button>
            {Array.from({ length: totalPages }, (_, i) => i + 1).map((page) => (
              <button
                key={page}
                type="button"
                onClick={() => setCurrentPage(page)}
                className={cn(
                  "nb-border-sm nb-press-sm rounded-lg px-3 py-1 text-xs font-extrabold",
                  page === visiblePage
                    ? "bg-primary text-primary-foreground"
                    : "bg-card text-muted-foreground"
                )}
              >
                {page}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={visiblePage === totalPages}
              className="nb-border-sm nb-press-sm rounded-lg bg-card px-3 py-1 text-xs font-extrabold text-muted-foreground disabled:pointer-events-none disabled:opacity-40"
            >
              {t("next")}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function ToggleSwitch({
  checked,
  label,
  onToggle,
  tone = "primary",
}: {
  checked: boolean
  label: string
  onToggle: () => void
  tone?: "primary" | "secondary"
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onToggle}
      className={cn(
        "nb-border-sm relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors",
        checked ? (tone === "primary" ? "bg-primary" : "bg-secondary") : "bg-muted"
      )}
    >
      <span
        className={cn(
          "absolute left-0.5 h-4 w-4 rounded-full transition-transform",
          checked ? "translate-x-5 bg-white" : "translate-x-0 bg-muted-foreground/60"
        )}
      />
    </button>
  )
}
