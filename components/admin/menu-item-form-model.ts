import type { MenuModifierGroup, ModifierOptionInput } from "@/lib/supabase/menu-data"

export type DraftOptionRow = {
  id?: string
  nameVi: string
  nameEn: string
  price: string
}

/**
 * Splits Modifier Groups into multi-option groups (e.g., Sweetness levels)
 * vs single-option add-on extras (e.g., Extra Shot).
 */
export function partitionModifierGroups(groups: readonly MenuModifierGroup[]): {
  optionGroups: MenuModifierGroup[]
  extraGroups: MenuModifierGroup[]
} {
  return {
    optionGroups: groups.filter((g) => g.options.length > 1),
    extraGroups: groups.filter((g) => g.options.length === 1),
  }
}

export function parseDraftOptionRows(rows: readonly DraftOptionRow[]): ModifierOptionInput[] | null {
  if (rows.length < 2) return null
  const parsed: ModifierOptionInput[] = rows.map((row) => ({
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

export function reorderDraftItems<T>(
  items: readonly T[],
  index: number,
  direction: -1 | 1
): T[] {
  const target = index + direction
  if (target < 0 || target >= items.length) return items as T[]
  const next = [...items]
  ;[next[index], next[target]] = [next[target]!, next[index]!]
  return next
}

export function isOptionInUseError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /modifier_in_use|referenced|foreign key/i.test(msg)
}
