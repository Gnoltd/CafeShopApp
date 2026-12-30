"use client"

import { useState } from "react"
import Image from "next/image"
import { useLocale, useTranslations } from "next-intl"
import { Coffee, CupSoda, Cookie, Milk, Check } from "lucide-react"
import { useRouter } from "@/i18n/navigation"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { formatVND } from "@/lib/format"
import { MENU_ITEM_NOTE_MAX_LENGTH, useSizeModifierSelection } from "@/hooks/useSizeModifierSelection"
import { SegmentedControl } from "@/components/motion/segmented-control"
import { PressFeedback } from "@/components/motion/press-feedback"
import { MenuOrderingNotice } from "@/components/customer/menu-ordering-notice"
import { QrScannerOverlay } from "@/components/customer/qr-scanner-overlay"
import { useGuestActiveTable } from "@/lib/guest-active-table"
import { addSelectionToActiveTable } from "@/lib/customer-active-table-order"
import type { MenuItem, MenuIcon } from "@/lib/supabase/menu-data"

const ICONS: Record<MenuIcon, typeof Coffee> = {
  coffee: Coffee,
  "cup-soda": CupSoda,
  cookie: Cookie,
  milk: Milk,
}

export function ProductDetail({ item }: { item: MenuItem }) {
  const locale = useLocale()
  const t = useTranslations("Menu")
  const router = useRouter()
  const activeTable = useGuestActiveTable()
  const [scanning, setScanning] = useState(false)
  const [isAdding, setIsAdding] = useState(false)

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

  async function handleOrder() {
    if (!activeTable?.qrToken) {
      setScanning(true)
      return
    }
    setIsAdding(true)
    try {
      const outcome = await addSelectionToActiveTable(activeTable.qrToken, selection)
      if (outcome === "rescan_required") {
        setScanning(true)
        return
      }
      router.push(`/table/${activeTable.qrToken}`)
    } finally {
      setIsAdding(false)
    }
  }

  const name = locale === "vi" ? item.nameVi : item.nameEn
  const description = locale === "vi" ? item.descriptionVi : item.descriptionEn
  const Icon = ICONS[item.icon]

  return (
    <div className="mx-auto w-full max-w-2xl pb-8 md:max-w-5xl md:px-8 pt-4">
      <div className="px-4 md:px-0"><MenuOrderingNotice /></div>
      <div className="flex flex-col gap-6 md:flex-row md:items-start md:gap-10">
        {/* Left Column: Hero image (sticky) */}
        <div className="w-full md:w-[40%] md:sticky md:top-20 md:self-start">
          <div className="nb-border nb-shadow relative flex h-64 w-full items-center justify-center overflow-hidden bg-chip text-muted-foreground sm:h-80 md:h-[400px] md:rounded-2xl">
            {item.imageUrl ? (
              <Image
                src={item.imageUrl}
                alt={name}
                fill
                sizes="(max-width: 768px) 100vw, 40vw"
                className="object-cover"
                priority
              />
            ) : (
              <Icon className="h-20 w-20" />
            )}
          </div>
        </div>

        {/* Right Column: Details & Selections */}
        <div className="flex-1 px-4 md:px-0">
          <div className="flex items-start justify-between gap-3">
            <h1 className="text-2xl font-bold text-card-foreground md:text-3xl">{name}</h1>
            <span className="whitespace-nowrap text-xl font-extrabold text-price md:text-2xl">{formatVND(price)}</span>
          </div>

          <p className="mt-3 text-sm text-muted-foreground md:text-base">{description}</p>

          {item.hasSizeOptions && item.sizes.length > 0 && (
            <section className="mt-6 flex flex-col gap-2">
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t("size")}
              </span>
              <SegmentedControl
                variant="tabs"
                layoutId="product-size-pill"
                value={selectedSizeId ?? ""}
                onChange={setSelectedSizeId}
                options={item.sizes.map((size) => ({
                  value: size.id,
                  label: size.priceDelta > 0 ? `${size.name} +${formatVND(size.priceDelta)}` : size.name,
                }))}
              />
            </section>
          )}

          {extraGroups.length > 0 && (
            <section className="mt-6 flex flex-col gap-2">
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
                        "nb-border-sm nb-shadow-sm nb-press-sm flex items-center justify-between rounded-lg px-3 py-2 text-sm",
                        selected
                          ? "bg-primary/10 font-bold text-card-foreground"
                          : "bg-card text-card-foreground"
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
            </section>
          )}

          {otherGroups.map((group) => {
            const hasPricedOption = group.options.some((o) => o.priceDelta > 0)
            return (
              <section key={group.id} className="mt-6 flex flex-col gap-2">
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
                          "nb-border-sm nb-shadow-sm nb-press-sm flex flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-left text-sm",
                          selected
                            ? "bg-primary/10 font-bold text-card-foreground"
                            : "bg-card text-card-foreground"
                        )}
                      >
                        <div className="flex w-full items-center justify-between gap-1.5">
                          <span>{locale === "vi" ? option.nameVi : option.nameEn}</span>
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
              </section>
            )
          })}

          <section className="mt-6 flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="product-detail-note"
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
              id="product-detail-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={MENU_ITEM_NOTE_MAX_LENGTH}
              rows={2}
              placeholder={t("notePlaceholder")}
              className="nb-border-sm w-full resize-none rounded-lg bg-card px-3 py-2 text-sm text-card-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
          </section>

          <div className="mt-6">
            <Button
              variant="neubrutal"
              className="h-12 w-full text-base"
              disabled={!item.isAvailable || isAdding}
              onClick={handleOrder}
            >
              {activeTable?.qrToken
                ? `${t("orderAtTable", { number: activeTable.number })} · ${formatVND(price)}`
                : `${t("scanAndOrder")} · ${formatVND(price)}`}
            </Button>
          </div>
        </div>
      </div>
      {scanning && <QrScannerOverlay onClose={() => setScanning(false)} />}
    </div>
  )
}
