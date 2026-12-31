import type { ShopSettings, ShopSettingsInput } from "@/lib/supabase/settings-data"
import { requestJson } from "./http-client"

export async function fetchApiShopSettings(): Promise<ShopSettings> {
  return requestJson<ShopSettings>("/api/settings", {
    fallbackMessage: "Failed to load shop settings",
  })
}

export async function updateApiShopSettings(input: ShopSettingsInput): Promise<void> {
  await requestJson("/api/admin/settings", {
    method: "PATCH",
    body: input,
    fallbackMessage: "Failed to save shop settings",
  })
}
