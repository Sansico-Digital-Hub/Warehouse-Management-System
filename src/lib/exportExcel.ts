import * as XLSX from 'xlsx'
import { getExportData, type ExportRow } from './api'

export function exportRowsToExcel(rows: ExportRow[], filename: string) {
  const worksheet = XLSX.utils.json_to_sheet(rows)
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Item Data')

  // Set column widths for readability (10 columns matching ExportRow)
  worksheet['!cols'] = [
    { wch: 28 }, // Part
    { wch: 8 },  // Qty
    { wch: 28 }, // Unique
    { wch: 16 }, // Locator
    { wch: 24 }, // Time
    { wch: 28 }, // Notes
    { wch: 10 }, // MD
    { wch: 12 }, // Status
    { wch: 14 }, // NIK
    { wch: 22 }, // User Name
  ]

  XLSX.writeFile(workbook, filename)
}

export interface InventoryExportRow {
  Locator: string
  Part: string
  Description: string
  Qty: number
}

export function exportInventoryToExcel(rows: InventoryExportRow[], filename: string) {
  const worksheet = XLSX.utils.json_to_sheet(rows)
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Inventory')

  worksheet['!cols'] = [
    { wch: 16 }, // Locator
    { wch: 28 }, // Part
    { wch: 36 }, // Description
    { wch: 10 }, // Qty
  ]

  XLSX.writeFile(workbook, filename)
}

export async function exportToExcel(locatorId?: string, locatorCode?: string) {
  const data = await getExportData(locatorId)

  if (data.length === 0) {
    throw new Error('No item data available to export.')
  }

  const now = new Date()
  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  const dateStr = `${yyyy}${mm}${dd}`

  const fileName = locatorCode
    ? `locator-${locatorCode}_${dateStr}.xlsx`
    : `locator-list_${dateStr}.xlsx`

  exportRowsToExcel(data, fileName)
}
