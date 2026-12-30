import type { ShopSettings, ShopSettingsInput } from "@/lib/supabase/settings-data"

export async function fetchApiShopSettings(): Promise<ShopSettings> {
  const response = await fetch("/api/settings", { credentials: "same-origin" })
  if (!response.ok) throw new Error(`Failed to load shop settings (${response.status})`)
  return (await response.json()) as ShopSettings
}

export async function updateApiShopSettings(input: ShopSettingsInput): Promise<void> {
  const response = await fetch("/api/admin/settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(input),
  })
  if (!response.ok) {
    let message = `Failed to save shop settings (${response.status})`
    try {
      const err = (await response.json()) as { error?: string }
      if (err?.error) message = err.error
    } catch {
      // ignore
    }
    throw new Error(message)
  }
}
