import { describe, expect, it } from 'vitest'
import {
  BARCODE_EXCEL_EXTENSIONS,
  MAX_BARCODE_EXCEL_BYTES,
  WORKBOOK_EXCEL_EXTENSIONS,
  validateExcelFile,
} from '../lib/excelValidation'

function makeFile(name: string, size: number, type = ''): File {
  const bytes = new Uint8Array(Math.max(size, 0))
  return new File([bytes], name, { type })
}

describe('validateExcelFile', () => {
  it('accepts valid spreadsheet extensions and MIME types', () => {
    expect(() =>
      validateExcelFile(
        makeFile(
          'parts.xlsx',
          1024,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        )
      )
    ).not.toThrow()

    expect(() =>
      validateExcelFile(makeFile('parts.xls', 1024, 'application/vnd.ms-excel'))
    ).not.toThrow()

    expect(() => validateExcelFile(makeFile('parts.csv', 256, 'text/csv'))).not.toThrow()

    expect(() =>
      validateExcelFile(
        makeFile('tag.xlsm', 512, 'application/vnd.ms-excel.sheet.macroenabled.12'),
        { allowedExtensions: WORKBOOK_EXCEL_EXTENSIONS }
      )
    ).not.toThrow()

    expect(() =>
      validateExcelFile(makeFile('empty-mime.xlsx', 512, ''), {
        allowedExtensions: BARCODE_EXCEL_EXTENSIONS,
      })
    ).not.toThrow()
  })

  it('rejects empty files', () => {
    expect(() => validateExcelFile(makeFile('parts.xlsx', 0))).toThrow('File kosong.')
  })

  it('rejects files exceeding maxBytes', () => {
    expect(() =>
      validateExcelFile(makeFile('big.xlsx', MAX_BARCODE_EXCEL_BYTES + 1), {
        maxBytes: MAX_BARCODE_EXCEL_BYTES,
      })
    ).toThrow(/melebihi batas maksimal 5 MB/)
  })

  it('rejects unsupported extensions', () => {
    expect(() => validateExcelFile(makeFile('malware.exe', 128))).toThrow(/Tipe file tidak didukung/)
    expect(() => validateExcelFile(makeFile('page.html', 128))).toThrow(/Tipe file tidak didukung/)
    expect(() => validateExcelFile(makeFile('noext', 128))).toThrow(/Tipe file tidak didukung/)
    expect(() =>
      validateExcelFile(makeFile('data.csv', 128, 'text/csv'), {
        allowedExtensions: WORKBOOK_EXCEL_EXTENSIONS,
      })
    ).toThrow(/Tipe file tidak didukung/)
  })

  it('rejects disallowed or mismatched MIME types', () => {
    expect(() => validateExcelFile(makeFile('fake.xlsx', 128, 'text/html'))).toThrow(
      /MIME type file tidak valid/
    )
    expect(() => validateExcelFile(makeFile('fake.xlsx', 128, 'image/png'))).toThrow(
      /MIME type file tidak valid/
    )
    expect(() =>
      validateExcelFile(makeFile('fake.xlsx', 128, 'text/plain'), {
        allowedExtensions: WORKBOOK_EXCEL_EXTENSIONS,
      })
    ).toThrow(/tidak sesuai/)
  })
})

