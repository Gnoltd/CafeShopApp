import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { MENU_ITEM_IMAGE_MAX_BYTES, type MenuItemInput } from "@/lib/supabase/menu-data"
import { D1DomainError } from "./d1-error"
import { createRealSqliteD1 } from "./d1-test-harness"
import { createD1Table } from "./kds-tables-d1"
import {
  createD1Category,
  createD1MenuItem,
  createD1ModifierGroup,
  deleteD1Category,
  deleteD1MenuItem,
  detectVerifiedImageType,
  getD1Categories,
  getD1MenuItemById,
  getD1MenuItems,
  getD1ModifierGroups,
  getD1ShopSettings,
  saveD1MenuItem,
  setD1ItemCategories,
  setD1ItemModifierGroups,
  setD1ItemSizes,
  updateD1Category,
  updateD1MenuItem,
  updateD1ModifierGroup,
  updateD1ShopSettings,
} from "./menu-d1"
import { addD1CartItem, placeD1TableRound } from "./table-session-d1"

// Seam: exported Menu / Settings domain functions against real SQLite + D1 migrations.

let db: D1Database
let close: () => void

beforeEach(() => {
  const h = createRealSqliteD1()
  db = h.db
  close = h.close
})
afterEach(() => close())

const input = (over: Partial<MenuItemInput> = {}): MenuItemInput => ({
  categoryIds: [],
  nameVi: "Trà thử",
  nameEn: "Test Tea",
  descriptionVi: "",
  descriptionEn: "",
  basePrice: 25000,
  icon: "cup-soda",
  isAvailable: true,
  isPopular: false,
  imageUrl: null,
  hasSizeOptions: false,
  ...over,
})

async function tableToken(number = "M1") {
  return (await createD1Table(db, { number, locationVi: "", locationEn: "" })).qrToken!
}

describe("Categories", () => {
  it("creates with trimmed names and a whole sort order (non-finite -> 0), listed by sort order", async () => {
    const late = await createD1Category(db, { nameVi: " Bánh ", nameEn: " Cakes ", sortOrder: 999.7 })
    const bad = await createD1Category(db, { nameVi: "A", nameEn: "A", sortOrder: Number.NaN })
    const inf = await createD1Category(db, { nameVi: "B", nameEn: "B", sortOrder: Number.POSITIVE_INFINITY })
    expect(late).toMatchObject({ nameVi: "Bánh", nameEn: "Cakes", sortOrder: 999 })
    expect(bad.sortOrder).toBe(0)
    expect(inf.sortOrder).toBe(0)
    const all = await getD1Categories(db)
    expect(all.at(-1)!.id).toBe(late.id)
    expect(all.map((c) => c.sortOrder)).toEqual([...all.map((c) => c.sortOrder)].sort((a, b) => a - b))
  })

  it.each([
    ["", "X"],
    ["X", "  "],
  ])("rejects blank names (%j, %j) on create and update", async (nameVi, nameEn) => {
    await expect(createD1Category(db, { nameVi, nameEn, sortOrder: 0 })).rejects.toMatchObject({
      code: "invalid_input",
      status: 400,
    })
    const c = await createD1Category(db, { nameVi: "Ok", nameEn: "Ok", sortOrder: 0 })
    await expect(updateD1Category(db, c.id, { nameVi, nameEn })).rejects.toMatchObject({ code: "invalid_input" })
  })

  it("renames a category", async () => {
    const c = await createD1Category(db, { nameVi: "Cũ", nameEn: "Old", sortOrder: 0 })
    await updateD1Category(db, c.id, { nameVi: " Mới ", nameEn: "New" })
    expect((await getD1Categories(db)).find((x) => x.id === c.id)).toMatchObject({ nameVi: "Mới", nameEn: "New" })
  })

  it("refuses to delete a category still assigned to a Menu Item, and deletes it once unassigned", async () => {
    const c = await createD1Category(db, { nameVi: "C", nameEn: "C", sortOrder: 0 })
    const item = await createD1MenuItem(db, input())
    await setD1ItemCategories(db, item.id, [c.id])
    await expect(deleteD1Category(db, c.id)).rejects.toMatchObject({ code: "category_in_use", status: 409 })
    await setD1ItemCategories(db, item.id, [])
    await deleteD1Category(db, c.id)
    expect((await getD1Categories(db)).map((x) => x.id)).not.toContain(c.id)
  })
})

