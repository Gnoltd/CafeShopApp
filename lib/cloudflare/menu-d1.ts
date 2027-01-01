import { resolvePhadinCatalog } from "@/lib/phadin-menu-catalog"
import {
  MENU_ITEM_IMAGE_MAX_BYTES,
  type CategoryInput,
  type CategoryUpdateInput,
  type MenuCategory,
  type MenuIcon,
  type MenuItem,
  type MenuItemInput,
  type MenuItemSize,
  type MenuItemSizeInput,
  type MenuModifierGroup,
  type ModifierGroupInput,
} from "@/lib/supabase/menu-data"
import type { ShopSettings, ShopSettingsInput } from "@/lib/supabase/settings-data"
import { D1DomainError } from "./d1-error"

type D1CategoryRow = {
  id: string
  name_vi: string
  name_en: string
  sort_order: number
}

type D1MenuItemRow = {
  id: string
  name_vi: string
  name_en: string
  description_vi: string
  description_en: string
  base_price: number
  icon: MenuIcon
  is_available: number
  is_popular: number
  image_url: string | null
  has_size_options: number
}

type D1ItemCategoryRow = { menu_item_id: string; category_id: string }

type D1SizeRow = {
  id: string
  menu_item_id: string
  name: string
  price_delta: number
  sort_order: number
}

type D1ModifierGroupRow = {
  id: string
  name_vi: string
  name_en: string
  is_required: number
  max_selections: number
}

type D1ModifierRow = {
  id: string
  modifier_group_id: string
  name_vi: string
  name_en: string
  price_delta: number
}

type D1ItemModifierGroupRow = { menu_item_id: string; modifier_group_id: string }

type D1ShopSettingsRow = {
  shop_name: string
  address: string | null
  phone: string | null
  opening_hours: string | null
}

const VALID_ICONS: ReadonlySet<string> = new Set(["coffee", "cup-soda", "cookie", "milk"])

export class D1MenuError extends D1DomainError {
  constructor(code: string, message: string, status: number) {
    super(code, message, status)
    this.name = "D1MenuError"
  }
}

function mapCategory(row: D1CategoryRow): MenuCategory {
  return {
    id: row.id,
    nameVi: row.name_vi,
    nameEn: row.name_en,
    sortOrder: row.sort_order,
  }
}

export async function getD1Categories(db: D1Database): Promise<MenuCategory[]> {
  const { results } = await db
    .prepare("SELECT id, name_vi, name_en, sort_order FROM categories ORDER BY sort_order ASC")
    .all<D1CategoryRow>()
  return (results ?? []).map(mapCategory)
}

export async function getD1ModifierGroups(db: D1Database): Promise<MenuModifierGroup[]> {
  const [groupsRes, modifiersRes] = await Promise.all([
    db
      .prepare("SELECT id, name_vi, name_en, is_required, max_selections FROM modifier_groups ORDER BY name_en ASC")
      .all<D1ModifierGroupRow>(),
    db
      .prepare(
        "SELECT id, modifier_group_id, name_vi, name_en, price_delta FROM modifiers ORDER BY sort_order ASC, name_en ASC"
      )
      .all<D1ModifierRow>(),
  ])

  const optionsByGroup = new Map<string, MenuModifierGroup["options"]>()
  for (const m of modifiersRes.results ?? []) {
    const list = optionsByGroup.get(m.modifier_group_id) ?? []
    list.push({
      id: m.id,
      nameVi: m.name_vi,
      nameEn: m.name_en,
      priceDelta: m.price_delta,
    })
    optionsByGroup.set(m.modifier_group_id, list)
  }

  return (groupsRes.results ?? []).map((g) => ({
    id: g.id,
    nameVi: g.name_vi,
    nameEn: g.name_en,
    required: g.is_required === 1,
    options: optionsByGroup.get(g.id) ?? [],
  }))
}

