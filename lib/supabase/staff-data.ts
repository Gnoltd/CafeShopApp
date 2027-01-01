
export type StaffRole = "staff" | "manager" | "admin"

export type StaffMember = {
  id: string
  fullName: string
  phone: string | null
  role: StaffRole
  isActive: boolean
  email: string
}

export type CreateStaffInput = {
  fullName: string
  email: string
  role: StaffRole
}

export type UpdateStaffInput = {
  fullName: string
  role: StaffRole
  isActive: boolean
}