describe("Menu Items", () => {
  it("creates with trimmed names, a rounded price and boolean flags", async () => {
    const item = await createD1MenuItem(
      db,
      input({ nameVi: " Trà ", basePrice: 25000.6, isPopular: true, isAvailable: false, hasSizeOptions: true })
    )
    expect(item).toMatchObject({
      nameVi: "Trà",
      basePrice: 25001,
      isPopular: true,
      isAvailable: false,
      hasSizeOptions: true,
      sizes: [],
      modifierGroups: [],
      categoryIds: [],
    })
    expect(await getD1MenuItemById(db, item.id)).toEqual(item)
  })

  it.each([
    ["blank Vietnamese name", { nameVi: " " }],
    ["blank English name", { nameEn: "" }],
    ["unknown icon", { icon: "pizza" as never }],
    ["negative price", { basePrice: -1 }],
    ["NaN price", { basePrice: Number.NaN }],
    ["infinite price", { basePrice: Number.POSITIVE_INFINITY }],
  ])("rejects %s", async (_label, over) => {
    await expect(createD1MenuItem(db, input(over))).rejects.toMatchObject({ code: "invalid_input", status: 400 })
  })

  it.each([
    ["/images/menu/tea.webp", "/images/menu/tea.webp"],
    ["  /api/media/menu/a.png  ", "/api/media/menu/a.png"],
    ["https://cdn.example.com/a.jpg", "https://cdn.example.com/a.jpg"],
    ["   ", null],
    [null, null],
  ])("accepts image URL %j as %j", async (imageUrl, expected) => {
    expect((await createD1MenuItem(db, input({ imageUrl }))).imageUrl).toBe(expected)
  })

  it.each([
    "/images/../secrets",
    "/api/media/../../etc/passwd",
    "http://insecure.example.com/a.jpg",
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "//evil.example.com/a.jpg",
    "images/relative.jpg",
  ])("rejects unsafe image URL %j", async (imageUrl) => {
    await expect(createD1MenuItem(db, input({ imageUrl }))).rejects.toMatchObject({ code: "invalid_image_url" })
  })

  it("updates every field and 404s an unknown id", async () => {
    const item = await createD1MenuItem(db, input())
    const updated = await updateD1MenuItem(db, item.id, input({ nameEn: "Iced Tea", basePrice: 30000, isAvailable: false }))
    expect(updated).toMatchObject({ id: item.id, nameEn: "Iced Tea", basePrice: 30000, isAvailable: false })
    await expect(updateD1MenuItem(db, "ghost", input())).rejects.toMatchObject({ code: "not_found", status: 404 })
  })

  it("returns null for an unknown id and lists items by English name", async () => {
    expect(await getD1MenuItemById(db, "ghost")).toBeNull()
    await createD1MenuItem(db, input({ nameEn: "Zzz last" }))
    await createD1MenuItem(db, input({ nameEn: "Aaa first" }))
    const names = (await getD1MenuItems(db)).map((i) => i.nameEn)
    expect(names).toEqual([...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)))
  })

  it("deletes a never-ordered item together with its links and sizes", async () => {
    const c = await createD1Category(db, { nameVi: "C", nameEn: "C", sortOrder: 0 })
    const item = await createD1MenuItem(db, input())
    await setD1ItemCategories(db, item.id, [c.id])
    await setD1ItemSizes(db, item.id, [{ name: "L", priceDelta: 5000 }])
    await deleteD1MenuItem(db, item.id)
    expect(await getD1MenuItemById(db, item.id)).toBeNull()
    await expect(deleteD1Category(db, c.id)).resolves.toBeUndefined()
  })

  it("refuses to delete an item that was ordered or sits in a Draft Cart (409 menu_item_in_use)", async () => {
    const ordered = await createD1MenuItem(db, input())
    const inCart = await createD1MenuItem(db, input())
    const token = await tableToken()
    await addD1CartItem(db, token, { menuItemId: ordered.id, modifierIds: [] })
    await placeD1TableRound(db, token)
    await addD1CartItem(db, token, { menuItemId: inCart.id, modifierIds: [] })
    for (const id of [ordered.id, inCart.id]) {
      const err = await deleteD1MenuItem(db, id).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(D1DomainError)
      expect(err).toMatchObject({ code: "menu_item_in_use", status: 409 })
      expect(await getD1MenuItemById(db, id)).not.toBeNull()
    }
  })
})