async function hydrateMenuItems(db: D1Database, itemRows: D1MenuItemRow[]): Promise<MenuItem[]> {
  if (itemRows.length === 0) return []

  const [itemCatsRes, sizesRes, itemModGroupsRes, modifierGroups] = await Promise.all([
    db.prepare("SELECT menu_item_id, category_id FROM menu_item_categories").all<D1ItemCategoryRow>(),
    db
      .prepare("SELECT id, menu_item_id, name, price_delta, sort_order FROM menu_item_sizes ORDER BY sort_order ASC")
      .all<D1SizeRow>(),
    db
      .prepare("SELECT menu_item_id, modifier_group_id FROM menu_item_modifier_groups")
      .all<D1ItemModifierGroupRow>(),
    getD1ModifierGroups(db),
  ])

  const categoriesByItem = new Map<string, string[]>()
  for (const row of itemCatsRes.results ?? []) {
    const list = categoriesByItem.get(row.menu_item_id) ?? []
    list.push(row.category_id)
    categoriesByItem.set(row.menu_item_id, list)
  }

  const sizesByItem = new Map<string, MenuItemSize[]>()
  for (const row of sizesRes.results ?? []) {
    const list = sizesByItem.get(row.menu_item_id) ?? []
    list.push({
      id: row.id,
      name: row.name,
      priceDelta: row.price_delta,
      sortOrder: row.sort_order,
    })
    sizesByItem.set(row.menu_item_id, list)
  }

  const modGroupById = new Map(modifierGroups.map((g) => [g.id, g]))
  const modGroupsByItem = new Map<string, MenuModifierGroup[]>()
  for (const link of itemModGroupsRes.results ?? []) {
    const group = modGroupById.get(link.modifier_group_id)
    if (!group) continue
    const list = modGroupsByItem.get(link.menu_item_id) ?? []
    list.push(group)
    modGroupsByItem.set(link.menu_item_id, list)
  }

  return itemRows.map((row) => ({
    id: row.id,
    categoryIds: categoriesByItem.get(row.id) ?? [],
    nameVi: row.name_vi,
    nameEn: row.name_en,
    descriptionVi: row.description_vi,
    descriptionEn: row.description_en,
    basePrice: row.base_price,
    icon: row.icon,
    isAvailable: row.is_available === 1,
    isPopular: row.is_popular === 1,
    imageUrl: row.image_url,
    hasSizeOptions: row.has_size_options === 1,
    sizes: sizesByItem.get(row.id) ?? [],
    modifierGroups: modGroupsByItem.get(row.id) ?? [],
  }))
}

export async function getD1MenuItems(db: D1Database): Promise<MenuItem[]> {
  const { results } = await db
    .prepare(
      `SELECT id, name_vi, name_en, description_vi, description_en,
              base_price, icon, is_available, is_popular, image_url, has_size_options
       FROM menu_items
       ORDER BY name_en ASC`
    )
    .all<D1MenuItemRow>()
  return hydrateMenuItems(db, results ?? [])
}

export async function getD1MenuItemById(db: D1Database, id: string): Promise<MenuItem | null> {
  const row = await db
    .prepare(
      `SELECT id, name_vi, name_en, description_vi, description_en,
              base_price, icon, is_available, is_popular, image_url, has_size_options
       FROM menu_items
       WHERE id = ?`
    )
    .bind(id)
    .first<D1MenuItemRow>()
  if (!row) return null
  const hydrated = await hydrateMenuItems(db, [row])
  return hydrated[0] ?? null
}

export async function getD1PublicMenuData(
  db: D1Database
): Promise<{ categories: MenuCategory[]; items: MenuItem[] }> {
  const [categories, items] = await Promise.all([getD1Categories(db), getD1MenuItems(db)])
  return resolvePhadinCatalog(categories, items)
}

