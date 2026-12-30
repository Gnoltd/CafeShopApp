"use client"

import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"
import { createSupabaseMenuAdapter, type MenuCategory, type MenuPort } from "@/lib/supabase/menu-data"
import { isCloudflareD1Backend } from "@/lib/backend-mode"
import { createApiMenuAdapter } from "@/lib/api/menu-adapter"

export function MenuCategoriesCard({
  categories,
  onCategoriesChange,
  itemCountByCategory,
  port: injectedPort,
}: {
  categories: MenuCategory[]
  onCategoriesChange: (categories: MenuCategory[]) => void
  itemCountByCategory: Record<string, number>
  port?: MenuPort
}) {
  const locale = useLocale()
  const t = useTranslations("AdminMenu")
  const [defaultPort] = useState<MenuPort>(() =>
    injectedPort ??
    (isCloudflareD1Backend() ? createApiMenuAdapter() : createSupabaseMenuAdapter(createClient()))
  )
  const port = injectedPort ?? defaultPort
  const [isEditing, setIsEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isAdding, setIsAdding] = useState(false)

  async function handleRename(category: MenuCategory, field: "nameVi" | "nameEn", value: string) {
    const trimmed = value.trim()
    if (!trimmed || trimmed === category[field]) return
    setError(null)
    try {
      await port.updateCategory(category.id, {
        nameVi: field === "nameVi" ? trimmed : category.nameVi,
        nameEn: field === "nameEn" ? trimmed : category.nameEn,
      })
      onCategoriesChange(
        categories.map((c) => (c.id === category.id ? { ...c, [field]: trimmed } : c))
      )
    } catch {
      setError(t("categorySaveError"))
    }
  }

  async function handleAdd() {
    setError(null)
    setIsAdding(true)
    try {
      const nextSortOrder = categories.reduce((max, c) => Math.max(max, c.sortOrder), 0) + 1
      const created = await port.createCategory({
        nameVi: t("categoriesTitle"),
        nameEn: t("categoriesTitle"),
        sortOrder: nextSortOrder,
      })
      onCategoriesChange([...categories, created])
    } catch {
      setError(t("categorySaveError"))
    } finally {
      setIsAdding(false)
    }
  }

  async function handleRemove(category: MenuCategory) {
    setError(null)
    try {
      await port.deleteCategory(category.id)
      onCategoriesChange(categories.filter((c) => c.id !== category.id))
    } catch {
      // The FK constraint (menu_items_category_id_fkey, ON DELETE RESTRICT)
      // is what actually stops this while items still reference the
      // category -- there's no client-side count check to duplicate.
      setError(t("categoryDeleteError"))
    }
  }

  return (
    <section className="nb-border nb-shadow flex flex-col gap-3 rounded-xl bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-card-foreground">{t("categoriesTitle")}</h2>
        <button
          type="button"
          onClick={() => setIsEditing((v) => !v)}
          className="nb-border-sm nb-shadow-sm nb-press-sm inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl bg-muted px-3.5 py-2 text-sm font-bold text-card-foreground hover:bg-accent/40"
        >
          {isEditing ? t("doneCategories") : t("manageCategories")}
        </button>
      </div>

      {error && <p className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs font-semibold text-destructive">{error}</p>}

      {isEditing ? (
        <div className="flex flex-col gap-2">
          {categories.map((category) => (
            <div key={category.id} className="flex items-center gap-1.5">
              <input
                defaultValue={category.nameVi}
                onBlur={(e) => handleRename(category, "nameVi", e.target.value)}
                placeholder={t("nameViLabel")}
                className="nb-border-sm h-11 min-w-0 flex-1 rounded-xl bg-card px-3 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
              <input
                defaultValue={category.nameEn}
                onBlur={(e) => handleRename(category, "nameEn", e.target.value)}
                placeholder={t("nameEnLabel")}
                className="nb-border-sm h-11 min-w-0 flex-1 rounded-xl bg-card px-3 text-sm italic focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
              <button
                type="button"
                onClick={() => handleRemove(category)}
                aria-label={t("removeCategory")}
                title={t("removeCategory")}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
          <Button variant="outline" size="sm" className="nb-border-sm h-11 w-full rounded-xl font-bold" onClick={handleAdd} disabled={isAdding}>
            {t("addCategory")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2.5">
          {categories.map((category) => (
            <span key={category.id} className="nb-border-sm inline-flex min-h-9 items-center gap-2 rounded-full bg-muted px-3.5 py-1.5 text-sm font-bold text-foreground">
              {locale === "vi" ? category.nameVi : category.nameEn}
              <span className="text-xs text-muted-foreground">{itemCountByCategory[category.id] ?? 0}</span>
            </span>
          ))}
        </div>
      )}
    </section>
  )
}
