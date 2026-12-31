import type {
  CategoryInput,
  CategoryUpdateInput,
  MenuCategory,
  MenuItem,
  MenuItemInput,
  MenuItemSizeInput,
  MenuModifierGroup,
  MenuPort,
  ModifierGroupInput,
  SaveMenuItemInput,
} from "@/lib/supabase/menu-data"
import { requestJson, requestJsonOrNull } from "./http-client"

export function createApiMenuAdapter(): MenuPort {
  const adapter: MenuPort = {
    async getCategories(): Promise<MenuCategory[]> {
      const data = await requestJson<{ categories: MenuCategory[] }>("/api/admin/menu/categories")
      return data.categories
    },

    async getMenuItems(): Promise<MenuItem[]> {
      const data = await requestJson<{ items: MenuItem[] }>("/api/admin/menu/items")
      return data.items
    },

    async getMenuItemById(id: string): Promise<MenuItem | null> {
      const data = await requestJsonOrNull<{ item: MenuItem | null }>(
        `/api/admin/menu/items/${encodeURIComponent(id)}`
      )
      return data?.item ?? null
    },

    async createCategory(input: CategoryInput): Promise<MenuCategory> {
      const data = await requestJson<{ category: MenuCategory }>("/api/admin/menu/categories", {
        method: "POST",
        body: input,
      })
      return data.category
    },

    async updateCategory(id: string, input: CategoryUpdateInput): Promise<void> {
      await requestJson<{ ok: boolean }>(`/api/admin/menu/categories/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: input,
      })
    },

    async deleteCategory(id: string): Promise<void> {
      await requestJson<{ ok: boolean }>(`/api/admin/menu/categories/${encodeURIComponent(id)}`, {
        method: "DELETE",
      })
    },

    async createMenuItem(input: MenuItemInput): Promise<MenuItem> {
      const data = await requestJson<{ item: MenuItem }>("/api/admin/menu/items", {
        method: "POST",
        body: input,
      })
      return data.item
    },

    async updateMenuItem(id: string, input: MenuItemInput): Promise<MenuItem> {
      const data = await requestJson<{ item: MenuItem }>(
        `/api/admin/menu/items/${encodeURIComponent(id)}`,
        { method: "PATCH", body: input }
      )
      return data.item
    },

    async deleteMenuItem(id: string): Promise<void> {
      await requestJson<{ ok: boolean }>(`/api/admin/menu/items/${encodeURIComponent(id)}`, {
        method: "DELETE",
      })
    },

    async getModifierGroups(): Promise<MenuModifierGroup[]> {
      const data = await requestJson<{ modifierGroups: MenuModifierGroup[] }>(
        "/api/admin/menu/modifiers"
      )
      return data.modifierGroups
    },

    async createModifierGroup(input: ModifierGroupInput): Promise<MenuModifierGroup> {
      const data = await requestJson<{ modifierGroup: MenuModifierGroup }>(
        "/api/admin/menu/modifiers",
        { method: "POST", body: input }
      )
      return data.modifierGroup
    },

    async updateModifierGroup(
      groupId: string,
      input: ModifierGroupInput
    ): Promise<MenuModifierGroup> {
      const data = await requestJson<{ modifierGroup: MenuModifierGroup }>(
        `/api/admin/menu/modifiers/${encodeURIComponent(groupId)}`,
        { method: "PATCH", body: input }
      )
      return data.modifierGroup
    },

    async setItemModifierGroups(itemId: string, groupIds: string[]): Promise<void> {
      await requestJson<{ ok: boolean }>(
        `/api/admin/menu/items/${encodeURIComponent(itemId)}/links`,
        { method: "PUT", body: { modifierGroupIds: groupIds } }
      )
    },

    async setItemCategories(itemId: string, categoryIds: string[]): Promise<void> {
      await requestJson<{ ok: boolean }>(
        `/api/admin/menu/items/${encodeURIComponent(itemId)}/links`,
        { method: "PUT", body: { categoryIds } }
      )
    },

    async setItemSizes(itemId: string, sizes: MenuItemSizeInput[]): Promise<void> {
      await requestJson<{ ok: boolean }>(
        `/api/admin/menu/items/${encodeURIComponent(itemId)}/links`,
        { method: "PUT", body: { sizes } }
      )
    },

    async uploadMenuItemImage(file: File): Promise<string> {
      const formData = new FormData()
      formData.append("file", file)
      const data = await requestJson<{ url: string }>("/api/admin/menu/upload", {
        method: "POST",
        formData,
      })
      return data.url
    },

    // Deepened single-PUT link commit: saves item + uploads optional image, then
    // commits categories, modifierGroups, and sizes in ONE PUT (2 HTTP trips instead of 5).
    async saveMenuItem(input: SaveMenuItemInput): Promise<MenuItem> {
      const itemInput: MenuItemInput = input.imageFile
        ? { ...input.item, imageUrl: await adapter.uploadMenuItemImage(input.imageFile) }
        : input.item
      const saved = input.editingId
        ? await adapter.updateMenuItem(input.editingId, itemInput)
        : await adapter.createMenuItem(itemInput)
      const linksRes = await requestJson<{ ok: boolean; item?: MenuItem | null }>(
        `/api/admin/menu/items/${encodeURIComponent(saved.id)}/links`,
        {
          method: "PUT",
          body: {
            categoryIds: itemInput.categoryIds,
            modifierGroupIds: input.extraGroupIds,
            sizes: input.sizes,
          },
        }
      )
      return linksRes.item ?? saved
    },
  }

  return adapter
}