export async function createD1Category(db: D1Database, input: CategoryInput): Promise<MenuCategory> {
  const nameVi = input.nameVi.trim()
  const nameEn = input.nameEn.trim()
  if (!nameVi || !nameEn) {
    throw new D1MenuError("invalid_input", "Category names are required.", 400)
  }
  const id = crypto.randomUUID()
  const sortOrder = Number.isFinite(input.sortOrder) ? Math.trunc(input.sortOrder) : 0
  await db
    .prepare("INSERT INTO categories (id, name_vi, name_en, sort_order) VALUES (?, ?, ?, ?)")
    .bind(id, nameVi, nameEn, sortOrder)
    .run()
  return { id, nameVi, nameEn, sortOrder }
}

export async function updateD1Category(
  db: D1Database,
  id: string,
  input: CategoryUpdateInput
): Promise<void> {
  const nameVi = input.nameVi.trim()
  const nameEn = input.nameEn.trim()
  if (!nameVi || !nameEn) {
    throw new D1MenuError("invalid_input", "Category names are required.", 400)
  }
  await db
    .prepare("UPDATE categories SET name_vi = ?, name_en = ? WHERE id = ?")
    .bind(nameVi, nameEn, id)
    .run()
}

export async function deleteD1Category(db: D1Database, id: string): Promise<void> {
  const linked = await db
    .prepare("SELECT menu_item_id FROM menu_item_categories WHERE category_id = ? LIMIT 1")
    .bind(id)
    .first<{ menu_item_id: string }>()
  if (linked) {
    throw new D1MenuError("category_in_use", "Category is still assigned to one or more menu items.", 409)
  }
  await db.prepare("DELETE FROM categories WHERE id = ?").bind(id).run()
}

function normalizeSafeImageUrl(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.startsWith("/images/") || trimmed.startsWith("/api/media/")) {
    if (trimmed.includes("..")) {
      throw new D1MenuError("invalid_image_url", "Invalid menu image URL.", 400)
    }
    return trimmed
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === "https:") {
      return trimmed
    }
  } catch {
    // Reject malformed URLs below.
  }
  throw new D1MenuError("invalid_image_url", "Menu image URL must be a relative media path or HTTPS URL.", 400)
}

function validateMenuItemInput(input: MenuItemInput) {
  const nameVi = input.nameVi.trim()
  const nameEn = input.nameEn.trim()
  if (!nameVi || !nameEn || !VALID_ICONS.has(input.icon) || !Number.isFinite(input.basePrice) || input.basePrice < 0) {
    throw new D1MenuError("invalid_input", "Valid menu item fields are required.", 400)
  }
  return {
    nameVi,
    nameEn,
    descriptionVi: input.descriptionVi ?? "",
    descriptionEn: input.descriptionEn ?? "",
    basePrice: Math.round(input.basePrice),
    icon: input.icon,
    isAvailable: input.isAvailable ? 1 : 0,
    isPopular: input.isPopular ? 1 : 0,
    imageUrl: normalizeSafeImageUrl(input.imageUrl),
    hasSizeOptions: input.hasSizeOptions ? 1 : 0,
  }
}

export type MenuItemLinksInput = { modifierGroupIds?: string[]; sizes?: MenuItemSizeInput[] }

/**
 * Creates (id = null) or updates a Menu Item together with its categories and, when given,
 * its modifier groups and sizes, in one batch: it is saved whole or not at all.
 */
