import { describe, it, expect } from 'vitest'

import {
  formatMdDate,
  formatMdMonth,
  formatMmyy,
  getEntryAlertLevel,
  getInspectionCategoryFromMd,
  getItemAlertLevel,
  getMdAlertLevel,
  getMdAlertLevelFromTokens,
  getMdDate,
  getMdExpiryDate,
  getMdToken,
  getMdUsableUntilDate,
  getPivotAlertLevel,
  isExpired,
  isManualItem,
  parseMdTag,
  withMdSuffix,
  type MdItemLike,
} from '../lib/md'
import { formatExportTime, mapExportRow } from '../lib/api'

function item(overrides: Partial<MdItemLike> = {}): MdItemLike {
  return {
    item_name: 'JJN62-4B10',
    unique_id: 'NER-WH26102300280084',
    is_manual: false,
    md_date: null,
    ...overrides,
  }
}

const dec10 = new Date(2026, 11, 10, 9, 0, 0)

describe('parseMdTag', () => {
  it('parses a trailing MMYY manufacture tag into the first day of that month', () => {
    expect(parseMdTag('JJN62-4B10 1026')).toEqual(new Date(2026, 9, 1))
    expect(parseMdTag('1026')).toEqual(new Date(2026, 9, 1))
  })

  it('returns null when no MMYY suffix exists or month is invalid', () => {
    expect(parseMdTag('JJN62-4B10')).toBeNull()
    expect(parseMdTag('ITEM 1326')).toBeNull()
    expect(parseMdTag('ITEM 0026')).toBeNull()
    expect(parseMdTag('HXH20-1026')).toBeNull()
  })
})

describe('getMdDate', () => {
  it('prefers an explicit md_date over the MMYY suffix', () => {
    const result = getMdDate(
      item({ item_name: 'ITEM 1026', md_date: '2026-08-15' }),
      dec10
    )
    expect(result).toEqual(new Date(2026, 7, 15))
  })

  it('falls back to the MMYY suffix when md_date is null', () => {
    expect(getMdDate(item({ item_name: 'ITEM 1026' }), dec10)).toEqual(
      new Date(2026, 9, 1)
    )
  })
})

describe('getMdExpiryDate & getMdUsableUntilDate', () => {
  it('expires 3 months after the MD manufacture month (e.g. 1026 usable through 12/2026)', () => {
    const sample = item({ item_name: 'JJN62-4B10 1026' })
    expect(getMdExpiryDate(sample)).toEqual(new Date(2027, 0, 1))
    expect(getMdUsableUntilDate(sample)).toEqual(new Date(2026, 11, 31))
  })
})

describe('isExpired', () => {
  it('keeps item 1026 usable throughout December 2026 and expires starting Jan 2027', () => {
    const tag1026 = item({ item_name: 'JJN62-4B10 1026' })
    expect(isExpired(tag1026, new Date(2026, 9, 1))).toBe(false)
    expect(isExpired(tag1026, dec10)).toBe(false)
    expect(isExpired(tag1026, new Date(2026, 11, 31))).toBe(false)
    expect(isExpired(tag1026, new Date(2027, 0, 1))).toBe(true)
  })

  it('flags item 0926 as usable in Nov 2026 and expired starting Dec 2026', () => {
    const tag0926 = item({ item_name: 'JJN62-4B10 0926' })
    expect(isExpired(tag0926, new Date(2026, 10, 30))).toBe(false)
    expect(isExpired(tag0926, new Date(2026, 11, 1))).toBe(true)
    expect(isExpired(tag0926, dec10)).toBe(true)
  })

  it('applies the 3-month manufacture-date rule to explicit md_date values', () => {
    expect(isExpired(item({ md_date: '2026-09-15' }), new Date(2026, 10, 30))).toBe(false)
    expect(isExpired(item({ md_date: '2026-09-15' }), dec10)).toBe(true)
    expect(isExpired(item({ md_date: '2026-10-15' }), dec10)).toBe(false)
  })

  it('keeps items without any MD safe', () => {
    expect(isExpired(item(), dec10)).toBe(false)
  })
})

