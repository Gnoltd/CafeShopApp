
export type MenuIcon = "coffee" | "cup-soda" | "cookie" | "milk"

export type MenuCategory = {
  id: string
  nameVi: string
  nameEn: string
  sortOrder: number
}

export type CategoryInput = {
  nameVi: string
  nameEn: string
  sortOrder: number
}

export type CategoryUpdateInput = {
  nameVi: string
  nameEn: string
}

export type MenuItemSize = {
  id: string
  name: string
  priceDelta: number
  sortOrder: number
}

export type MenuModifierOption = {
  id: string
  nameVi: string
  nameEn: string
  priceDelta: number
}

export type MenuModifierGroup = {
  id: string
  nameVi: string
  nameEn: string
  required: boolean
  options: MenuModifierOption[]
}

export type MenuItem = {
  id: string
  categoryIds: string[]
  nameVi: string
  nameEn: string
  descriptionVi: string
  descriptionEn: string
  basePrice: number
  icon: MenuIcon
  isAvailable: boolean
  isPopular: boolean
  imageUrl: string | null
  hasSizeOptions: boolean
  sizes: MenuItemSize[]
  modifierGroups: MenuModifierGroup[]
}

export type MenuItemSizeInput = {
  name: string
  priceDelta: number
}

export type MenuItemInput = {
  categoryIds: string[]
  nameVi: string
  nameEn: string
  descriptionVi: string
  descriptionEn: string
  basePrice: number
  icon: MenuIcon
  isAvailable: boolean
  isPopular: boolean
  imageUrl?: string | null
  hasSizeOptions: boolean
}

export type ModifierOptionInput = {
  id?: string
  nameVi: string
  nameEn: string
  priceDelta: number
}

export type ModifierGroupInput = {
  nameVi: string
  nameEn: string
  priceDelta?: number
  required?: boolean
  options?: ModifierOptionInput[]
}

export type SaveMenuItemInput = {
  editingId: string | null
  item: MenuItemInput
  extraGroupIds: string[]
  sizes: MenuItemSizeInput[]
  imageFile?: File | null
}

export const MENU_ITEM_IMAGE_MAX_BYTES = 5 * 1024 * 1024

export type MenuItemImageValidationError = "invalid_type" | "too_large"

/** Validates a candidate image file before previewing or uploading it. */
export function validateMenuItemImageFile(
  file: Pick<File, "type" | "size">
): MenuItemImageValidationError | null {
  if (!file.type.startsWith("image/")) return "invalid_type"
  if (file.size > MENU_ITEM_IMAGE_MAX_BYTES) return "too_large"
  return null
}

/** Port for menu catalog reads, admin CRUD, image storage, and unified item saves. */
export type MenuPort = {
  getCategories(): Promise<MenuCategory[]>
  getMenuItems(): Promise<MenuItem[]>
  getMenuItemById(id: string): Promise<MenuItem | null>
  createCategory(input: CategoryInput): Promise<MenuCategory>
  updateCategory(id: string, input: CategoryUpdateInput): Promise<void>
  deleteCategory(id: string): Promise<void>
  createMenuItem(input: MenuItemInput): Promise<MenuItem>
  updateMenuItem(id: string, input: MenuItemInput): Promise<MenuItem>
  deleteMenuItem(id: string): Promise<void>
  getModifierGroups(): Promise<MenuModifierGroup[]>
  createModifierGroup(input: ModifierGroupInput): Promise<MenuModifierGroup>
  updateModifierGroup(groupId: string, input: ModifierGroupInput): Promise<MenuModifierGroup>
  uploadMenuItemImage(file: File): Promise<string>
  saveMenuItem(input: SaveMenuItemInput): Promise<MenuItem>
}

