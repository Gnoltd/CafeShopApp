import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { StaffAccounts } from "./staff-accounts"

const mocks = vi.hoisted(() => ({
  fetchCurrentStaffUser: vi.fn(),
  fetchApiStaffMembers: vi.fn(),
  updateApiStaffMember: vi.fn(),
  createApiStaffAccount: vi.fn(),
}))

vi.mock("next-intl", () => ({
  useTranslations: (namespace: string) => (key: string, values?: Record<string, unknown>) =>
    values ? `${namespace}.${key}:${JSON.stringify(values)}` : `${namespace}.${key}`,
}))

vi.mock("@/lib/api/staff-adapter", () => mocks)

function makeStaffRow(
  index: number,
  overrides: Partial<{ id: string; fullName: string; role: "staff" | "manager" | "admin"; isActive: boolean; email: string }> = {}
) {
  return {
    id: overrides.id ?? `staff-${index}`,
    fullName: overrides.fullName ?? `Staff Member ${index}`,
    phone: null,
    role: overrides.role ?? "staff",
    isActive: overrides.isActive ?? true,
    email: overrides.email ?? `staff${index}@phadincafe.vn`,
  }
}

describe("StaffAccounts", () => {
  beforeEach(() => {
    for (const fn of Object.values(mocks)) fn.mockReset()
    mocks.fetchCurrentStaffUser.mockResolvedValue({ id: "staff-1" })
    mocks.updateApiStaffMember.mockResolvedValue(undefined)
  })

  it("loads staff, disables self-deactivation, and paginates beyond 5 rows", async () => {
    const rows = Array.from({ length: 6 }, (_, idx) =>
      makeStaffRow(idx + 1, {
        role: idx === 0 ? "admin" : idx === 1 ? "manager" : "staff",
        isActive: idx !== 2,
      })
    )
    mocks.fetchApiStaffMembers.mockResolvedValue(rows)

    render(<StaffAccounts />)

    const table = await screen.findByRole("table")
    expect(within(table).getByText("Staff Member 1")).toBeInTheDocument()
    expect(within(table).getByText("Staff Member 5")).toBeInTheDocument()
    expect(within(table).queryByText("Staff Member 6")).not.toBeInTheDocument()
    expect(screen.getAllByText('AdminStaff.showingItems:{"start":1,"end":5,"total":6}')).toHaveLength(2)

    // Current user's toggle button in the desktop row is disabled.
    const row1 = within(table).getByText("Staff Member 1").closest("tr")!
    const row1Buttons = within(row1).getAllByRole("button")
    expect(row1Buttons[1]).toBeDisabled()

    // Navigate to page 2.
    fireEvent.click(screen.getAllByRole("button", { name: "AdminStaff.next" })[0])
    expect(within(table).getByText("Staff Member 6")).toBeInTheDocument()
    expect(within(table).queryByText("Staff Member 1")).not.toBeInTheDocument()
  })

  it("surfaces loadError, then shows the list again once a refetch after an action succeeds", async () => {
    mocks.fetchApiStaffMembers.mockRejectedValueOnce(new Error("initial outage"))
    const user = userEvent.setup()
    render(<StaffAccounts />)
    expect(await screen.findByText("AdminStaff.loadError")).toBeInTheDocument()

    mocks.fetchApiStaffMembers.mockResolvedValue([makeStaffRow(1), makeStaffRow(2)])
    mocks.createApiStaffAccount.mockResolvedValue({ userId: "staff-2", temporaryPassword: "x" })
    await user.click(screen.getByRole("button", { name: "AdminStaff.addStaff" }))
    const dialog = await screen.findByRole("dialog")
    const textboxes = within(dialog).getAllByRole("textbox")
    await user.type(textboxes[0], "Staff Member 2")
    await user.type(textboxes[1], "staff2@phadincafe.vn")
    await user.click(within(dialog).getByRole("button", { name: "AdminStaff.save" }))

    const table = await screen.findByRole("table")
    await waitFor(() => expect(within(table).getByText("Staff Member 2")).toBeInTheDocument())
    expect(screen.queryByText("AdminStaff.loadError")).not.toBeInTheDocument()
  })

  it("toggles active status and creates a new staff account showing its temporary password", async () => {
    mocks.fetchApiStaffMembers.mockResolvedValue([makeStaffRow(1), makeStaffRow(2, { isActive: true })])
    mocks.createApiStaffAccount.mockResolvedValue({ userId: "staff-new", temporaryPassword: "TempPass!99" })

    const user = userEvent.setup()
    render(<StaffAccounts />)

    const table = await screen.findByRole("table")
    const row2 = within(table).getByText("Staff Member 2").closest("tr")!
    const toggleBtn = within(row2).getAllByRole("button")[1]
    await user.click(toggleBtn)

    expect(mocks.updateApiStaffMember).toHaveBeenCalledWith("staff-2", {
      fullName: "Staff Member 2",
      role: "staff",
      isActive: false,
    })

    // Add staff flow.
    await user.click(screen.getByRole("button", { name: "AdminStaff.addStaff" }))
    const dialog = await screen.findByRole("dialog")
    const textboxes = within(dialog).getAllByRole("textbox")
    await user.type(textboxes[0], "New Barista")
    await user.type(textboxes[1], "barista@phadincafe.vn")
    await user.click(within(dialog).getByRole("button", { name: "AdminStaff.save" }))

    expect(mocks.createApiStaffAccount).toHaveBeenCalledWith({
      fullName: "New Barista",
      email: "barista@phadincafe.vn",
      role: "staff",
    })
    expect(await screen.findByText("TempPass!99")).toBeInTheDocument()
  })

  it("shows saveError when toggling active fails", async () => {
    mocks.fetchApiStaffMembers.mockResolvedValue([makeStaffRow(1), makeStaffRow(2)])
    mocks.updateApiStaffMember.mockRejectedValueOnce(new Error("permission denied"))

    const user = userEvent.setup()
    render(<StaffAccounts />)

    const table = await screen.findByRole("table")
    const row2 = within(table).getByText("Staff Member 2").closest("tr")!
    await user.click(within(row2).getAllByRole("button")[1])

    expect(await screen.findByText("AdminStaff.saveError")).toBeInTheDocument()
  })
})