describe('alert levels', () => {
  const oct1 = new Date(2026, 9, 1)
  const oct31 = new Date(2026, 9, 31)
  const nov1 = new Date(2026, 10, 1)
  const dec31 = new Date(2026, 11, 31)
  const jan1 = new Date(2027, 0, 1)

  it('marks MD 1026 yellow from November through December and red starting January', () => {
    const tag1026 = item({ item_name: 'JJN62-4B10 1026' })
    expect(getMdAlertLevel(tag1026, oct1)).toBe('safe')
    expect(getMdAlertLevel(tag1026, oct31)).toBe('safe')
    expect(getMdAlertLevel(tag1026, nov1)).toBe('warning')
    expect(getMdAlertLevel(tag1026, dec31)).toBe('warning')
    expect(getMdAlertLevel(tag1026, jan1)).toBe('danger')
  })

  it('marks non-MD entries yellow at 2 months and red at 3 months', () => {
    const entered = new Date(2026, 7, 1)
    expect(getEntryAlertLevel(entered, new Date(2026, 8, 30))).toBe('safe')
    expect(getEntryAlertLevel(entered, oct1)).toBe('warning')
    expect(getEntryAlertLevel(entered, oct31)).toBe('warning')
    expect(getEntryAlertLevel(entered, nov1)).toBe('danger')
  })

  it('uses MD only for MD items and entry age for non-MD items', () => {
    const tag1026 = item({ item_name: 'JJN62-4B10 1026' })
    const tag0926 = item({ item_name: 'JJN62-4B10 0926' })
    expect(getItemAlertLevel(tag1026, new Date(2026, 0, 1), oct1)).toBe('safe')
    expect(getItemAlertLevel(tag0926, dec31, dec31)).toBe('danger')
    expect(getItemAlertLevel(item(), new Date(2026, 7, 1), nov1)).toBe('danger')
  })

  it('aggregates multiple MD tokens and mixed MD/non-MD groups by worst status', () => {
    expect(getMdAlertLevelFromTokens('1026, 0926', dec31)).toBe('danger')
    expect(getPivotAlertLevel('1026', null, dec31)).toBe('warning')
    expect(getPivotAlertLevel('1026', new Date(2026, 7, 1), dec31)).toBe('danger')
    expect(getPivotAlertLevel('', new Date(2026, 7, 1), nov1)).toBe('danger')
  })

  it('classifies only red items for Inspection and separates MD from non-MD', () => {
    expect(getInspectionCategoryFromMd('0926', dec31, dec31)).toBe('md_expired')
    expect(getInspectionCategoryFromMd('1026', oct1, dec31)).toBeNull()
    expect(getInspectionCategoryFromMd('1026', new Date(2026, 0, 1), dec31)).toBeNull()
    expect(getInspectionCategoryFromMd('', new Date(2026, 7, 1), nov1)).toBe('non_md_old')
    expect(getInspectionCategoryFromMd('', new Date(2026, 7, 1), oct31)).toBeNull()
  })
})

describe('isManualItem', () => {
  it('detects the explicit manual flag', () => {
    expect(isManualItem(item({ is_manual: true }))).toBe(true)
  })

  it('does not treat scanned canonical items with null unique_id as manual', () => {
    expect(isManualItem(item({ unique_id: null, is_manual: false }))).toBe(false)
  })

  it('detects legacy missing unique_id when is_manual flag is omitted', () => {
    expect(
      isManualItem({ item_name: 'JJN62-4B10', unique_id: null, md_date: null })
    ).toBe(true)
  })

  it('still recognises legacy manual prefixes', () => {
    expect(isManualItem(item({ unique_id: 'MANUAL-123' }))).toBe(true)
    expect(isManualItem(item({ unique_id: '-VACUM-1' }))).toBe(true)
    expect(isManualItem(item({ item_name: 'ITEM manual' }))).toBe(true)
  })

  it('does not flag normal scanned items', () => {
    expect(isManualItem(item())).toBe(false)
  })
})

describe('formatMdDate & formatMdMonth', () => {
  it('formats with year by default', () => {
    expect(formatMdDate(new Date(2026, 0, 5))).toBe('05/01/2026')
  })

  it('can format without year', () => {
    expect(formatMdDate(new Date(2026, 0, 5), false)).toBe('05/01')
  })

  it('formats manufacture month as MM/YYYY', () => {
    expect(formatMdMonth(new Date(2026, 9, 1))).toBe('10/2026')
    expect(formatMdMonth(null)).toBe('-')
  })

  it('returns a dash for missing dates', () => {
    expect(formatMdDate(null)).toBe('-')
  })
})

describe('getMdToken', () => {
  it('extracts exact 4 trailing MMYY digits from item_name', () => {
    expect(getMdToken(item({ item_name: 'HXH20-4B12 1026' }))).toBe('1026')
  })

  it('extracts 4 digits when item_name is only 4 MMYY digits', () => {
    expect(getMdToken(item({ item_name: '1026' }))).toBe('1026')
  })

  it('treats fewer/more than 4 trailing digits, hyphenated numbers, or invalid months as null', () => {
    expect(getMdToken(item({ item_name: 'HXH20-4B12 110' }))).toBeNull()
    expect(getMdToken(item({ item_name: 'HXH20-4B12 10265' }))).toBeNull()
    expect(getMdToken(item({ item_name: 'HXH20-1026' }))).toBeNull()
    expect(getMdToken(item({ item_name: 'HXH20-4B12 1326' }))).toBeNull()
  })

  it('falls back to MMYY from md_date for manual items', () => {
    expect(
      getMdToken(
        item({
          item_name: 'Label Polos',
          unique_id: null,
          is_manual: true,
          md_date: '2026-10-03',
        })
      )
    ).toBe('1026')
  })

  it('returns null when both trailing 4 digits and md_date are missing', () => {
    expect(
      getMdToken(
        item({
          item_name: 'Label Polos',
          unique_id: null,
          is_manual: true,
          md_date: null,
        })
      )
    ).toBeNull()
  })
})

