import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { StaffMemberForm } from "./staff-member-form"

// Seam: StaffMemberForm props (initialMember / onSave / onCancel) as StaffAccounts uses them.

vi.mock("next-intl", () => ({
  useTranslations: (ns: string) => (key: string) => `${ns}.${key}`,
}))

const member = { id: "u1", fullName: "Lan", email: "lan@t.vn", role: "staff" as const, isActive: true, phone: null }
const textboxes = () => screen.getAllByRole("textbox") as HTMLInputElement[]

describe("StaffMemberForm", () => {
  it("creates a member with trimmed name/email, default role staff and active", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async () => {})
    render(<StaffMemberForm onCancel={vi.fn()} onSave={onSave} />)
    expect(screen.getByText("AdminStaff.addStaff")).toBeInTheDocument()
    expect(screen.queryByRole("switch")).not.toBeInTheDocument()
    const [name, email] = textboxes()
    await user.type(name!, "  Mai  ")
    await user.type(email!, " mai@t.vn ")
    await user.click(screen.getByRole("button", { name: "AdminStaff.save" }))
    expect(onSave).toHaveBeenCalledWith({ fullName: "Mai", email: "mai@t.vn", role: "staff", isActive: true })
  })

  it("requires both name and email", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async () => {})
    render(<StaffMemberForm onCancel={vi.fn()} onSave={onSave} />)
    await user.type(textboxes()[0]!, "   ")
    await user.click(screen.getByRole("button", { name: "AdminStaff.save" }))
    expect(screen.getByText("AdminStaff.requiredFieldsError")).toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
  })

  it("sends the chosen role", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async () => {})
    render(<StaffMemberForm onCancel={vi.fn()} onSave={onSave} />)
    const [name, email] = textboxes()
    await user.type(name!, "Minh")
    await user.type(email!, "minh@t.vn")
    await user.selectOptions(screen.getByRole("combobox"), "manager")
    await user.click(screen.getByRole("button", { name: "AdminStaff.save" }))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ role: "manager" }))
  })

  it("edits a member: email is locked, the active switch toggles and is sent", async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async () => {})
    render(<StaffMemberForm initialMember={member} onCancel={vi.fn()} onSave={onSave} />)
    expect(screen.getByText("AdminStaff.editStaffTitle")).toBeInTheDocument()
    expect(textboxes()[1]).toBeDisabled()
    const toggle = screen.getByRole("switch")
    expect(toggle).toHaveAttribute("aria-checked", "true")
    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-checked", "false")
    await user.click(screen.getByRole("button", { name: "AdminStaff.save" }))
    expect(onSave).toHaveBeenCalledWith({ fullName: "Lan", email: "lan@t.vn", role: "staff", isActive: false })
  })

  it("disables the active switch when editing yourself", () => {
    render(<StaffMemberForm initialMember={member} disableActiveToggle onCancel={vi.fn()} onSave={vi.fn()} />)
    expect(screen.getByRole("switch")).toBeDisabled()
  })

  it("shows a save error and re-enables Save when onSave rejects", async () => {
    const onSave = vi.fn(async () => {
      throw new Error("409")
    })
    render(<StaffMemberForm initialMember={member} onCancel={vi.fn()} onSave={onSave} />)
    const save = screen.getByRole("button", { name: "AdminStaff.save" })
    fireEvent.click(save)
    expect(await screen.findByText("AdminStaff.saveError")).toBeInTheDocument()
    await waitFor(() => expect(save).not.toBeDisabled())
  })

  it("keeps Save disabled while a save is in flight", async () => {
    let resolve!: () => void
    const onSave = vi.fn(() => new Promise<void>((r) => (resolve = r)))
    render(<StaffMemberForm initialMember={member} onCancel={vi.fn()} onSave={onSave} />)
    const save = screen.getByRole("button", { name: "AdminStaff.save" })
    fireEvent.click(save)
    await waitFor(() => expect(save).toBeDisabled())
    fireEvent.click(save)
    expect(onSave).toHaveBeenCalledTimes(1)
    resolve()
  })

  it("calls onCancel", async () => {
    const onCancel = vi.fn()
    render(<StaffMemberForm onCancel={onCancel} onSave={vi.fn()} />)
    await userEvent.setup().click(screen.getByRole("button", { name: "AdminStaff.cancel" }))
    expect(onCancel).toHaveBeenCalled()
  })
})
