import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { saveGuestActiveTable } from "@/lib/guest-active-table"
import type { MenuItem } from "@/lib/supabase/menu-data"
import { ProductDetail } from "./product-detail"

// Seam: ProductDetail (/menu/[itemId]) with the real selection hook and Guest Active Table store;
// addSelectionToActiveTable (its covered collaborator) and the camera overlay are stubbed.

const mocks = vi.hoisted(() => ({ add: vi.fn(), push: vi.fn() }))
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: (ns: string) => (key: string, values?: Record<string, unknown>) =>
    values ? `${ns}.${key}(${JSON.stringify(values)})` : `${ns}.${key}`,
}))
vi.mock("next/image", () => ({ default: (p: { alt: string }) => <span data-testid="img">{p.alt}</span> }))
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ push: mocks.push, replace: vi.fn() }) }))
vi.mock("@/lib/customer-active-table-order", () => ({ addSelectionToActiveTable: mocks.add }))
vi.mock("@/components/customer/qr-scanner-overlay", () => ({ QrScannerOverlay: () => <div>scanner-open</div> }))
vi.mock("@/components/customer/menu-ordering-notice", () => ({ MenuOrderingNotice: () => null }))

const item: MenuItem = {
  id: "latte",
  categoryIds: [],
  nameVi: "Latte",
  nameEn: "Latte EN",
  descriptionVi: "",
  descriptionEn: "Smooth",
  basePrice: 40000,
  icon: "coffee",
  isAvailable: true,
  isPopular: false,
  imageUrl: null,
  hasSizeOptions: true,
  sizes: [
    { id: "M", name: "M", priceDelta: 0, sortOrder: 1 },
    { id: "L", name: "L", priceDelta: 10000, sortOrder: 2 },
  ],
  modifierGroups: [
    { id: "shot", nameVi: "Shot", nameEn: "Shot", required: false, options: [{ id: "shot1", nameVi: "Thêm shot", nameEn: "Extra shot", priceDelta: 15000 }] },
    {
      id: "milk",
      nameVi: "Sữa",
      nameEn: "Milk",
      required: true,
      options: [
        { id: "fresh", nameVi: "Tươi", nameEn: "Fresh", priceDelta: 0 },
        { id: "oat", nameVi: "Yến mạch", nameEn: "Oat", priceDelta: 7000 },
      ],
    },
  ],
}

const orderButton = () => screen.getByRole("button", { name: /Menu\.(orderAtTable|scanAndOrder)/ })

beforeEach(() => {
  window.localStorage.clear()
  mocks.add.mockReset()
  mocks.push.mockReset()
})

describe("ProductDetail", () => {
  it("prices size + extras live, defaulting to the free size and the first required option", async () => {
    const user = userEvent.setup()
    render(<ProductDetail item={item} />)
    expect(screen.getByRole("heading", { name: "Latte EN" })).toBeInTheDocument()
    expect(orderButton()).toHaveTextContent("40.000đ")
    await user.click(screen.getByRole("button", { name: /L \+10\.000đ/ }))
    await user.click(screen.getByRole("button", { name: /Extra shot/ }))
    await user.click(screen.getByRole("button", { name: /Oat/ }))
    expect(orderButton()).toHaveTextContent("72.000đ")
    await user.click(screen.getByRole("button", { name: /Oat/ })) // required group: cannot be fully deselected
    expect(orderButton()).toHaveTextContent("72.000đ")
    await user.click(screen.getByRole("button", { name: /Extra shot/ })) // extras toggle off
    expect(orderButton()).toHaveTextContent("57.000đ")
  })

  it("without a remembered Table opens the QR scanner instead of ordering", async () => {
    render(<ProductDetail item={item} />)
    expect(orderButton()).toHaveTextContent("Menu.scanAndOrder")
    await userEvent.setup().click(orderButton())
    expect(screen.getByText("scanner-open")).toBeInTheDocument()
    expect(mocks.add).not.toHaveBeenCalled()
  })

  it("with a remembered Table adds the exact selection (trimmed note) and goes to the Table", async () => {
    const user = userEvent.setup()
    saveGuestActiveTable({ number: "7", qrToken: "tok7" })
    mocks.add.mockResolvedValue("added")
    render(<ProductDetail item={item} />)
    expect(orderButton()).toHaveTextContent('Menu.orderAtTable({"number":"7"})')
    await user.click(screen.getByRole("button", { name: /L \+10\.000đ/ }))
    await user.type(screen.getByLabelText("Menu.noteLabel"), "  ít đá ")
    await user.click(orderButton())
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/table/tok7"))
    expect(mocks.add).toHaveBeenCalledWith("tok7", { menuItemId: "latte", sizeId: "L", modifierIds: ["fresh"], note: "ít đá" })
  })

  it("asks for a rescan when the remembered Table is gone", async () => {
    saveGuestActiveTable({ number: "7", qrToken: "tok7" })
    mocks.add.mockResolvedValue("rescan_required")
    render(<ProductDetail item={item} />)
    await userEvent.setup().click(orderButton())
    expect(await screen.findByText("scanner-open")).toBeInTheDocument()
    expect(mocks.push).not.toHaveBeenCalled()
  })

  it("still navigates to the Table on any other add failure, and disables ordering when unavailable", async () => {
    saveGuestActiveTable({ number: "7", qrToken: "tok7" })
    mocks.add.mockResolvedValue("fallback_navigate")
    const { unmount } = render(<ProductDetail item={item} />)
    await userEvent.setup().click(orderButton())
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/table/tok7"))
    unmount()
    render(<ProductDetail item={{ ...item, isAvailable: false }} />)
    expect(orderButton()).toBeDisabled()
  })
})