describe('formatMmyy & withMdSuffix', () => {
  const nov15 = new Date(2026, 10, 15)

  it('formats a date as MMYY', () => {
    expect(formatMmyy(nov15)).toBe('1126')
    expect(formatMmyy(new Date(2026, 0, 1))).toBe('0126')
  })

  it('appends manual MMYY only when needsMd is true and a valid MMYY code is provided', () => {
    expect(withMdSuffix('HCK68-4B10', true, '1026')).toBe('HCK68-4B10 1026')
    expect(withMdSuffix('HCK68-4B10', true, '')).toBe('HCK68-4B10')
    expect(withMdSuffix('HCK68-4B10', true, null)).toBe('HCK68-4B10')
    expect(withMdSuffix('HCK68-4B10', false, '1026')).toBe('HCK68-4B10')
  })

  it('does not append a second MMYY tag', () => {
    expect(withMdSuffix('HCK68-4B10 1026', true, '1126')).toBe('HCK68-4B10 1026')
  })
})

describe('formatExportTime', () => {
  it('formats timestamps as hh:mm:ss AM/PM | dd-Mon-yy', () => {
    const sample = new Date(2026, 10, 16, 23, 16, 51)
    expect(formatExportTime(sample)).toBe('11:16:51 PM | 16-Nov-26')

    const morning = new Date(2026, 0, 5, 9, 4, 3)
    expect(formatExportTime(morning)).toBe('09:04:03 AM | 05-Jan-26')
  })
})

describe('mapExportRow', () => {
  const sampleDate = new Date(2026, 10, 16, 23, 16, 51).toISOString()

  it('maps all 10 columns in Excel order with Expired status when 3 months have elapsed', () => {
    const mapped = mapExportRow(
      {
        item_name: 'HXH20-4B12 0926',
        qty: 500,
        unique_id: 'NER-001',
        locators: { code: 'B2-01' },
        created_at: sampleDate,
        keterangan: 'Moved from A1-01 to B2-01',
        is_manual: false,
        md_date: '2026-09-01',
        user_nik: 'MG057',
        user_name: 'Dani',
      },
      dec10
    )

    expect(Object.keys(mapped)).toEqual([
      'Part',
      'Qty',
      'Unique',
      'Locator',
      'Time',
      'Notes',
      'MD',
      'Status',
      'NIK',
      'User Name',
    ])
    expect(mapped).toEqual({
      Part: 'HXH20-4B12 0926',
      Qty: 500,
      Unique: 'NER-001',
      Locator: 'B2-01',
      Time: '11:16:51 PM | 16-Nov-26',
      Notes: 'Moved from A1-01 to B2-01',
      MD: '0926',
      Status: 'Expired',
      NIK: 'MG057',
      'User Name': 'Dani',
    })
  })

  it('maps item 1026 in Dec 2026, items without MD, and manual items without MD as Active', () => {
    const active1026 = mapExportRow(
      {
        item_name: 'HXH20-4B12 1026',
        qty: 300,
        unique_id: 'NER-003',
        locators: { code: 'C1-01' },
        created_at: sampleDate,
        keterangan: null,
        is_manual: false,
        md_date: '2026-10-01',
        user_nik: 'ST01',
        user_name: 'Budi',
      },
      dec10
    )
    expect(active1026.MD).toBe('1026')
    expect(active1026.Status).toBe('Active')

    const emptyMd = mapExportRow(
      {
        item_name: 'JJN62-4B10',
        qty: 100,
        unique_id: 'NER-002',
        locators: { code: 'A1-01' },
        created_at: sampleDate,
        keterangan: null,
        is_manual: false,
        md_date: null,
        user_nik: 'ST01',
        user_name: 'Budi',
      },
      dec10
    )
    expect(emptyMd.MD).toBe('')
    expect(emptyMd.Status).toBe('Active')
    expect(emptyMd.Notes).toBe('')

    const manualNoMd = mapExportRow(
      {
        item_name: 'Manual Item No MD',
        qty: 25,
        unique_id: null,
        locators: { code: 'A1-02' },
        created_at: sampleDate,
        keterangan: 'OUT',
        is_manual: true,
        md_date: null,
        user_nik: 'ST01',
        user_name: 'Budi',
      },
      dec10
    )
    expect(manualNoMd.MD).toBe('')
    expect(manualNoMd.Status).toBe('Active')
    expect(manualNoMd.Notes).toBe('OUT')
  })
})