describe("Menu Item links: categories, modifier groups, sizes", () => {
  it("replaces categories and modifier groups, ignoring duplicates", async () => {
    const c1 = await createD1Category(db, { nameVi: "1", nameEn: "1", sortOrder: 0 })
    const c2 = await createD1Category(db, { nameVi: "2", nameEn: "2", sortOrder: 0 })
    const g = await createD1ModifierGroup(db, { nameVi: "G", nameEn: "G", priceDelta: 0 })
    const item = await createD1MenuItem(db, input())
    await setD1ItemCategories(db, item.id, [c1.id, c1.id, c2.id])
    await setD1ItemModifierGroups(db, item.id, [g.id, g.id])
    let got = (await getD1MenuItemById(db, item.id))!
    expect(got.categoryIds.sort()).toEqual([c1.id, c2.id].sort())
    expect(got.modifierGroups.map((x) => x.id)).toEqual([g.id])

    await setD1ItemCategories(db, item.id, [c2.id])
    await setD1ItemModifierGroups(db, item.id, [])
    got = (await getD1MenuItemById(db, item.id))!
    expect(got.categoryIds).toEqual([c2.id])
    expect(got.modifierGroups).toEqual([])
  })

  it("stores sizes trimmed, rounded and in the given order", async () => {
    const item = await createD1MenuItem(db, input({ hasSizeOptions: true }))
    await setD1ItemSizes(db, item.id, [
      { name: " L ", priceDelta: 5000.4 },
      { name: "M", priceDelta: 0 },
    ])
    expect((await getD1MenuItemById(db, item.id))!.sizes.map((s) => [s.name, s.priceDelta, s.sortOrder])).toEqual([
      ["L", 5000, 0],
      ["M", 0, 1],
    ])
  })

  it("re-saves the sizes of an ordered Menu Item in place (same ids), and refuses to drop a size that is in use", async () => {
    const item = await createD1MenuItem(db, input({ hasSizeOptions: true }))
    await setD1ItemSizes(db, item.id, [
      { name: "M", priceDelta: 0 },
      { name: "L", priceDelta: 5000 },
    ])
    const before = (await getD1MenuItemById(db, item.id))!.sizes
    const sizeL = before.find((x) => x.name === "L")!.id
    const token = await tableToken()
    await addD1CartItem(db, token, { menuItemId: item.id, sizeId: sizeL, modifierIds: [] })
    await placeD1TableRound(db, token)

    await setD1ItemSizes(db, item.id, [
      { name: "L", priceDelta: 6000 },
      { name: "M", priceDelta: 0 },
      { name: " XL ", priceDelta: 9000 },
    ])
    const after = (await getD1MenuItemById(db, item.id))!.sizes
    expect(after.map((x) => [x.name, x.priceDelta])).toEqual([
      ["L", 6000],
      ["M", 0],
      ["XL", 9000],
    ])
    expect(after.find((x) => x.name === "L")!.id).toBe(sizeL)

    // dropping the never-ordered M is fine; dropping the ordered L is a clear 409, and nothing changes
    await setD1ItemSizes(db, item.id, [{ name: "L", priceDelta: 6000 }, { name: "XL", priceDelta: 9000 }])
    await expect(setD1ItemSizes(db, item.id, [{ name: "XL", priceDelta: 1 }])).rejects.toMatchObject({
      code: "size_in_use",
      status: 409,
    })
    expect((await getD1MenuItemById(db, item.id))!.sizes.map((x) => [x.name, x.priceDelta])).toEqual([
      ["L", 6000],
      ["XL", 9000],
    ])

    // a size that only sits in a guest's Draft Cart (never ordered) is protected too
    const sizeXL = (await getD1MenuItemById(db, item.id))!.sizes.find((x) => x.name === "XL")!.id
    await addD1CartItem(db, token, { menuItemId: item.id, sizeId: sizeXL, modifierIds: [] })
    await expect(setD1ItemSizes(db, item.id, [{ name: "L", priceDelta: 6000 }])).rejects.toMatchObject({ code: "size_in_use" })
    await expect(placeD1TableRound(db, token)).resolves.toMatchObject({ total: expect.any(Number) })
  })
})

