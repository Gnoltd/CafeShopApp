
export type TableOccupancyStatus = "available" | "occupied" | "cleaning"

export type TableRecord = {
  id: string
  number: string
  // Absent from the general/Realtime table list (lib/supabase/tables-data.ts's
  // TABLE_SELECT_SAFE excludes it) -- only get_table_by_qr_token (guest scan
  // lookup) and get_tables_admin (Admin Tables Management's QR display) ever
  // populate it; anon/authenticated have no direct column-level SELECT on
  // tables.qr_code_token at all as of migration 0046/0047.
  qrToken?: string
  locationVi: string
  locationEn: string
  status: TableOccupancyStatus
  cleaningNotifiedAt: string | null
  scanCount: number
}

export type TableInput = {
  number: string
  locationVi: string
  locationEn: string
}

export type TableRow = {
  id: string
  table_number: string
  qr_code_token?: string
  location_vi: string
  location_en: string
  status: TableOccupancyStatus
  cleaning_notified_at: string | null
  scan_count: number
}

export function mapTableRow(row: TableRow): TableRecord {
  return {
    id: row.id,
    number: row.table_number,
    qrToken: row.qr_code_token,
    locationVi: row.location_vi,
    locationEn: row.location_en,
    status: row.status,
    cleaningNotifiedAt: row.cleaning_notified_at,
    scanCount: row.scan_count,
  }
}

