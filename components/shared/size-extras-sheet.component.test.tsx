import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import type { MenuItem } from "@/lib/supabase/menu-data"
import { SizeExtrasSheet } from "./size-extras-sheet"

vi.mock("next-intl", () => ({
  useLocale: () => "vi",
  useTranslations: (namespace: string) => (key: string) => `${namespace}.${key}`,
}))

vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => <span data-src={src} aria-label={alt} />,
}))

const SAMPLE_ITEM: MenuItem = {
  id: "item-coffee",
  categoryIds: ["cat-1"],
  nameVi: "Cà Phê Sữa",
  nameEn: "Milk Coffee",
  descriptionVi: "Cà phê phin đậm đà",
  descriptionEn: "Phin coffee",
  basePrice: 29000,
  imageUrl: null,
  icon: "coffee",
  isAvailable: true,
  isPopular: true,
  hasSizeOptions: true,
  sizes: [
    { id: "size-m", name: "M", priceDelta: 0, sortOrder: 0 },
    { id: "size-l", name: "L", priceDelta: 8000, sortOrder: 1 },
  ],
  modifierGroups: [
    {
      id: "grp-sweetness",
      nameVi: "Độ Ngọt",
      nameEn: "Sweetness",
      required: false,
      options: [
        { id: "opt-100", nameVi: "100% Đường", nameEn: "100% Sugar", priceDelta: 0 },
        { id: "opt-50", nameVi: "50% Đường (Nửa đường)", nameEn: "50% Sugar", priceDelta: 0 },
        { id: "opt-0", nameVi: "0% Đường (Không đường)", nameEn: "0% Sugar", priceDelta: 0 },
      ],
    },
  ],
}

describe("SizeExtrasSheet (sweetness options + customer note)", () => {
  it("submits selected sugar level and trimmed customer note in MenuItemSelection", () => {
    const onAdd = vi.fn()
    const onClose = vi.fn()

    render(<SizeExtrasSheet item={SAMPLE_ITEM} onAdd={onAdd} onClose={onClose} />)

    fireEvent.click(screen.getByText("50% Đường (Nửa đường)"))
    fireEvent.change(screen.getByPlaceholderText("Menu.notePlaceholder"), {
      target: { value: "  Ít đá, không ống hút  " },
    })
    fireEvent.click(screen.getByRole("button", { name: "Menu.add" }))

    expect(onAdd).toHaveBeenCalledWith({
      menuItemId: "item-coffee",
      sizeId: "size-m",
      modifierIds: ["opt-50"],
      note: "Ít đá, không ống hút",
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