describe("Saving a Menu Item with its links in one step", () => {
  it("creates the item with categories, modifier groups and sizes together", async () => {
    const cat = await createD1Category(db, { nameVi: "Trà", nameEn: "Tea", sortOrder: 1 })
    const group = await createD1ModifierGroup(db, { nameVi: "Đá", nameEn: "Ice", priceDelta: 0 })
    const saved = await saveD1MenuItem(db, null, {
      ...input({ categoryIds: [cat.id], hasSizeOptions: true }),
      modifierGroupIds: [group.id],
      sizes: [{ name: " L ", priceDelta: 5000 }],
    })
    expect(saved.categoryIds).toEqual([cat.id])
    expect(saved.modifierGroups.map((g) => g.id)).toEqual([group.id])
    expect(saved.sizes.map((x) => [x.name, x.priceDelta])).toEqual([["L", 5000]])
  })

  it("a create that fails on its links leaves no orphan Menu Item", async () => {
    await expect(saveD1MenuItem(db, null, { ...input(), modifierGroupIds: ["ghost-group"] })).rejects.toBeTruthy()
    expect((await getD1MenuItems(db)).map((i) => i.nameEn)).not.toContain("Test Tea")
  })

  it("an edit refused on its sizes leaves the item's own fields unchanged", async () => {
    const created = await saveD1MenuItem(db, null, { ...input({ hasSizeOptions: true }), sizes: [{ name: "M", priceDelta: 0 }] })
    const token = await tableToken()
    await addD1CartItem(db, token, { menuItemId: created.id, sizeId: created.sizes[0]!.id, modifierIds: [] })
    await expect(
      saveD1MenuItem(db, created.id, { ...input({ nameEn: "Renamed", hasSizeOptions: true }), sizes: [] })
    ).rejects.toMatchObject({ code: "size_in_use" })
    expect((await getD1MenuItemById(db, created.id))!.nameEn).toBe("Test Tea")
  })

  it("leaves modifier groups and sizes alone when they are not given", async () => {
    const group = await createD1ModifierGroup(db, { nameVi: "Đá", nameEn: "Ice", priceDelta: 0 })
    const created = await saveD1MenuItem(db, null, { ...input(), modifierGroupIds: [group.id] })
    const toggled = await saveD1MenuItem(db, created.id, input({ isAvailable: false }))
    expect(toggled.isAvailable).toBe(false)
    expect(toggled.modifierGroups.map((g) => g.id)).toEqual([group.id])
  })
})

