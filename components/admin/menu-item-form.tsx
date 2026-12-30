"use client"

import { useEffect, useRef, useState } from "react"
import Image from "next/image"
import { useTranslations } from "next-intl"
import {
  UploadCloud,
  X,
  Plus,
  Pencil,
  ChevronUp,
  ChevronDown,
  Check,
  Coffee,
  CupSoda,
  Cookie,
  Milk,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { FormDialog } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { formatVND } from "@/lib/format"
import { createClient } from "@/lib/supabase/client"
import { isCloudflareD1Backend } from "@/lib/backend-mode"
import { createApiMenuAdapter } from "@/lib/api/menu-adapter"
import {
  createSupabaseMenuAdapter,
  validateMenuItemImageFile,
} from "@/lib/supabase/menu-data"
import type {
  MenuCategory,
  MenuIcon,
  MenuItem,
  MenuItemInput,
  MenuItemSizeInput,
  MenuModifierGroup,
  MenuPort,
} from "@/lib/supabase/menu-data"

const ICON_OPTIONS: { value: MenuIcon; Icon: typeof Coffee; label: string }[] = [
  { value: "coffee", Icon: Coffee, label: "Coffee" },
  { value: "cup-soda", Icon: CupSoda, label: "Cold Drink" },
  { value: "cookie", Icon: Cookie, label: "Bakery" },
  { value: "milk", Icon: Milk, label: "Milk / Yogurt" },
]

export function MenuItemForm({
  categories,
  initialItem,
  onCancel,
  onSave,
  port: injectedPort,
}: {
  categories: MenuCategory[]
  initialItem?: MenuItem
  onCancel: () => void
  onSave: (input: MenuItemInput, extraGroupIds: string[], sizes: MenuItemSizeInput[]) => void | Promise<void>
  port?: MenuPort
}) {
  const t = useTranslations("AdminMenu")
  const fileInputRef = useRef<HTMLInputElement>(null)
  const isEditing = Boolean(initialItem)

  const [nameVi, setNameVi] = useState(initialItem?.nameVi ?? "")
  const [nameEn, setNameEn] = useState(initialItem?.nameEn ?? "")
  const [categoryIds, setCategoryIds] = useState<string[]>(
    initialItem?.categoryIds ?? (categories[0] ? [categories[0].id] : [])
  )
  const [price, setPrice] = useState(initialItem ? String(initialItem.basePrice) : "")
  const [descriptionVi, setDescriptionVi] = useState(initialItem?.descriptionVi ?? "")
  const [descriptionEn, setDescriptionEn] = useState(initialItem?.descriptionEn ?? "")
  const [icon, setIcon] = useState<MenuIcon>(initialItem?.icon ?? "coffee")
  const [isAvailable, setIsAvailable] = useState(initialItem?.isAvailable ?? true)
  const [isPopular, setIsPopular] = useState(initialItem?.isPopular ?? false)
  const [hasSizeOptions, setHasSizeOptions] = useState(initialItem?.hasSizeOptions ?? true)
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(initialItem?.imageUrl ?? null)
  // Tracks whether *this form* created the current preview URL via
  // createObjectURL — an inherited initialItem.imageUrl may still be
  // referenced by the table row / Menu grid / Product Detail Page, so we
  // must never revoke a URL we didn't create ourselves.
  const [ownsPreviewUrl, setOwnsPreviewUrl] = useState(false)
  const [isDraggingOver, setIsDraggingOver] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isUploading, setIsUploading] = useState(false)
  const [isSaving, setIsSaving] = useState(false)

  const [sizes, setSizes] = useState<{ name: string; price: string }[]>(
    initialItem?.sizes.map((s) => ({ name: s.name, price: String(s.priceDelta) })) ?? []
  )
  const [sizesError, setSizesError] = useState<string | null>(null)

  function addSize() {
    setSizes((prev) => [...prev, { name: "", price: "0" }])
  }

  function updateSizeName(index: number, name: string) {
    setSizes((prev) => prev.map((s, i) => (i === index ? { ...s, name } : s)))
  }

  function updateSizePrice(index: number, price: string) {
    setSizes((prev) => prev.map((s, i) => (i === index ? { ...s, price } : s)))
  }

  function removeSize(index: number) {
    setSizes((prev) => prev.filter((_, i) => i !== index))
  }

  function moveSize(index: number, direction: -1 | 1) {
    setSizes((prev) => {
      const target = index + direction
      if (target < 0 || target >= prev.length) return prev
      const next = [...prev]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  const [defaultPort] = useState<MenuPort>(() =>
    injectedPort ??
    (isCloudflareD1Backend() ? createApiMenuAdapter() : createSupabaseMenuAdapter(createClient()))
  )
  const port = injectedPort ?? defaultPort
  const [optionGroups, setOptionGroups] = useState<MenuModifierGroup[]>([])
  const [selectedOptionGroupIds, setSelectedOptionGroupIds] = useState<string[]>(
    initialItem?.modifierGroups.filter((g) => g.options.length > 1).map((g) => g.id) ?? []
  )
  type DraftOptionRow = { id?: string; nameVi: string; nameEn: string; price: string }
  const [showAddOptionGroupForm, setShowAddOptionGroupForm] = useState(false)
  const [newGroupNameVi, setNewGroupNameVi] = useState("")
  const [newGroupNameEn, setNewGroupNameEn] = useState("")
  const [newGroupOptions, setNewGroupOptions] = useState<DraftOptionRow[]>([
    { nameVi: "", nameEn: "", price: "0" },
    { nameVi: "", nameEn: "", price: "0" },
  ])
  const [optionGroupError, setOptionGroupError] = useState<string | null>(null)
  const [isSavingOptionGroup, setIsSavingOptionGroup] = useState(false)

  const [editingOptionGroupId, setEditingOptionGroupId] = useState<string | null>(null)
  const [editGroupNameVi, setEditGroupNameVi] = useState("")
  const [editGroupNameEn, setEditGroupNameEn] = useState("")
  const [editGroupOptions, setEditGroupOptions] = useState<DraftOptionRow[]>([])
  const [editOptionGroupError, setEditOptionGroupError] = useState<string | null>(null)

  const [extraGroups, setExtraGroups] = useState<MenuModifierGroup[]>([])
  const [selectedExtraIds, setSelectedExtraIds] = useState<string[]>(
    initialItem?.modifierGroups.filter((g) => g.options.length === 1).map((g) => g.id) ?? []
  )
  const [showAddExtraForm, setShowAddExtraForm] = useState(false)
  const [newExtraNameVi, setNewExtraNameVi] = useState("")
  const [newExtraNameEn, setNewExtraNameEn] = useState("")
  const [newExtraPrice, setNewExtraPrice] = useState("")
  const [extrasError, setExtrasError] = useState<string | null>(null)

  const [editingExtraId, setEditingExtraId] = useState<string | null>(null)
  const [editExtraNameVi, setEditExtraNameVi] = useState("")
  const [editExtraNameEn, setEditExtraNameEn] = useState("")
  const [editExtraPrice, setEditExtraPrice] = useState("")
  const [editExtraError, setEditExtraError] = useState<string | null>(null)
  const [isSavingExtra, setIsSavingExtra] = useState(false)

  useEffect(() => {
    let active = true
    port
      .getModifierGroups()
      .then((groups) => {
        if (!active) return
        setOptionGroups(groups.filter((g) => g.options.length > 1))
        setExtraGroups(groups.filter((g) => g.options.length === 1))
      })
      .catch(() => {
        // Keep empty extras list if the initial read fails so item editing remains usable.
      })
    return () => {
      active = false
    }
  }, [port])

  useEffect(() => {
    return () => {
      if (imagePreviewUrl && ownsPreviewUrl) URL.revokeObjectURL(imagePreviewUrl)
    }
  }, [imagePreviewUrl, ownsPreviewUrl])

  function selectFile(file: File | null) {
    if (!file) return
    const validationError = validateMenuItemImageFile(file)
    if (validationError === "invalid_type") {
      setError(t("imageInvalidTypeError"))
      return
    }
    if (validationError === "too_large") {
      setError(t("imageTooLargeError"))
      return
    }
    setError(null)
    if (imagePreviewUrl && ownsPreviewUrl) URL.revokeObjectURL(imagePreviewUrl)
    setImageFile(file)
    setImagePreviewUrl(URL.createObjectURL(file))
    setOwnsPreviewUrl(true)
  }

  function removeImage() {
    if (imagePreviewUrl && ownsPreviewUrl) URL.revokeObjectURL(imagePreviewUrl)
    setImageFile(null)
    setImagePreviewUrl(null)
    setOwnsPreviewUrl(false)
  }

  function openOptionGroupEdit(group: MenuModifierGroup) {
    setEditingOptionGroupId(group.id)
    setEditGroupNameVi(group.nameVi)
    setEditGroupNameEn(group.nameEn)
    setEditGroupOptions(
      group.options.map((o) => ({
        id: o.id,
        nameVi: o.nameVi,
        nameEn: o.nameEn,
        price: String(o.priceDelta),
      }))
    )
    setEditOptionGroupError(null)
  }

  function parseDraftOptionRows(rows: DraftOptionRow[]) {
    if (rows.length < 2) return null
    const parsed = rows.map((row) => ({
      id: row.id,
      nameVi: row.nameVi.trim(),
      nameEn: row.nameEn.trim(),
      priceDelta: Number(row.price),
    }))
    if (
      parsed.some(
        (row) => !row.nameVi || !row.nameEn || !Number.isFinite(row.priceDelta) || row.priceDelta < 0
      )
    ) {
      return null
    }
    return parsed
  }

  function moveDraftRow(
    setter: React.Dispatch<React.SetStateAction<DraftOptionRow[]>>,
    index: number,
    direction: -1 | 1
  ) {
    setter((prev) => {
      const target = index + direction
      if (target < 0 || target >= prev.length) return prev
      const next = [...prev]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  async function handleAddOptionGroup() {
    const parsedOptions = parseDraftOptionRows(newGroupOptions)
    if (!newGroupNameVi.trim() || !newGroupNameEn.trim() || !parsedOptions) {
      setOptionGroupError(t("optionGroupRequiredFieldsError"))
      return
    }
    setOptionGroupError(null)
    setIsSavingOptionGroup(true)
    try {
      const created = await port.createModifierGroup({
        nameVi: newGroupNameVi.trim(),
        nameEn: newGroupNameEn.trim(),
        required: false,
        options: parsedOptions,
      })
      setOptionGroups((prev) => [...prev, created])
      setSelectedOptionGroupIds((prev) => [...prev, created.id])
      setNewGroupNameVi("")
      setNewGroupNameEn("")
      setNewGroupOptions([
        { nameVi: "", nameEn: "", price: "0" },
        { nameVi: "", nameEn: "", price: "0" },
      ])
      setShowAddOptionGroupForm(false)
    } catch {
      setOptionGroupError(t("optionGroupSaveError"))
    } finally {
      setIsSavingOptionGroup(false)
    }
  }

  async function handleSaveOptionGroupEdit(group: MenuModifierGroup) {
    const parsedOptions = parseDraftOptionRows(editGroupOptions)
    if (!editGroupNameVi.trim() || !editGroupNameEn.trim() || !parsedOptions) {
      setEditOptionGroupError(t("optionGroupRequiredFieldsError"))
      return
    }
    setEditOptionGroupError(null)
    setIsSavingOptionGroup(true)
    try {
      const updated = await port.updateModifierGroup(group.id, {
        nameVi: editGroupNameVi.trim(),
        nameEn: editGroupNameEn.trim(),
        required: group.required,
        options: parsedOptions,
      })
      setOptionGroups((prev) => prev.map((g) => (g.id === group.id ? updated : g)))
      setEditingOptionGroupId(null)
    } catch (err) {
      const msg = err instanceof Error ? err.message : ""
      setEditOptionGroupError(
        msg.toLowerCase().includes("referenced") || msg.toLowerCase().includes("in_use")
          ? t("optionInUseDeleteError")
          : t("optionGroupSaveError")
      )
    } finally {
      setIsSavingOptionGroup(false)
    }
  }

  async function handleAddExtra() {
    const parsedPrice = Number(newExtraPrice)
    if (!newExtraNameVi.trim() || !newExtraNameEn.trim() || !Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setExtrasError(t("extraRequiredFieldsError"))
      return
    }
    setExtrasError(null)
    try {
      const created = await port.createModifierGroup({
        nameVi: newExtraNameVi.trim(),
        nameEn: newExtraNameEn.trim(),
        priceDelta: parsedPrice,
      })
      setExtraGroups((prev) => [...prev, created])
      setSelectedExtraIds((prev) => [...prev, created.id])
      setNewExtraNameVi("")
      setNewExtraNameEn("")
      setNewExtraPrice("")
      setShowAddExtraForm(false)
    } catch {
      setExtrasError(t("extraSaveError"))
    }
  }

  function openExtraEdit(group: MenuModifierGroup) {
    setEditingExtraId(group.id)
    setEditExtraNameVi(group.nameVi)
    setEditExtraNameEn(group.nameEn)
    setEditExtraPrice(String(group.options[0].priceDelta))
    setEditExtraError(null)
  }

  async function handleSaveExtraEdit(group: MenuModifierGroup) {
    const parsedPrice = Number(editExtraPrice)
    if (!editExtraNameVi.trim() || !editExtraNameEn.trim() || !Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setEditExtraError(t("extraRequiredFieldsError"))
      return
    }
    setEditExtraError(null)
    setIsSavingExtra(true)
    try {
      const updated = await port.updateModifierGroup(group.id, {
        nameVi: editExtraNameVi.trim(),
        nameEn: editExtraNameEn.trim(),
        priceDelta: parsedPrice,
      })
      setExtraGroups((prev) => prev.map((g) => (g.id === group.id ? updated : g)))
      setEditingExtraId(null)
    } catch {
      setEditExtraError(t("extraEditSaveError"))
    } finally {
      setIsSavingExtra(false)
    }
  }

  async function handleSave() {
    const parsedPrice = Number(price)
    if (!nameVi.trim() || !nameEn.trim() || categoryIds.length === 0 || !Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      setError(t("requiredFieldsError"))
      return
    }

    if (sizes.some((s) => !s.name.trim())) {
      setSizesError(t("sizeRequiredFieldsError"))
      return
    }
    const parsedSizes: MenuItemSizeInput[] = sizes.map((s) => ({ name: s.name.trim(), priceDelta: Number(s.price) }))
    if (parsedSizes.some((s) => !Number.isFinite(s.priceDelta) || s.priceDelta < 0)) {
      setSizesError(t("sizeRequiredFieldsError"))
      return
    }
    setSizesError(null)

    // imagePreviewUrl is a blob: URL only when imageFile is also set (see
    // selectFile/removeImage above, which always set/clear both together) —
    // so a real upload is needed exactly when imageFile is present; any
    // inherited real URL (editing without changing the photo) or null
    // (removed) passes through untouched.
    let finalImageUrl: string | null = imagePreviewUrl
    if (imageFile) {
      setIsUploading(true)
      try {
        finalImageUrl = await port.uploadMenuItemImage(imageFile)
      } catch {
        setError(t("imageUploadError"))
        return
      } finally {
        setIsUploading(false)
      }
    }

    setError(null)
    setIsSaving(true)
    // onSave (the parent's saveItem) already catches its own errors and
    // sets a page-level error banner rather than rejecting — so this only
    // needs to track "is the write still outstanding" for FormDialog's
    // Escape/backdrop guard, not branch on success/failure itself.
    Promise.resolve(onSave(
      {
        categoryIds,
        nameVi: nameVi.trim(),
        nameEn: nameEn.trim(),
        descriptionVi: descriptionVi.trim(),
        descriptionEn: descriptionEn.trim(),
        basePrice: parsedPrice,
        icon,
        isAvailable,
        isPopular,
        hasSizeOptions,
        imageUrl: finalImageUrl,
      },
      Array.from(new Set([...selectedOptionGroupIds, ...selectedExtraIds])),
      parsedSizes
    )).finally(() => setIsSaving(false))
  }

  return (
    <FormDialog
      onClose={onCancel}
      size="xl"
      placement="end"
      title={isEditing ? t("editItemTitle") : t("addItem")}
      description={initialItem ? initialItem.nameVi : undefined}
      isBusy={isUploading || isSaving}
      footer={
        <>
          <Button variant="neubrutal" className="h-12 bg-card px-5 text-foreground" onClick={onCancel}>
            {t("cancel")}
          </Button>
          <Button variant="neubrutal" className="h-12 px-6 tracking-wider" onClick={handleSave} disabled={isUploading || isSaving}>
            {isUploading ? t("uploadingButton") : t("save")}
          </Button>
        </>
      }
    >
      {error && (
        <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">{t("nameViLabel")}</label>
          <Input value={nameVi} onChange={(e) => setNameVi(e.target.value)} className="h-10" />
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">{t("nameEnLabel")}</label>
          <Input value={nameEn} onChange={(e) => setNameEn(e.target.value)} className="h-10" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5 sm:col-span-2">
          <div className="flex items-baseline justify-between gap-2">
            <label className="text-xs font-medium text-muted-foreground">{t("categoryLabel")}</label>
            <span className="text-[11px] font-medium text-muted-foreground">{t("multiCategoryHint")}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {categories.map((category) => {
              const isOn = categoryIds.includes(category.id)
              return (
                <button
                  key={category.id}
                  type="button"
                  onClick={() =>
                    setCategoryIds((prev) =>
                      isOn ? prev.filter((id) => id !== category.id) : [...prev, category.id]
                    )
                  }
                  className={cn(
                    "nb-border-sm flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-bold transition-colors",
                    isOn ? "bg-primary text-primary-foreground" : "bg-card text-card-foreground"
                  )}
                >
                  {isOn && <Check className="h-3.5 w-3.5" />}
                  {category.nameVi} / {category.nameEn}
                </button>
              )
            })}
          </div>
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">{t("priceLabel")}</label>
          <Input
            type="number"
            min={0}
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            className="h-10"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">{t("descriptionViLabel")}</label>
          <textarea
            value={descriptionVi}
            onChange={(e) => setDescriptionVi(e.target.value)}
            rows={3}
            className="nb-border-sm w-full resize-none rounded-lg bg-card px-3 py-2 text-sm text-card-foreground focus:outline-none"
          />
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">{t("descriptionEnLabel")}</label>
          <textarea
            value={descriptionEn}
            onChange={(e) => setDescriptionEn(e.target.value)}
            rows={3}
            className="nb-border-sm w-full resize-none rounded-lg bg-card px-3 py-2 text-sm text-card-foreground focus:outline-none"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-muted-foreground">{t("photoLabel")}</label>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => selectFile(e.target.files?.[0] ?? null)}
        />
        {imagePreviewUrl ? (
          <div className="nb-border-sm flex items-center gap-3 rounded-lg bg-card p-3">
            {ownsPreviewUrl ? (
              // Local blob: URL from a just-selected file — next/image
              // can't optimize object URLs without `unoptimized`, so
              // this branch stays a raw <img>.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={imagePreviewUrl} alt="" className="h-24 w-24 rounded-lg object-cover" />
            ) : (
              <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-lg">
                <Image src={imagePreviewUrl} alt="" fill sizes="96px" className="object-cover" />
              </div>
            )}
            <span className="flex-1 truncate text-sm text-muted-foreground">
              {imageFile?.name ?? t("currentPhoto")}
            </span>
            <button
              type="button"
              onClick={removeImage}
              aria-label={t("removeImage")}
              title={t("removeImage")}
              className="rounded-full p-1.5 text-muted-foreground hover:bg-muted hover:text-destructive"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div
            onDragOver={(e) => {
              e.preventDefault()
              setIsDraggingOver(true)
            }}
            onDragLeave={() => setIsDraggingOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setIsDraggingOver(false)
              selectFile(e.dataTransfer.files?.[0] ?? null)
            }}
            className={cn(
              "flex flex-col items-center gap-2 rounded-lg border-2 border-dashed p-6 text-center transition-colors",
              isDraggingOver ? "border-primary bg-primary/5" : "border-input"
            )}
          >
            <UploadCloud className="h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">{t("dragDropText")}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
            >
              {t("browseButton")}
            </Button>
          </div>
        )}
      </div>

      <div className="nb-border-sm flex items-center justify-between rounded-lg bg-card p-3">
        <span className="text-sm font-medium text-card-foreground">{t("availableToggle")}</span>
        <button
          type="button"
          role="switch"
          aria-checked={isAvailable}
          onClick={() => setIsAvailable((prev) => !prev)}
          className={cn(
            "relative h-6 w-11 rounded-full transition-colors",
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
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-muted-foreground">{t("iconLabel")}</label>
        <div className="flex gap-2">
          {ICON_OPTIONS.map(({ value, Icon, label }) => {
            const active = icon === value
            return (
              <button
                key={value}
                type="button"
                onClick={() => setIcon(value)}
                aria-pressed={active}
                aria-label={label}
                title={label}
                className={cn(
                  "nb-border-sm nb-press-sm flex h-11 w-11 items-center justify-center rounded-xl transition-colors",
                  active
                    ? "nb-shadow-sm bg-primary text-primary-foreground"
                    : "bg-card text-muted-foreground hover:bg-muted hover:text-card-foreground"
                )}
              >
                <Icon className="h-5 w-5" strokeWidth={2.2} />
              </button>
            )
          })}
        </div>
      </div>

      <div className="nb-border-sm flex items-center justify-between rounded-lg bg-card p-3">
        <span className="text-sm font-medium text-card-foreground">{t("popularToggle")}</span>
        <button
          type="button"
          role="switch"
          aria-checked={isPopular}
          onClick={() => setIsPopular((prev) => !prev)}
          className={cn(
            "relative h-6 w-11 rounded-full transition-colors",
            isPopular ? "bg-primary" : "bg-muted-foreground/30"
          )}
        >
          <span
            className={cn(
              "absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform",
              isPopular ? "translate-x-5" : "translate-x-0"
            )}
          />
        </button>
      </div>

      <div className="nb-border-sm flex items-center justify-between rounded-lg bg-card p-3">
        <span className="text-sm font-medium text-card-foreground">{t("hasSizeOptionsToggle")}</span>
        <button
          type="button"
          role="switch"
          aria-checked={hasSizeOptions}
          onClick={() => setHasSizeOptions((prev) => !prev)}
          className={cn(
            "relative h-6 w-11 rounded-full transition-colors",
            hasSizeOptions ? "bg-primary" : "bg-muted-foreground/30"
          )}
        >
          <span
            className={cn(
              "absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform",
              hasSizeOptions ? "translate-x-5" : "translate-x-0"
            )}
          />
        </button>
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-muted-foreground">{t("sizesLabel")}</label>
        {sizesError && (
          <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{sizesError}</p>
        )}
        <div className="nb-border-sm space-y-2 rounded-lg bg-card p-3">
          {sizes.length === 0 && <p className="text-sm text-muted-foreground">{t("noSizesYet")}</p>}
          {sizes.map((size, index) => (
            <div key={index} className="flex items-center gap-2">
              <Input
                value={size.name}
                onChange={(e) => updateSizeName(index, e.target.value)}
                placeholder={t("sizeNamePlaceholder")}
                className="h-9 flex-1"
              />
              <Input
                type="number"
                min={0}
                value={size.price}
                onChange={(e) => updateSizePrice(index, e.target.value)}
                className="h-9 w-28"
              />
              <button
                type="button"
                onClick={() => moveSize(index, -1)}
                disabled={index === 0}
                aria-label={t("moveSizeUp")}
                title={t("moveSizeUp")}
                className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-30"
              >
                <ChevronUp className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => moveSize(index, 1)}
                disabled={index === sizes.length - 1}
                aria-label={t("moveSizeDown")}
                title={t("moveSizeDown")}
                className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-30"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => removeSize(index)}
                aria-label={t("removeSize")}
                title={t("removeSize")}
                className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
        <Button type="button" variant="outline" size="sm" onClick={addSize}>
          <Plus className="h-4 w-4" />
          {t("addSize")}
        </Button>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <label className="text-xs font-medium text-muted-foreground">{t("optionGroupsLabel")}</label>
          <span className="text-[11px] font-medium text-muted-foreground">{t("optionGroupsHint")}</span>
        </div>
        {optionGroupError && (
          <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{optionGroupError}</p>
        )}
        <div className="nb-border-sm space-y-2.5 rounded-lg bg-card p-3">
          {optionGroups.length === 0 && !showAddOptionGroupForm && (
            <p className="text-sm text-muted-foreground">{t("noOptionGroupsYet")}</p>
          )}
          {optionGroups.map((group) => {
            const checked = selectedOptionGroupIds.includes(group.id)
            const isEditingThis = editingOptionGroupId === group.id
            return (
              <div key={group.id} className="space-y-2">
                <div className="flex items-start justify-between gap-3 text-sm">
                  <label className="flex min-w-0 flex-1 items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedOptionGroupIds((prev) =>
                          checked ? prev.filter((id) => id !== group.id) : [...prev, group.id]
                        )
                      }
                      className="mt-0.5 h-4 w-4 rounded border-input text-primary focus:ring-primary/40"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-card-foreground">
                        {group.nameVi} / {group.nameEn}
                      </span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        {group.options
                          .map((o) =>
                            o.priceDelta > 0 ? `${o.nameVi} (+${formatVND(o.priceDelta)})` : o.nameVi
                          )
                          .join(" · ")}
                      </span>
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => (isEditingThis ? setEditingOptionGroupId(null) : openOptionGroupEdit(group))}
                    aria-label={t("editOptionGroup")}
                    title={t("editOptionGroup")}
                    className="rounded-lg p-1.5 text-secondary transition-colors hover:bg-secondary/10"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                </div>

                {isEditingThis && (
                  <div className="nb-border-sm space-y-2.5 rounded-lg bg-chip p-3">
                    {editOptionGroupError && (
                      <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                        {editOptionGroupError}
                      </p>
                    )}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <Input
                        value={editGroupNameVi}
                        onChange={(e) => setEditGroupNameVi(e.target.value)}
                        placeholder={t("optionGroupNameViPlaceholder")}
                        className="h-9 bg-card"
                      />
                      <Input
                        value={editGroupNameEn}
                        onChange={(e) => setEditGroupNameEn(e.target.value)}
                        placeholder={t("optionGroupNameEnPlaceholder")}
                        className="h-9 bg-card"
                      />
                    </div>

                    <div className="space-y-1.5">
                      {editGroupOptions.map((opt, idx) => (
                        <div key={opt.id ?? `edit-opt-${idx}`} className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
                          <Input
                            value={opt.nameVi}
                            onChange={(e) =>
                              setEditGroupOptions((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, nameVi: e.target.value } : r))
                              )
                            }
                            placeholder={t("optionNameViPlaceholder")}
                            className="h-9 min-w-0 flex-1 bg-card"
                          />
                          <Input
                            value={opt.nameEn}
                            onChange={(e) =>
                              setEditGroupOptions((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, nameEn: e.target.value } : r))
                              )
                            }
                            placeholder={t("optionNameEnPlaceholder")}
                            className="h-9 min-w-0 flex-1 bg-card"
                          />
                          <Input
                            type="number"
                            min={0}
                            value={opt.price}
                            onChange={(e) =>
                              setEditGroupOptions((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, price: e.target.value } : r))
                              )
                            }
                            placeholder={t("extraPricePlaceholder")}
                            className="h-9 w-24 bg-card"
                          />
                          <button
                            type="button"
                            onClick={() => moveDraftRow(setEditGroupOptions, idx, -1)}
                            disabled={idx === 0}
                            aria-label={t("moveSizeUp")}
                            className="rounded-lg p-1 text-muted-foreground hover:bg-muted disabled:opacity-30"
                          >
                            <ChevronUp className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveDraftRow(setEditGroupOptions, idx, 1)}
                            disabled={idx === editGroupOptions.length - 1}
                            aria-label={t("moveSizeDown")}
                            className="rounded-lg p-1 text-muted-foreground hover:bg-muted disabled:opacity-30"
                          >
                            <ChevronDown className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setEditGroupOptions((prev) => prev.filter((_, i) => i !== idx))
                            }
                            disabled={editGroupOptions.length <= 2}
                            aria-label={t("removeOption")}
                            className="rounded-lg p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-30"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setEditGroupOptions((prev) => [...prev, { nameVi: "", nameEn: "", price: "0" }])
                        }
                      >
                        <Plus className="h-3.5 w-3.5" />
                        {t("addOptionRow")}
                      </Button>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setEditingOptionGroupId(null)}
                        >
                          {t("cancel")}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => handleSaveOptionGroupEdit(group)}
                          disabled={isSavingOptionGroup}
                        >
                          {t("saveExtra")}
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {showAddOptionGroupForm ? (
          <div className="nb-border-sm space-y-2.5 rounded-lg bg-chip p-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Input
                value={newGroupNameVi}
                onChange={(e) => setNewGroupNameVi(e.target.value)}
                placeholder={t("optionGroupNameViPlaceholder")}
                className="h-9 bg-card"
              />
              <Input
                value={newGroupNameEn}
                onChange={(e) => setNewGroupNameEn(e.target.value)}
                placeholder={t("optionGroupNameEnPlaceholder")}
                className="h-9 bg-card"
              />
            </div>

            <div className="space-y-1.5">
              {newGroupOptions.map((opt, idx) => (
                <div key={`new-opt-${idx}`} className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
                  <Input
                    value={opt.nameVi}
                    onChange={(e) =>
                      setNewGroupOptions((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, nameVi: e.target.value } : r))
                      )
                    }
                    placeholder={t("optionNameViPlaceholder")}
                    className="h-9 min-w-0 flex-1 bg-card"
                  />
                  <Input
                    value={opt.nameEn}
                    onChange={(e) =>
                      setNewGroupOptions((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, nameEn: e.target.value } : r))
                      )
                    }
                    placeholder={t("optionNameEnPlaceholder")}
                    className="h-9 min-w-0 flex-1 bg-card"
                  />
                  <Input
                    type="number"
                    min={0}
                    value={opt.price}
                    onChange={(e) =>
                      setNewGroupOptions((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, price: e.target.value } : r))
                      )
                    }
                    placeholder={t("extraPricePlaceholder")}
                    className="h-9 w-24 bg-card"
                  />
                  <button
                    type="button"
                    onClick={() => moveDraftRow(setNewGroupOptions, idx, -1)}
                    disabled={idx === 0}
                    aria-label={t("moveSizeUp")}
                    className="rounded-lg p-1 text-muted-foreground hover:bg-muted disabled:opacity-30"
                  >
                    <ChevronUp className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveDraftRow(setNewGroupOptions, idx, 1)}
                    disabled={idx === newGroupOptions.length - 1}
                    aria-label={t("moveSizeDown")}
                    className="rounded-lg p-1 text-muted-foreground hover:bg-muted disabled:opacity-30"
                  >
                    <ChevronDown className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewGroupOptions((prev) => prev.filter((_, i) => i !== idx))}
                    disabled={newGroupOptions.length <= 2}
                    aria-label={t("removeOption")}
                    className="rounded-lg p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-30"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setNewGroupOptions((prev) => [...prev, { nameVi: "", nameEn: "", price: "0" }])
                }
              >
                <Plus className="h-3.5 w-3.5" />
                {t("addOptionRow")}
              </Button>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setShowAddOptionGroupForm(false)
                    setOptionGroupError(null)
                  }}
                >
                  {t("cancel")}
                </Button>
                <Button type="button" size="sm" onClick={handleAddOptionGroup} disabled={isSavingOptionGroup}>
                  {t("confirmAddExtra")}
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setShowAddOptionGroupForm(true)
              setOptionGroupError(null)
            }}
          >
            <Plus className="h-4 w-4" />
            {t("addNewOptionGroup")}
          </Button>
        )}
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-muted-foreground">{t("extrasLabel")}</label>
        {extrasError && (
          <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{extrasError}</p>
        )}
        <div className="nb-border-sm space-y-2 rounded-lg bg-card p-3">
          {extraGroups.length === 0 && !showAddExtraForm && (
            <p className="text-sm text-muted-foreground">{t("noExtrasYet")}</p>
          )}
          {extraGroups.map((group) => {
            const checked = selectedExtraIds.includes(group.id)
            const option = group.options[0]
            const isEditingThis = editingExtraId === group.id
            return (
              <div key={group.id} className="space-y-2">
                <div className="flex items-center justify-between gap-3 text-sm">
                  <label className="flex flex-1 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedExtraIds((prev) =>
                          checked ? prev.filter((id) => id !== group.id) : [...prev, group.id]
                        )
                      }
                      className="h-4 w-4 rounded border-input text-primary focus:ring-primary/40"
                    />
                    <span className="text-card-foreground">
                      {group.nameVi} / {group.nameEn}
                    </span>
                  </label>
                  <span className="font-medium text-primary">+{formatVND(option.priceDelta)}</span>
                  <button
                    type="button"
                    onClick={() => (isEditingThis ? setEditingExtraId(null) : openExtraEdit(group))}
                    aria-label={t("editExtra")}
                    title={t("editExtra")}
                    className="rounded-lg p-1.5 text-secondary transition-colors hover:bg-secondary/10"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                </div>

                {isEditingThis && (
                  <div className="nb-border-sm space-y-2 rounded-lg bg-chip p-3">
                    {editExtraError && (
                      <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                        {editExtraError}
                      </p>
                    )}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <Input
                        value={editExtraNameVi}
                        onChange={(e) => setEditExtraNameVi(e.target.value)}
                        className="h-9"
                      />
                      <Input
                        value={editExtraNameEn}
                        onChange={(e) => setEditExtraNameEn(e.target.value)}
                        className="h-9"
                      />
                      <Input
                        type="number"
                        min={0}
                        value={editExtraPrice}
                        onChange={(e) => setEditExtraPrice(e.target.value)}
                        className="h-9"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={() => setEditingExtraId(null)}>
                        {t("cancel")}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => handleSaveExtraEdit(group)}
                        disabled={isSavingExtra}
                      >
                        {t("saveExtra")}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {showAddExtraForm ? (
          <div className="nb-border-sm space-y-2 rounded-lg bg-chip p-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Input
                value={newExtraNameVi}
                onChange={(e) => setNewExtraNameVi(e.target.value)}
                placeholder={t("extraNameViPlaceholder")}
                className="h-9"
              />
              <Input
                value={newExtraNameEn}
                onChange={(e) => setNewExtraNameEn(e.target.value)}
                placeholder={t("extraNameEnPlaceholder")}
                className="h-9"
              />
              <Input
                type="number"
                min={0}
                value={newExtraPrice}
                onChange={(e) => setNewExtraPrice(e.target.value)}
                placeholder={t("extraPricePlaceholder")}
                className="h-9"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setShowAddExtraForm(false)}>
                {t("cancel")}
              </Button>
              <Button type="button" size="sm" onClick={handleAddExtra}>
                {t("confirmAddExtra")}
              </Button>
            </div>
          </div>
        ) : (
          <Button type="button" variant="outline" size="sm" onClick={() => setShowAddExtraForm(true)}>
            <Plus className="h-4 w-4" />
            {t("addNewExtra")}
          </Button>
        )}
      </div>

    </FormDialog>
  )
}
