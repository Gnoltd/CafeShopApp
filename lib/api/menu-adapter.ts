import {
  saveMenuItemWithPort,
  type CategoryInput,
  type CategoryUpdateInput,
  type MenuCategory,
  type MenuItem,
  type MenuItemInput,
  type MenuItemSizeInput,
  type MenuModifierGroup,
  type MenuPort,
  type ModifierGroupInput,
} from "@/lib/supabase/menu-data"

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let message = `Request failed (${response.status})`
    try {
      const err = (await response.json()) as { error?: string }
      if (err?.error) message = err.error
    } catch {
      // ignore non-JSON body
    }
    throw new Error(message)
  }
  return (await response.json()) as T
}

export function createApiMenuAdapter(): MenuPort {
  const adapter: MenuPort = {
    async getCategories(): Promise<MenuCategory[]> {
      const data = await readJson<{ categories: MenuCategory[] }>(
        await fetch("/api/admin/menu/categories", { credentials: "same-origin" })
      )
      return data.categories
    },

    async getMenuItems(): Promise<MenuItem[]> {
      const data = await readJson<{ items: MenuItem[] }>(
        await fetch("/api/admin/menu/items", { credentials: "same-origin" })
      )
      return data.items
    },

    async getMenuItemById(id: string): Promise<MenuItem | null> {
      const response = await fetch(`/api/admin/menu/items/${encodeURIComponent(id)}`, {
        credentials: "same-origin",
      })
      if (response.status === 404) return null
      const data = await readJson<{ item: MenuItem | null }>(response)
      return data.item
    },

    async createCategory(input: CategoryInput): Promise<MenuCategory> {
      const data = await readJson<{ category: MenuCategory }>(
        await fetch("/api/admin/menu/categories", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(input),
        })
      )
      return data.category
    },

    async updateCategory(id: string, input: CategoryUpdateInput): Promise<void> {
      await readJson<{ ok: boolean }>(
        await fetch(`/api/admin/menu/categories/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(input),
        })
      )
    },

    async deleteCategory(id: string): Promise<void> {
      await readJson<{ ok: boolean }>(
        await fetch(`/api/admin/menu/categories/${encodeURIComponent(id)}`, {
          method: "DELETE",
          credentials: "same-origin",
        })
      )
    },

    async createMenuItem(input: MenuItemInput): Promise<MenuItem> {
      const data = await readJson<{ item: MenuItem }>(
        await fetch("/api/admin/menu/items", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(input),
        })
      )
      return data.item
    },

    async updateMenuItem(id: string, input: MenuItemInput): Promise<MenuItem> {
      const data = await readJson<{ item: MenuItem }>(
        await fetch(`/api/admin/menu/items/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(input),
        })
      )
      return data.item
    },

    async deleteMenuItem(id: string): Promise<void> {
      await readJson<{ ok: boolean }>(
        await fetch(`/api/admin/menu/items/${encodeURIComponent(id)}`, {
          method: "DELETE",
          credentials: "same-origin",
        })
      )
    },

    async getModifierGroups(): Promise<MenuModifierGroup[]> {
      const data = await readJson<{ modifierGroups: MenuModifierGroup[] }>(
        await fetch("/api/admin/menu/modifiers", { credentials: "same-origin" })
      )
      return data.modifierGroups
    },

    async createModifierGroup(input: ModifierGroupInput): Promise<MenuModifierGroup> {
      const data = await readJson<{ modifierGroup: MenuModifierGroup }>(
        await fetch("/api/admin/menu/modifiers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(input),
        })
      )
      return data.modifierGroup
    },

    async updateModifierGroup(groupId: string, input: ModifierGroupInput): Promise<MenuModifierGroup> {
      const data = await readJson<{ modifierGroup: MenuModifierGroup }>(
        await fetch(`/api/admin/menu/modifiers/${encodeURIComponent(groupId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(input),
        })
      )
      return data.modifierGroup
    },

    async setItemModifierGroups(itemId: string, groupIds: string[]): Promise<void> {
      await readJson<{ ok: boolean }>(
        await fetch(`/api/admin/menu/items/${encodeURIComponent(itemId)}/links`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ modifierGroupIds: groupIds }),
        })
      )
    },

    async setItemCategories(itemId: string, categoryIds: string[]): Promise<void> {
      await readJson<{ ok: boolean }>(
        await fetch(`/api/admin/menu/items/${encodeURIComponent(itemId)}/links`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ categoryIds }),
        })
      )
    },

    async setItemSizes(itemId: string, sizes: MenuItemSizeInput[]): Promise<void> {
      await readJson<{ ok: boolean }>(
        await fetch(`/api/admin/menu/items/${encodeURIComponent(itemId)}/links`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ sizes }),
        })
      )
    },

    async uploadMenuItemImage(file: File): Promise<string> {
      const formData = new FormData()
      formData.append("file", file)
      const data = await readJson<{ url: string }>(
        await fetch("/api/admin/menu/upload", {
          method: "POST",
          credentials: "same-origin",
          body: formData,
        })
      )
      return data.url
    },

    saveMenuItem: (input) => saveMenuItemWithPort(adapter, input),
  }

  return adapter
}