describe("Modifier groups", () => {
  it("creates a multi-option group with trimmed names, rounded prices and the required flag", async () => {
    const g = await createD1ModifierGroup(db, {
      nameVi: " Sữa ",
      nameEn: "Milk",
      required: true,
      options: [
        { nameVi: " Tươi ", nameEn: "Fresh", priceDelta: 4999.5 },
        { nameVi: "Đặc", nameEn: "Condensed", priceDelta: 0 },
      ],
    })
    expect(g).toMatchObject({ nameVi: "Sữa", required: true })
    expect(g.options.map((o) => [o.nameVi, o.priceDelta])).toEqual([
      ["Tươi", 5000],
      ["Đặc", 0],
    ])
    const listed = (await getD1ModifierGroups(db)).find((x) => x.id === g.id)!
    expect(listed.options.map((o) => o.nameEn)).toEqual(["Fresh", "Condensed"])
  })

  it("creates a single-option group from the group name and price when no options are given", async () => {
    const g = await createD1ModifierGroup(db, { nameVi: "Thêm shot", nameEn: "Extra shot", priceDelta: 15000 })
    expect(g.required).toBe(false)
    expect(g.options).toEqual([expect.objectContaining({ nameVi: "Thêm shot", nameEn: "Extra shot", priceDelta: 15000 })])
  })

  it.each([
    ["blank group name", { nameVi: " ", nameEn: "X", priceDelta: 0 }],
    ["negative single price", { nameVi: "X", nameEn: "X", priceDelta: -1 }],
    ["blank option name", { nameVi: "X", nameEn: "X", options: [{ nameVi: "", nameEn: "a", priceDelta: 0 }] }],
    ["negative option price", { nameVi: "X", nameEn: "X", options: [{ nameVi: "a", nameEn: "a", priceDelta: -5 }] }],
  ])("rejects %s", async (_label, group) => {
    await expect(createD1ModifierGroup(db, group)).rejects.toMatchObject({ code: "invalid_input", status: 400 })
  })

  it("edits options in place: keeps ids, reorders, adds new and removes unused ones", async () => {
    const g = await createD1ModifierGroup(db, {
      nameVi: "G",
      nameEn: "G",
      options: [
        { nameVi: "a", nameEn: "a", priceDelta: 1000 },
        { nameVi: "b", nameEn: "b", priceDelta: 2000 },
        { nameVi: "c", nameEn: "c", priceDelta: 3000 },
      ],
    })
    const [a, b] = g.options
    const updated = await updateD1ModifierGroup(db, g.id, {
      nameVi: "G2",
      nameEn: "G2",
      options: [
        { id: b!.id, nameVi: "b", nameEn: "b", priceDelta: 2500 },
        { nameVi: "new", nameEn: "new", priceDelta: 0 },
        { id: a!.id, nameVi: "a", nameEn: "a", priceDelta: 1000 },
      ],
    })
    expect(updated.nameVi).toBe("G2")
    expect(updated.options.map((o) => [o.nameEn, o.priceDelta])).toEqual([
      ["b", 2500],
      ["new", 0],
      ["a", 1000],
    ])
    expect(updated.options[0]!.id).toBe(b!.id)
    expect(updated.options[2]!.id).toBe(a!.id)
    expect(updated.options.map((o) => o.nameEn)).not.toContain("c")
  })

  it("keeps the required flag when the update omits it, and 404s an unknown group", async () => {
    const g = await createD1ModifierGroup(db, { nameVi: "G", nameEn: "G", required: true, priceDelta: 0 })
    expect((await updateD1ModifierGroup(db, g.id, { nameVi: "G", nameEn: "G", priceDelta: 0 })).required).toBe(true)
    expect(
      (await updateD1ModifierGroup(db, g.id, { nameVi: "G", nameEn: "G", priceDelta: 0, required: false })).required
    ).toBe(false)
    await expect(updateD1ModifierGroup(db, "ghost", { nameVi: "G", nameEn: "G" })).rejects.toMatchObject({
      code: "not_found",
      status: 404,
    })
  })

  it("refuses to remove an option already used in past orders and changes nothing", async () => {
    const g = await createD1ModifierGroup(db, {
      nameVi: "G",
      nameEn: "G",
      options: [
        { nameVi: "keep", nameEn: "keep", priceDelta: 0 },
        { nameVi: "used", nameEn: "used", priceDelta: 1000 },
      ],
    })
    const item = await createD1MenuItem(db, input())
    await setD1ItemModifierGroups(db, item.id, [g.id])
    const token = await tableToken()
    await addD1CartItem(db, token, { menuItemId: item.id, modifierIds: [g.options[1]!.id] })
    await placeD1TableRound(db, token)

    await expect(
      updateD1ModifierGroup(db, g.id, {
        nameVi: "Renamed",
        nameEn: "Renamed",
        options: [{ id: g.options[0]!.id, nameVi: "keep", nameEn: "keep", priceDelta: 0 }],
      })
    ).rejects.toMatchObject({ code: "modifier_in_use", status: 409 })
    const after = (await getD1ModifierGroups(db)).find((x) => x.id === g.id)!
    expect(after.nameVi).toBe("G")
    expect(after.options).toHaveLength(2)
  })

  it("refuses to remove an option that sits in a guest's Draft Cart, so that Table can still place its Round", async () => {
    const g = await createD1ModifierGroup(db, {
      nameVi: "G",
      nameEn: "G",
      options: [
        { nameVi: "a", nameEn: "a", priceDelta: 0 },
        { nameVi: "b", nameEn: "b", priceDelta: 1000 },
      ],
    })
    const item = await createD1MenuItem(db, input())
    await setD1ItemModifierGroups(db, item.id, [g.id])
    const token = await tableToken()
    await addD1CartItem(db, token, { menuItemId: item.id, modifierIds: [g.options[1]!.id] })
    const removeB = () =>
      updateD1ModifierGroup(db, g.id, {
        nameVi: "G",
        nameEn: "G",
        options: [{ id: g.options[0]!.id, nameVi: "a", nameEn: "a", priceDelta: 0 }],
      })
    await expect(removeB()).rejects.toMatchObject({ code: "modifier_in_use", status: 409 })
    await expect(placeD1TableRound(db, token)).resolves.toMatchObject({ total: 26000 })
    // an option nobody has in a cart (and never ordered) can still be removed
    await expect(
      updateD1ModifierGroup(db, g.id, {
        nameVi: "G",
        nameEn: "G",
        options: [{ id: g.options[1]!.id, nameVi: "b", nameEn: "b", priceDelta: 1000 }],
      })
    ).resolves.toMatchObject({ options: [expect.objectContaining({ id: g.options[1]!.id })] })
  })
})

