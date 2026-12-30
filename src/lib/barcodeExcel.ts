import * as XLSX from 'xlsx'
import type { BarcodeDataInput } from './api'
import {
  BARCODE_EXCEL_EXTENSIONS,
  MAX_BARCODE_EXCEL_BYTES,
  validateExcelFile,
} from './excelValidation'

export interface ParsedBarcodeData {
  rows: BarcodeDataInput[]
  errors: string[]
  totalRows: number
}

const PART_KEYS = ['part number', 'part', 'part no', 'partnumber', 'partno']
const DESCRIPTION_KEYS = ['description', 'desc', 'item description', 'keterangan']
const QTY_KEYS = ['quantity', 'qty', 'default qty', 'default quantity']

function normalizeKey(key: string): string {
  return key
    .trim()
    .toLowerCase()
    .replace(/[_#]/g, ' ')
    .replace(/\s+/g, ' ')
}

function pick(row: Record<string, unknown>, aliases: string[]): unknown {
  for (const [key, value] of Object.entries(row)) {
    if (aliases.includes(normalizeKey(key))) return value
  }
  return undefined
}

export function downloadBarcodeTemplate(): void {
  const worksheet = XLSX.utils.aoa_to_sheet([
    ['Part Number', 'Description', 'Quantity'],
  ])
  worksheet['!cols'] = [{ wch: 24 }, { wch: 44 }, { wch: 12 }]
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Barcode Data')
  XLSX.writeFile(workbook, 'barcode-data-template.xlsx')
}

export async function parseBarcodeWorkbook(file: File): Promise<ParsedBarcodeData> {
  validateExcelFile(file, {
    maxBytes: MAX_BARCODE_EXCEL_BYTES,
    allowedExtensions: BARCODE_EXCEL_EXTENSIONS,
  })
  const buffer = await file.arrayBuffer()
  const workbook = XLSX.read(buffer, { type: 'array' })
  const sheetName = workbook.SheetNames[0]
  if (!sheetName) {
    return { rows: [], errors: ['The Excel file has no sheets.'], totalRows: 0 }
  }

  const rawRows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], {
    defval: '',
    raw: false,
  }) as Record<string, unknown>[]

  const byPart = new Map<string, BarcodeDataInput>()
  const errors: string[] = []

  rawRows.forEach((raw, index) => {
    const excelRow = index + 2
    const partRaw = pick(raw, PART_KEYS)
    const part = String(partRaw ?? '').trim().toUpperCase()

    if (!part) {
      if (Object.values(raw).some((value) => String(value ?? '').trim() !== '')) {
        errors.push(`Row ${excelRow}: missing Part Number`)
      }
      return
    }

    const qtyRaw = String(pick(raw, QTY_KEYS) ?? '').replace(/,/g, '').trim()
    const qty = Number(qtyRaw)
    if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty <= 0) {
      errors.push(`Row ${excelRow}: Quantity for ${part} must be a whole number greater than zero`)
      return
    }

    const descriptionRaw = String(pick(raw, DESCRIPTION_KEYS) ?? '').trim()
    byPart.set(part, {
      part,
      description: descriptionRaw || null,
      qty,
    })
  })

  return { rows: [...byPart.values()], errors, totalRows: rawRows.length }
}
