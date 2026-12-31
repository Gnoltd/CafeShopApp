import type {
  MenuIcon,
  MenuItemInput,
  MenuItemSizeInput,
  ModifierGroupInput,
  ModifierOptionInput,
} from "@/lib/supabase/menu-data"

export function parseMenuItemInput(body: Record<string, unknown> | null): MenuItemInput {
  return {
    categoryIds: Array.isArray(body?.categoryIds)
      ? body.categoryIds.filter((c): c is string => typeof c === "string")
      : [],
    nameVi: typeof body?.nameVi === "string" ? body.nameVi : "",
    nameEn: typeof body?.nameEn === "string" ? body.nameEn : "",
    descriptionVi: typeof body?.descriptionVi === "string" ? body.descriptionVi : "",
    descriptionEn: typeof body?.descriptionEn === "string" ? body.descriptionEn : "",
    basePrice:
      typeof body?.basePrice === "number" ? body.basePrice : Number(body?.basePrice ?? -1),
    icon: (typeof body?.icon === "string" ? body.icon : "coffee") as MenuIcon,
    isAvailable: Boolean(body?.isAvailable),
    isPopular: Boolean(body?.isPopular),
    imageUrl: typeof body?.imageUrl === "string" ? body.imageUrl : null,
    hasSizeOptions: Boolean(body?.hasSizeOptions),
  }
}

export function parseModifierOptionsInput(raw: unknown): ModifierOptionInput[] | undefined {
  if (!Array.isArray(raw)) return undefined
  return raw.map((item) => {
    const obj = (item && typeof item === "object" ? item : {}) as Record<string, unknown>
    return {
      id: typeof obj.id === "string" ? obj.id : undefined,
      nameVi: typeof obj.nameVi === "string" ? obj.nameVi : "",
      nameEn: typeof obj.nameEn === "string" ? obj.nameEn : "",
      priceDelta:
        typeof obj.priceDelta === "number" ? obj.priceDelta : Number(obj.priceDelta ?? 0),
    }
  })
}

export function parseModifierGroupInput(body: Record<string, unknown> | null): ModifierGroupInput {
  return {
    nameVi: typeof body?.nameVi === "string" ? body.nameVi : "",
    nameEn: typeof body?.nameEn === "string" ? body.nameEn : "",
    priceDelta:
      typeof body?.priceDelta === "number" ? body.priceDelta : Number(body?.priceDelta ?? 0),
    required: typeof body?.required === "boolean" ? body.required : undefined,
    options: parseModifierOptionsInput(body?.options),
  }
}

export type ParsedMenuItemLinks = {
  categoryIds?: string[]
  modifierGroupIds?: string[]
  sizes?: MenuItemSizeInput[]
}

export function parseMenuItemLinksInput(
  body: Record<string, unknown> | null
): ParsedMenuItemLinks {
  const result: ParsedMenuItemLinks = {}

  if (Array.isArray(body?.categoryIds)) {
    result.categoryIds = body.categoryIds.filter((c): c is string => typeof c === "string")
  }
  if (Array.isArray(body?.modifierGroupIds)) {
    result.modifierGroupIds = body.modifierGroupIds.filter(
      (g): g is string => typeof g === "string"
    )
  }
  if (Array.isArray(body?.sizes)) {
    result.sizes = body.sizes
      .filter((s): s is Record<string, unknown> => typeof s === "object" && s !== null)
      .map((s) => ({
        name: typeof s.name === "string" ? s.name.trim() : "",
        priceDelta:
          typeof s.priceDelta === "number" ? s.priceDelta : Number(s.priceDelta ?? 0),
      }))
      .filter((s) => s.name.length > 0 && Number.isFinite(s.priceDelta))
  }

  return result
}