export async function saveD1MenuItem(
  db: D1Database,
  id: string | null,
  input: MenuItemInput & MenuItemLinksInput
): Promise<MenuItem> {
  const v = validateMenuItemInput(input)
  const itemId = id ?? crypto.randomUUID()
  if (id && !(await db.prepare("SELECT 1 AS found FROM menu_items WHERE id = ?").bind(id).first())) {
    throw new D1MenuError("not_found", "Menu item not found.", 404)
  }
  const fields = [v.nameVi, v.nameEn, v.descriptionVi, v.descriptionEn, v.basePrice, v.icon, v.isAvailable, v.isPopular, v.imageUrl, v.hasSizeOptions]
  const statements: D1PreparedStatement[] = [
    id
      ? db
          .prepare(
            `UPDATE menu_items
             SET name_vi = ?, name_en = ?, description_vi = ?, description_en = ?,
                 base_price = ?, icon = ?, is_available = ?, is_popular = ?,
                 image_url = ?, has_size_options = ?
             WHERE id = ?`
          )
          .bind(...fields, itemId)
      : db
          .prepare(
            `INSERT INTO menu_items
              (name_vi, name_en, description_vi, description_en, base_price, icon, is_available, is_popular, image_url, has_size_options, id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(...fields, itemId),
    ...itemLinkStatements(db, "menu_item_categories", "category_id", itemId, input.categoryIds),
  ]
  if (input.modifierGroupIds) {
    statements.push(...itemLinkStatements(db, "menu_item_modifier_groups", "modifier_group_id", itemId, input.modifierGroupIds))
  }
  if (input.sizes) statements.push(...(await itemSizeStatements(db, itemId, input.sizes)))
  await db.batch(statements)

  const saved = await getD1MenuItemById(db, itemId)
  if (!saved) throw new D1MenuError("not_found", "Saved menu item not found.", 500)
  return saved
}

export const createD1MenuItem = (db: D1Database, input: MenuItemInput) => saveD1MenuItem(db, null, input)
export const updateD1MenuItem = (db: D1Database, id: string, input: MenuItemInput) => saveD1MenuItem(db, id, input)

export async function deleteD1MenuItem(db: D1Database, id: string): Promise<void> {
  // order_items / table_cart_items reference menu_items without ON DELETE: refuse with a clear 409.
  const inUse = await db
    .prepare(
      `SELECT 1 AS used FROM order_items WHERE menu_item_id = ?
       UNION ALL SELECT 1 FROM table_cart_items WHERE menu_item_id = ?
       LIMIT 1`
    )
    .bind(id, id)
    .first<{ used: number }>()
  if (inUse) {
    throw new D1MenuError(
      "menu_item_in_use",
      "This item has been ordered or is in a guest cart. Mark it unavailable instead of deleting it.",
      409
    )
  }
  await db.prepare("DELETE FROM menu_items WHERE id = ?").bind(id).run()
}

function normalizeModifierOptions(
  input: ModifierGroupInput
): { id?: string; nameVi: string; nameEn: string; priceDelta: number }[] {
  if (input.options && input.options.length > 0) {
    const cleaned = input.options.map((opt) => ({
      id: opt.id?.trim() || undefined,
      nameVi: opt.nameVi.trim(),
      nameEn: opt.nameEn.trim(),
      priceDelta: Math.round(opt.priceDelta),
    }))
    if (
      cleaned.some(
        (opt) => !opt.nameVi || !opt.nameEn || !Number.isFinite(opt.priceDelta) || opt.priceDelta < 0
      )
    ) {
      throw new D1MenuError("invalid_input", "Each modifier option needs valid names and price.", 400)
    }
    return cleaned
  }

  const nameVi = input.nameVi.trim()
  const nameEn = input.nameEn.trim()
  const priceDelta = Math.round(input.priceDelta ?? 0)
  if (!Number.isFinite(priceDelta) || priceDelta < 0) {
    throw new D1MenuError("invalid_input", "Valid modifier price is required.", 400)
  }
  return [{ nameVi, nameEn, priceDelta }]
}

export async function createD1ModifierGroup(
  db: D1Database,
  input: ModifierGroupInput
): Promise<MenuModifierGroup> {
  const nameVi = input.nameVi.trim()
  const nameEn = input.nameEn.trim()
  if (!nameVi || !nameEn) {
    throw new D1MenuError("invalid_input", "Valid modifier group fields are required.", 400)
  }
  const normalizedOptions = normalizeModifierOptions(input)
  const groupId = crypto.randomUUID()
  const isRequired = input.required ? 1 : 0

  const createdOptions = normalizedOptions.map((opt) => ({
    id: crypto.randomUUID(),
    nameVi: opt.nameVi,
    nameEn: opt.nameEn,
    priceDelta: opt.priceDelta,
  }))

  await db.batch([
    db
      .prepare(
        "INSERT INTO modifier_groups (id, name_vi, name_en, is_required, max_selections) VALUES (?, ?, ?, ?, 1)"
      )
      .bind(groupId, nameVi, nameEn, isRequired),
    ...createdOptions.map((opt, index) =>
      db
        .prepare(
          "INSERT INTO modifiers (id, modifier_group_id, name_vi, name_en, price_delta, sort_order) VALUES (?, ?, ?, ?, ?, ?)"
        )
        .bind(opt.id, groupId, opt.nameVi, opt.nameEn, opt.priceDelta, index)
    ),
  ])

  return {
    id: groupId,
    nameVi,
    nameEn,
    required: isRequired === 1,
    options: createdOptions,
  }
}

export async function updateD1ModifierGroup(
  db: D1Database,
  groupId: string,
  input: ModifierGroupInput
): Promise<MenuModifierGroup> {
  const nameVi = input.nameVi.trim()
  const nameEn = input.nameEn.trim()
  if (!nameVi || !nameEn) {
    throw new D1MenuError("invalid_input", "Valid modifier group fields are required.", 400)
  }

  const existingGroup = await db
    .prepare("SELECT id, is_required FROM modifier_groups WHERE id = ?")
    .bind(groupId)
    .first<{ id: string; is_required: number }>()
  if (!existingGroup) {
    throw new D1MenuError("not_found", "Modifier group not found.", 404)
  }

  const isRequired = input.required !== undefined ? (input.required ? 1 : 0) : existingGroup.is_required

  if (input.options && input.options.length > 0) {
    const normalizedOptions = normalizeModifierOptions(input)
    const existingModsRes = await db
      .prepare("SELECT id FROM modifiers WHERE modifier_group_id = ?")
      .bind(groupId)
      .all<{ id: string }>()
    const existingIds = new Set((existingModsRes.results ?? []).map((r) => r.id))
    const keptIds = new Set<string>()

    const statements: D1PreparedStatement[] = [
      db
        .prepare("UPDATE modifier_groups SET name_vi = ?, name_en = ?, is_required = ? WHERE id = ?")
        .bind(nameVi, nameEn, isRequired, groupId),
    ]

    for (let index = 0; index < normalizedOptions.length; index++) {
      const opt = normalizedOptions[index]!
      if (opt.id && existingIds.has(opt.id)) {
        keptIds.add(opt.id)
        statements.push(
          db
            .prepare(
              "UPDATE modifiers SET name_vi = ?, name_en = ?, price_delta = ?, sort_order = ? WHERE id = ? AND modifier_group_id = ?"
            )
            .bind(opt.nameVi, opt.nameEn, opt.priceDelta, index, opt.id, groupId)
        )
      } else {
        statements.push(
          db
            .prepare(
              "INSERT INTO modifiers (id, modifier_group_id, name_vi, name_en, price_delta, sort_order) VALUES (?, ?, ?, ?, ?, ?)"
            )
            .bind(crypto.randomUUID(), groupId, opt.nameVi, opt.nameEn, opt.priceDelta, index)
        )
      }
    }

    const removedIds = Array.from(existingIds).filter((id) => !keptIds.has(id))
    if (removedIds.length > 0) {
      const placeholders = removedIds.map(() => "?").join(", ")
      const inUse = await db
        .prepare(`SELECT modifier_id FROM order_item_modifiers WHERE modifier_id IN (${placeholders}) LIMIT 1`)
        .bind(...removedIds)
        .first<{ modifier_id: string }>()
      // Draft Cart lines keep modifier ids as JSON (no FK): removing one would make that Table's next Round fail.
      const inDraftCart = await db
        .prepare(
          `SELECT ci.id FROM table_cart_items ci, json_each(ci.modifier_ids_json) j
           WHERE j.value IN (${placeholders}) LIMIT 1`
        )
        .bind(...removedIds)
        .first<{ id: string }>()
      if (inUse || inDraftCart) {
        throw new D1MenuError(
          "modifier_in_use",
          "Cannot remove an option that is already referenced by existing orders.",
          409
        )
      }
      statements.push(
        db
          .prepare(`DELETE FROM modifiers WHERE modifier_group_id = ? AND id IN (${placeholders})`)
          .bind(groupId, ...removedIds)
      )
    }

    await db.batch(statements)

    const updatedModsRes = await db
      .prepare(
        "SELECT id, name_vi, name_en, price_delta FROM modifiers WHERE modifier_group_id = ? ORDER BY sort_order ASC, name_en ASC"
      )
      .bind(groupId)
      .all<Omit<D1ModifierRow, "modifier_group_id">>()

    return {
      id: groupId,
      nameVi,
      nameEn,
      required: isRequired === 1,
      options: (updatedModsRes.results ?? []).map((m) => ({
        id: m.id,
        nameVi: m.name_vi,
        nameEn: m.name_en,
        priceDelta: m.price_delta,
      })),
    }
  }

  const priceDelta = Math.round(input.priceDelta ?? 0)
  if (!Number.isFinite(priceDelta) || priceDelta < 0) {
    throw new D1MenuError("invalid_input", "Valid modifier group fields are required.", 400)
  }

  await db.batch([
    db
      .prepare("UPDATE modifier_groups SET name_vi = ?, name_en = ?, is_required = ? WHERE id = ?")
      .bind(nameVi, nameEn, isRequired, groupId),
    db
      .prepare("UPDATE modifiers SET name_vi = ?, name_en = ?, price_delta = ? WHERE modifier_group_id = ?")
      .bind(nameVi, nameEn, priceDelta, groupId),
  ])

  const modifier = await db
    .prepare("SELECT id, name_vi, name_en, price_delta FROM modifiers WHERE modifier_group_id = ? LIMIT 1")
    .bind(groupId)
    .first<Omit<D1ModifierRow, "modifier_group_id">>()

  return {
    id: groupId,
    nameVi,
    nameEn,
    required: isRequired === 1,
    options: modifier
      ? [{ id: modifier.id, nameVi: modifier.name_vi, nameEn: modifier.name_en, priceDelta: modifier.price_delta }]
      : [],
  }
}

function itemLinkStatements(
  db: D1Database,
  table: "menu_item_categories" | "menu_item_modifier_groups",
  column: "category_id" | "modifier_group_id",
  itemId: string,
  ids: string[]
): D1PreparedStatement[] {
  return [
    db.prepare(`DELETE FROM ${table} WHERE menu_item_id = ?`).bind(itemId),
    ...Array.from(new Set(ids)).map((linkId) =>
      db.prepare(`INSERT INTO ${table} (menu_item_id, ${column}) VALUES (?, ?)`).bind(itemId, linkId)
    ),
  ]
}

async function itemSizeStatements(
  db: D1Database,
  itemId: string,
  sizes: MenuItemSizeInput[]
): Promise<D1PreparedStatement[]> {
  // Sizes are matched by name (UNIQUE per item) and updated in place: ordered / in-cart lines
  // reference size ids, so delete-and-recreate would break on every re-save.
  const existingRes = await db
    .prepare("SELECT id, name FROM menu_item_sizes WHERE menu_item_id = ?")
    .bind(itemId)
    .all<{ id: string; name: string }>()
  const existingByName = new Map((existingRes.results ?? []).map((row) => [row.name, row.id]))
  const keptNames = new Set(sizes.map((size) => size.name.trim()))
  const removedIds = [...existingByName].filter(([name]) => !keptNames.has(name)).map(([, id]) => id)

  const statements: D1PreparedStatement[] = []
  if (removedIds.length > 0) {
    const placeholders = removedIds.map(() => "?").join(", ")
    const inUse = await db
      .prepare(
        `SELECT 1 AS used FROM order_items WHERE size_id IN (${placeholders})
         UNION ALL SELECT 1 FROM table_cart_items WHERE size_id IN (${placeholders})
         LIMIT 1`
      )
      .bind(...removedIds, ...removedIds)
      .first<{ used: number }>()
    if (inUse) {
      throw new D1MenuError(
        "size_in_use",
        "Cannot remove a size that has been ordered or is in a guest cart.",
        409
      )
    }
    statements.push(
      db.prepare(`DELETE FROM menu_item_sizes WHERE id IN (${placeholders})`).bind(...removedIds)
    )
  }

  sizes.forEach((size, index) => {
    const name = size.name.trim()
    const priceDelta = Math.round(size.priceDelta)
    const existingId = existingByName.get(name)
    statements.push(
      existingId
        ? db
            .prepare("UPDATE menu_item_sizes SET price_delta = ?, sort_order = ? WHERE id = ?")
            .bind(priceDelta, index, existingId)
        : db
            .prepare(
              "INSERT INTO menu_item_sizes (id, menu_item_id, name, price_delta, sort_order) VALUES (?, ?, ?, ?, ?)"
            )
            .bind(crypto.randomUUID(), itemId, name, priceDelta, index)
    )
  })
  return statements
}

export async function setD1ItemModifierGroups(db: D1Database, itemId: string, groupIds: string[]): Promise<void> {
  await db.batch(itemLinkStatements(db, "menu_item_modifier_groups", "modifier_group_id", itemId, groupIds))
}

export async function setD1ItemCategories(db: D1Database, itemId: string, categoryIds: string[]): Promise<void> {
  await db.batch(itemLinkStatements(db, "menu_item_categories", "category_id", itemId, categoryIds))
}

export async function setD1ItemSizes(db: D1Database, itemId: string, sizes: MenuItemSizeInput[]): Promise<void> {
  const statements = await itemSizeStatements(db, itemId, sizes)
  if (statements.length > 0) await db.batch(statements)
}

export async function getD1ShopSettings(db: D1Database): Promise<ShopSettings> {
  const row = await db
    .prepare("SELECT shop_name, address, phone, opening_hours FROM shop_settings WHERE id = 1")
    .first<D1ShopSettingsRow>()
  if (!row) {
    return { shopName: "PhaDinCafe", address: "", phone: "", openingHours: "" }
  }
  return {
    shopName: row.shop_name,
    address: row.address ?? "",
    phone: row.phone ?? "",
    openingHours: row.opening_hours ?? "",
  }
}

export async function updateD1ShopSettings(db: D1Database, input: ShopSettingsInput): Promise<void> {
  const shopName = input.shopName.trim()
  if (!shopName) {
    throw new D1MenuError("invalid_input", "Shop name is required.", 400)
  }
  await db
    .prepare(
      `INSERT INTO shop_settings (id, shop_name, address, phone, opening_hours, tax_rate)
       VALUES (1, ?, ?, ?, ?, 0)
       ON CONFLICT (id) DO UPDATE SET
         shop_name = excluded.shop_name,
         address = excluded.address,
         phone = excluded.phone,
         opening_hours = excluded.opening_hours`
    )
    .bind(shopName, input.address ?? "", input.phone ?? "", input.openingHours ?? "")
    .run()
}

export type VerifiedImageType = {
  mimeType: "image/jpeg" | "image/png" | "image/webp" | "image/gif"
  extension: "jpg" | "png" | "webp" | "gif"
}

/**
 * Verifies real image magic bytes server-side (preventing disguised HTML/SVG uploads)
 * and enforces the 5 MB file size limit.
 */
export function detectVerifiedImageType(bytes: Uint8Array): VerifiedImageType | null {
  if (bytes.byteLength === 0 || bytes.byteLength > MENU_ITEM_IMAGE_MAX_BYTES) return null

  // JPEG: FF D8 FF
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: "image/jpeg", extension: "jpg" }
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mimeType: "image/png", extension: "png" }
  }
  // WebP: "RIFF" .... "WEBP"
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mimeType: "image/webp", extension: "webp" }
  }
  // GIF: "GIF87a" or "GIF89a"
  if (
    bytes.byteLength >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return { mimeType: "image/gif", extension: "gif" }
  }

  return null
}
