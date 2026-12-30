export const MAX_BARCODE_EXCEL_BYTES = 5 * 1024 * 1024 // 5 MB
export const MAX_VALIDATION_EXCEL_BYTES = 20 * 1024 * 1024 // 20 MB

export const BARCODE_EXCEL_EXTENSIONS = ['.xlsx', '.xls', '.csv'] as const
export const WORKBOOK_EXCEL_EXTENSIONS = ['.xlsx', '.xlsm', '.xls'] as const

const ALLOWED_MIME_TYPES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/vnd.ms-excel.sheet.macroenabled.12',
  'text/csv',
  'application/csv',
  'text/plain',
  'application/octet-stream',
])

const CSV_ONLY_MIME_TYPES = new Set(['text/csv', 'application/csv', 'text/plain'])

export interface ExcelValidationOptions {
  maxBytes?: number
  allowedExtensions?: readonly string[]
}

export function validateExcelFile(file: File, options: ExcelValidationOptions = {}): void {
  const maxBytes = options.maxBytes ?? MAX_BARCODE_EXCEL_BYTES
  const allowedExtensions = options.allowedExtensions ?? BARCODE_EXCEL_EXTENSIONS

  if (file.size <= 0) {
    throw new Error('File kosong.')
  }

  if (file.size > maxBytes) {
    const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10
    throw new Error(`Ukuran file melebihi batas maksimal ${maxMb} MB.`)
  }

  const lastDot = file.name.lastIndexOf('.')
  const ext = lastDot >= 0 ? file.name.slice(lastDot).toLowerCase() : ''
  if (!allowedExtensions.includes(ext)) {
    throw new Error(
      `Tipe file tidak didukung (${ext || 'tanpa ekstensi'}). Gunakan: ${allowedExtensions.join(', ')}.`
    )
  }

  const mime = file.type.trim().toLowerCase()
  if (mime) {
    if (!ALLOWED_MIME_TYPES.has(mime)) {
      throw new Error(`MIME type file tidak valid (${mime}).`)
    }
    if (CSV_ONLY_MIME_TYPES.has(mime) && !allowedExtensions.includes('.csv')) {
      throw new Error(`MIME type file (${mime}) tidak sesuai untuk ${allowedExtensions.join(', ')}.`)
    }
  }
}

