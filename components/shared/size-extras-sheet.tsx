"use client"

import { useLocale, useTranslations } from "next-intl"
import { X, Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { formatVND } from "@/lib/format"
import { BottomSheet } from "@/components/motion/bottom-sheet"
import { DialogClose, DialogTitle } from "@/components/ui/dialog"
import { SegmentedControl } from "@/components/motion/segmented-control"
import { PressFeedback } from "@/components/motion/press-feedback"
import { ItemImage } from "@/components/customer/item-image"
import { MENU_ITEM_NOTE_MAX_LENGTH, useSizeModifierSelection } from "@/hooks/useSizeModifierSelection"
import type { MenuItemSelection } from "@/lib/menu-selection-types"
import type { MenuItem } from "@/lib/supabase/menu-data"

/**
 * BottomSheet picker for configuring item size and modifiers before adding
 * to a table session. Emits the canonical MenuItemSelection directly from
 * useSizeModifierSelection so callers pass it through without shape mapping.
 */
export function SizeExtrasSheet({
  item,
  onAdd,
  onClose,
  actionLabel,
}: {
  item: MenuItem
  onAdd: (selection: MenuItemSelection) => void
  onClose: () => void
  /** Overrides the default "Add" CTA (e.g. "Scan QR to order" on the public menu). */
  actionLabel?: string
}) {
  const locale = useLocale()
  const t = useTranslations("Menu")
  const {
    selectedSizeId,
    setSelectedSizeId,
    selectedModifiers,
    toggleModifier,
    note,
    setNote,
    selection,
    price,
    extraGroups,
    otherGroups,
  } = useSizeModifierSelection(item)

  function handleAdd() {
    onAdd(selection)
    onClose()
  }

  return (
    <BottomSheet onClose={onClose}>
      <div className="flex items-center justify-between border-b px-5 py-4">
        <DialogTitle className="text-base font-bold text-card-foreground">
          {locale === "vi" ? item.nameVi : item.nameEn}
        </DialogTitle>
        <DialogClose
          className="flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
          aria-label={t("close")}
        >
          <X className="h-5 w-5" />
        </DialogClose>
      </div>

      <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto px-5 py-4">
        <ItemImage item={item} className="aspect-[16/10] w-full shrink-0 rounded-xl" sizes="(max-width: 768px) 100vw, 480px" />
        {(locale === "vi" ? item.descriptionVi : item.descriptionEn) && (
          <p className="text-sm leading-relaxed text-muted-foreground">
            {locale === "vi" ? item.descriptionVi : item.descriptionEn}
          </p>
        )}
        {item.hasSizeOptions && item.sizes.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("size")}</span>
            <SegmentedControl
              variant="tabs"
              layoutId="size-extras-sheet-size-pill"
              value={selectedSizeId ?? ""}
              onChange={setSelectedSizeId}
              options={item.sizes.map((size) => ({
                value: size.id,
                label: size.priceDelta > 0 ? `${size.name} +${formatVND(size.priceDelta)}` : size.name,
              }))}
            />
          </div>
        )}

        {extraGroups.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t("extrasLabel")}
            </span>
            <div className="flex flex-col gap-2">
              {extraGroups.map((group) => {
                const option = group.options[0]
                const selected = selectedModifiers[group.id] === option.id
                return (
                  <PressFeedback
                    key={group.id}
                    type="button"
                    onClick={() => toggleModifier(group, option.id)}
                    className={cn(
                      "flex items-center justify-between rounded-lg border-2 px-3 py-2 text-sm transition-colors",
                      selected
                        ? "border-primary bg-primary/10 font-semibold text-card-foreground"
                        : "border-border text-card-foreground"
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <Check className={cn("h-4 w-4 shrink-0", selected ? "text-primary" : "text-transparent")} />
                      <span>{locale === "vi" ? option.nameVi : option.nameEn}</span>
                    </div>
                    <span className={selected ? "text-primary" : "text-muted-foreground"}>
                      {option.priceDelta > 0 ? `+${formatVND(option.priceDelta)}` : t("freeLabel")}
                    </span>
                  </PressFeedback>
                )
              })}
            </div>
          </div>
        )}

        {otherGroups.map((group) => {
          const hasPricedOption = group.options.some((o) => o.priceDelta > 0)
          return (
            <div key={group.id} className="flex flex-col gap-2">
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {locale === "vi" ? group.nameVi : group.nameEn}
              </span>
              <div className="grid grid-cols-2 gap-2">
                {group.options.map((option) => {
                  const selected = selectedModifiers[group.id] === option.id
                  return (
                    <PressFeedback
                      key={option.id}
                      type="button"
                      onClick={() => toggleModifier(group, option.id)}
                      className={cn(
                        "flex flex-col items-start gap-0.5 rounded-lg border-2 px-3 py-2 text-left text-sm transition-colors",
                        selected
                          ? "border-primary bg-primary/10 font-semibold text-card-foreground"
                          : "border-border text-card-foreground"
                      )}
                    >
                      <div className="flex w-full items-center justify-between gap-1.5">
                        <span className="leading-snug">{locale === "vi" ? option.nameVi : option.nameEn}</span>
                        {selected && <Check className="h-4 w-4 shrink-0 text-primary" />}
                      </div>
                      {hasPricedOption && (
                        <span className="text-xs text-muted-foreground">
                          {option.priceDelta > 0 ? `+${formatVND(option.priceDelta)}` : t("freeLabel")}
                        </span>
                      )}
                    </PressFeedback>
                  )
                })}
              </div>
            </div>
          )
        })}

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="menu-item-note-input"
              className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
            >
              {t("noteLabel")}
            </label>
            {note.length > 0 && (
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {note.length}/{MENU_ITEM_NOTE_MAX_LENGTH}
              </span>
            )}
          </div>
          <textarea
            id="menu-item-note-input"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={MENU_ITEM_NOTE_MAX_LENGTH}
            rows={2}
            placeholder={t("notePlaceholder")}
            className="nb-border-sm w-full resize-none rounded-lg bg-card px-3 py-2 text-sm text-card-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 border-t px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <span className="shrink-0 text-lg font-bold text-primary">{formatVND(price)}</span>
        <Button onClick={handleAdd} className="h-12 min-w-0 flex-1 rounded-xl px-5 font-bold sm:flex-none">
          <span className="truncate">{actionLabel ?? t("add")}</span>
        </Button>
      </div>
    </BottomSheet>
  )
}