describe("Shop settings", () => {
  it("reads the seeded shop info", async () => {
    expect((await getD1ShopSettings(db)).shopName).toBe("PhaDin Cafe")
  })

  it("saves trimmed shop name and rejects a blank one", async () => {
    await updateD1ShopSettings(db, { shopName: "  Pha Din  ", address: "Điện Biên", phone: "0900", openingHours: "7-22" })
    expect(await getD1ShopSettings(db)).toEqual({
      shopName: "Pha Din",
      address: "Điện Biên",
      phone: "0900",
      openingHours: "7-22",
    })
    await expect(
      updateD1ShopSettings(db, { shopName: " ", address: "", phone: "", openingHours: "" })
    ).rejects.toMatchObject({ code: "invalid_input", status: 400 })
    expect((await getD1ShopSettings(db)).shopName).toBe("Pha Din")
  })
})

describe("Image upload magic-byte verification", () => {
  const bytes = (...b: number[]) => new Uint8Array(b)

  it.each([
    ["JPEG", bytes(0xff, 0xd8, 0xff, 0xe0), "image/jpeg", "jpg"],
    ["PNG", bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), "image/png", "png"],
    ["WebP", bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50), "image/webp", "webp"],
    ["GIF87a", bytes(0x47, 0x49, 0x46, 0x38, 0x37, 0x61), "image/gif", "gif"],
    ["GIF89a", bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61), "image/gif", "gif"],
  ])("recognises %s", (_label, data, mimeType, extension) => {
    expect(detectVerifiedImageType(data)).toEqual({ mimeType, extension })
  })

  it.each([
    ["empty", new Uint8Array()],
    ["SVG", new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")],
    ["HTML", new TextEncoder().encode("<!doctype html><script>")],
    ["truncated PNG", bytes(0x89, 0x50, 0x4e, 0x47)],
    ["RIFF but not WebP (WAV)", bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45)],
    ["RIFF with a one-byte-off WebP tag", bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x42, 0x50)],
    ["GIF88a", bytes(0x47, 0x49, 0x46, 0x38, 0x38, 0x61)],
  ])("rejects %s", (_label, data) => {
    expect(detectVerifiedImageType(data)).toBeNull()
  })

  it("accepts exactly the size limit and rejects one byte more", () => {
    const atLimit = new Uint8Array(MENU_ITEM_IMAGE_MAX_BYTES)
    atLimit.set([0xff, 0xd8, 0xff])
    expect(detectVerifiedImageType(atLimit)?.extension).toBe("jpg")
    const over = new Uint8Array(MENU_ITEM_IMAGE_MAX_BYTES + 1)
    over.set([0xff, 0xd8, 0xff])
    expect(detectVerifiedImageType(over)).toBeNull()
  })
})
