import type { CreateStaffInput, StaffMember, UpdateStaffInput } from "@/lib/supabase/staff-data"
import { requestJson } from "./http-client"

export async function fetchCurrentStaffUser(): Promise<{
  id: string
  email: string
  fullName: string
  role: string
  isActive: boolean
} | null> {
  const response = await fetch("/api/auth/me", { credentials: "same-origin" })
  if (!response.ok) return null
  const data = (await response.json()) as {
    user: { id: string; email: string; fullName: string; role: string; isActive: boolean } | null
  }
  return data.user
}

export async function loginWithCloudflareAuth(
  email: string,
  password: string,
  turnstileToken?: string
): Promise<{ user: { id: string; email: string; fullName: string; role: string } }> {
  return requestJson("/api/auth/login", {
    method: "POST",
    body: {
      email,
      password,
      ...(turnstileToken ? { turnstileToken, "cf-turnstile-response": turnstileToken } : {}),
    },
  })
}

export async function logoutCloudflareAuth(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" })
}

export async function fetchApiStaffMembers(): Promise<StaffMember[]> {
  const data = await requestJson<{ staff: StaffMember[] }>("/api/admin/staff")
  return data.staff ?? []
}

export async function updateApiStaffMember(id: string, input: UpdateStaffInput): Promise<void> {
  await requestJson(`/api/admin/staff/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: input,
  })
}

export async function createApiStaffAccount(
  input: CreateStaffInput
): Promise<{ userId: string; temporaryPassword: string }> {
  return requestJson("/api/admin/staff", {
    method: "POST",
    body: input,
  })
}
