import type { CreateStaffInput, StaffMember, UpdateStaffInput } from "@/lib/supabase/staff-data"

async function parseError(response: Response): Promise<Error> {
  try {
    const data = (await response.json()) as { error?: string }
    if (data?.error) return new Error(data.error)
  } catch {
    // Fallback to HTTP status text
  }
  return new Error(`Request failed (${response.status})`)
}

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
  const response = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({
      email,
      password,
      ...(turnstileToken ? { turnstileToken, "cf-turnstile-response": turnstileToken } : {}),
    }),
  })
  if (!response.ok) throw await parseError(response)
  return (await response.json()) as {
    user: { id: string; email: string; fullName: string; role: string }
  }
}

export async function logoutCloudflareAuth(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" })
}

export async function fetchApiStaffMembers(): Promise<StaffMember[]> {
  const response = await fetch("/api/admin/staff", { credentials: "same-origin" })
  if (!response.ok) throw await parseError(response)
  const data = (await response.json()) as { staff: StaffMember[] }
  return data.staff ?? []
}

export async function updateApiStaffMember(id: string, input: UpdateStaffInput): Promise<void> {
  const response = await fetch(`/api/admin/staff/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(input),
  })
  if (!response.ok) throw await parseError(response)
}

export async function createApiStaffAccount(
  input: CreateStaffInput
): Promise<{ userId: string; temporaryPassword: string }> {
  const response = await fetch("/api/admin/staff", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(input),
  })
  if (!response.ok) throw await parseError(response)
  return (await response.json()) as { userId: string; temporaryPassword: string }
}
