import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { describe, expect, it, vi } from "vitest"
import type { MenuCategory, MenuPort } from "@/lib/supabase/menu-data"
import { MenuCategoriesCard } from "./menu-categories-card"

// Seam: MenuCategoriesCard with an injected MenuPort and a parent that owns the category list.

const locale = vi.hoisted(() => ({ value: "vi" }))
vi.mock("next-intl", () => ({
  useLocale: () => locale.value,
  useTranslations: (ns: string) => (key: string) => `${ns}.${key}`,
}))

const cats: MenuCategory[] = [
  { id: "c1", nameVi: "Cà phê", nameEn: "Coffee", sortOrder: 1 },
  { id: "c2", nameVi: "Trà", nameEn: "Tea", sortOrder: 5 },
]

function setup(port: Partial<MenuPort> = {}, counts: Record<string, number> = { c1: 3 }) {
  const full = {
    updateCategory: vi.fn(async () => {}),
    createCategory: vi.fn(async (input: { nameVi: string; nameEn: string; sortOrder: number }) => ({ id: "c3", ...input })),
    deleteCategory: vi.fn(async () => {}),
    ...port,
  } as unknown as MenuPort
  const changes: MenuCategory[][] = []
  function Parent() {
    const [list, setList] = useState(cats)
    return (
      <MenuCategoriesCard
        categories={list}
        itemCountByCategory={counts}
        port={full}
        onCategoriesChange={(next) => {
          changes.push(next)
          setList(next)
        }}
      />
    )
  }
  render(<Parent />)
  return { port: full as unknown as Record<string, ReturnType<typeof vi.fn>>, changes }
}

const manage = () => fireEvent.click(screen.getByRole("button", { name: "AdminMenu.manageCategories" }))

describe("MenuCategoriesCard", () => {
  it("shows localized names with item counts (0 when none)", () => {
    setup()
    expect(screen.getByText("Cà phê")).toHaveTextContent("3")
    expect(screen.getByText("Trà")).toHaveTextContent("0")
  })

  it("shows English names in the English locale", () => {
    locale.value = "en"
    setup()
    expect(screen.getByText("Coffee")).toBeInTheDocument()
    locale.value = "vi"
  })

  it("renames on blur with trimmed text, keeping the other language", async () => {
    const { port, changes } = setup()
    manage()
    const input = screen.getByDisplayValue("Trà")
    await userEvent.setup().clear(input)
    await userEvent.setup().type(input, "  Trà sữa ")
    fireEvent.blur(input)
    await waitFor(() => expect(port.updateCategory).toHaveBeenCalledWith("c2", { nameVi: "Trà sữa", nameEn: "Tea" }))
    expect(changes.at(-1)!.find((c) => c.id === "c2")!.nameVi).toBe("Trà sữa")
  })

  it("does not save a blank or unchanged name", () => {
    const { port } = setup()
    manage()
    const input = screen.getByDisplayValue("Coffee")
    fireEvent.blur(input)
    fireEvent.change(input, { target: { value: "   " } })
    fireEvent.blur(input)
    expect(port.updateCategory).not.toHaveBeenCalled()
  })

  it("adds a category after the highest sort order", async () => {
    const { port, changes } = setup()
    manage()
    fireEvent.click(screen.getByRole("button", { name: "AdminMenu.addCategory" }))
    await waitFor(() => expect(port.createCategory).toHaveBeenCalledWith(expect.objectContaining({ sortOrder: 6 })))
    expect(changes.at(-1)!.map((c) => c.id)).toEqual(["c1", "c2", "c3"])
  })

  it("removes a category", async () => {
    const { changes } = setup()
    manage()
    fireEvent.click(screen.getAllByRole("button", { name: "AdminMenu.removeCategory" })[1]!)
    await waitFor(() => expect(changes.at(-1)!.map((c) => c.id)).toEqual(["c1"]))
  })

  it("keeps the category and shows an error when delete fails", async () => {
    const { changes } = setup({ deleteCategory: vi.fn(async () => Promise.reject(new Error("409"))) })
    manage()
    fireEvent.click(screen.getAllByRole("button", { name: "AdminMenu.removeCategory" })[0]!)
    expect(await screen.findByText("AdminMenu.categoryDeleteError")).toBeInTheDocument()
    expect(changes).toEqual([])
    expect(screen.getByDisplayValue("Cà phê")).toBeInTheDocument()
  })

  it("shows a save error when rename or add fails", async () => {
    setup({
      updateCategory: vi.fn(async () => Promise.reject(new Error("x"))),
      createCategory: vi.fn(async () => Promise.reject(new Error("x"))),
    })
    manage()
    const input = screen.getByDisplayValue("Cà phê")
    fireEvent.change(input, { target: { value: "Cafe" } })
    fireEvent.blur(input)
    expect(await screen.findByText("AdminMenu.categorySaveError")).toBeInTheDocument()
  })
})
