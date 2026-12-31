import { describe, expect, it } from "vitest"
import type { MenuModifierGroup } from "@/lib/supabase/menu-data"
import {
  isOptionInUseError,
  parseDraftOptionRows,
  partitionModifierGroups,
  reorderDraftItems,
} from "./menu-item-form-model"

describe("menu-item-form-model (pure in-process draft rules)", () => {
  it("partitions multi-option Modifier Groups from single-option Extras", () => {
    const groups: MenuModifierGroup[] = [
      {
        id: "g-sweet",
        nameVi: "Độ Ngọt",
        nameEn: "Sweetness",
        required: false,
        options: [
          { id: "o1", nameVi: "100%", nameEn: "100%", priceDelta: 0 },
          { id: "o2", nameVi: "50%", nameEn: "50%", priceDelta: 0 },
        ],
      },
      {
        id: "g-shot",
        nameVi: "Thêm Shot",
        nameEn: "Extra Shot",
        required: false,
        options: [{ id: "o3", nameVi: "Thêm Shot", nameEn: "Extra Shot", priceDelta: 10000 }],
      },
    ]

    const { optionGroups, extraGroups } = partitionModifierGroups(groups)
    expect(optionGroups.map((g) => g.id)).toEqual(["g-sweet"])
    expect(extraGroups.map((g) => g.id)).toEqual(["g-shot"])
  })

  it("validates draft option rows (requires >=2 rows, non-empty bilingual names, non-negative numbers)", () => {
    expect(parseDraftOptionRows([{ nameVi: "100%", nameEn: "100%", price: "0" }])).toBeNull()
    expect(
      parseDraftOptionRows([
        { nameVi: "100%", nameEn: "100%", price: "0" },
        { nameVi: "50%", nameEn: "50%", price: "-500" },
      ])
    ).toBeNull()
    expect(
      parseDraftOptionRows([
        { id: "o1", nameVi: " 100% ", nameEn: " 100% ", price: "0" },
        { nameVi: "50%", nameEn: "50%", price: "2000" },
      ])
    ).toEqual([
      { id: "o1", nameVi: "100%", nameEn: "100%", priceDelta: 0 },
      { id: undefined, nameVi: "50%", nameEn: "50%", priceDelta: 2000 },
    ])
  })

  it("reorders draft items safely without mutating input or crossing bounds", () => {
    const list = ["A", "B", "C"]
    expect(reorderDraftItems(list, 0, -1)).toBe(list)
    expect(reorderDraftItems(list, 2, 1)).toBe(list)
    expect(reorderDraftItems(list, 1, -1)).toEqual(["B", "A", "C"])
    expect(reorderDraftItems(list, 1, 1)).toEqual(["A", "C", "B"])
    expect(list).toEqual(["A", "B", "C"])
  })

  it("recognizes modifier-in-use deletion errors across Supabase and Cloudflare D1", () => {
    expect(isOptionInUseError(new Error("modifier_in_use"))).toBe(true)
    expect(isOptionInUseError(new Error("already referenced by existing orders"))).toBe(true)
    expect(isOptionInUseError(new Error("network failed"))).toBe(false)
  })
})
