import { describe, expect, it } from 'vitest'
import {
  buildLabelPayload,
  buildLabelUnique,
  buildPrintPlan,
  formatExcelLabelTimestamp,
  formatMonthLabel,
  generateLabelUnique,
  normalizeCompCode,
  validatePrintItem,
} from '../lib/label'
import { parseScan } from '../lib/parser'

describe('canonical label helpers', () => {
  it('normalises comp codes to the rightmost six characters', () => {
    expect(normalizeCompCode('workstation-1')).toBe('TION-1')
    expect(normalizeCompCode('NER-WH')).toBe('NER-WH')
    expect(normalizeCompCode('abc')).toBe('000ABC')
    expect(normalizeCompCode('---')).toBeNull()
  })

  it('matches the Excel/VBA unique timestamp formula with centisecond precision', () => {
    const date = new Date(2026, 10, 3, 0, 33, 37, 50)
    expect(formatExcelLabelTimestamp(date)).toBe('26110300333705')
    expect(buildLabelUnique('NER-WH', date)).toBe('NER-WH26110300333705')
    expect(buildLabelUnique('NER-WH', new Date(2026, 10, 3, 0, 33, 37, 996))).toBe(
      'NER-WH26110300333800'
    )
  })

  it('formats the label month', () => {
    expect(formatMonthLabel(new Date(2026, 10, 30))).toBe('Nov-26')
  })
})

describe('print plan (1 printed label = 1 unique QR Code)', () => {
  it('generates a different uniqueCode and QR payload for every copy', () => {
    const rows = buildPrintPlan([
      { part: 'JNJ62-4B10', qty: 400, copies: 3, mode: 'Normal' },
      { part: 'JRY61-MA10', qty: 120, copies: 2, mode: 'RE' },
    ])

    expect(rows).toHaveLength(5)
    expect(new Set(rows.map((row) => row.uniqueCode)).size).toBe(5)
    expect(new Set(rows.map((row) => row.payload)).size).toBe(5)
    expect(rows.every((row) => row.payload === `${row.part}.${row.qty}.${row.uniqueCode}`)).toBe(
      true
    )
    expect(rows.map((row) => row.copyIndex)).toEqual([1, 2, 3, 1, 2])
  })

  it('never reuses a unique code passed in as already existing', () => {
    const existing = new Set([generateLabelUnique()])
    const rows = buildPrintPlan(
      [{ part: 'JNJ62-4B10', qty: 400, copies: 4, mode: 'Normal' }],
      existing
    )

    expect(rows.every((row) => !existing.has(row.uniqueCode))).toBe(true)
    expect(new Set(rows.map((row) => row.uniqueCode)).size).toBe(4)
  })

  it('uses the account comp code as the unique prefix for print plans', () => {
    const date = new Date(2026, 10, 3, 0, 33, 37, 50)
    const rows = buildPrintPlan(
      [{ part: 'JNJ62-4B10', qty: 400, copies: 2, mode: 'Normal' }],
      new Set(),
      'NER-WH'
    )

    expect(rows.every((row) => row.uniqueCode.startsWith('NER-WH'))).toBe(true)
    expect(rows.every((row) => row.uniqueCode.length === 20)).toBe(true)
    expect(buildLabelUnique('NER-WH', date)).toBe('NER-WH26110300333705')
  })

  it('generates 20-character unique codes with no dots or spaces', () => {
    const codes = new Set<string>()
    for (let index = 0; index < 250; index += 1) {
      const code = generateLabelUnique(codes, new Date(2026, 10, 3, 0, 33, 37, 50), 'NER-WH')
      expect(code).toMatch(/^[A-Z0-9-]{20}$/)
      expect(code).not.toMatch(/[.\s]/)
      expect(code.startsWith('NER-WH2611030033')).toBe(true)
      codes.add(code)
    }
    expect(codes.size).toBe(250)
  })

  it('appends manual MMYY to the printed name and payload when needsMd is set', () => {
    const payload = buildLabelPayload(
      { part: 'HCK68-4B10', qty: 500, needsMd: true, mdCode: '1026' },
      'ABC123'
    )
    expect(payload).toBe('HCK68-4B10 1026.500.ABC123')

    const rows = buildPrintPlan([
      { part: 'HCK68-4B10', qty: 500, copies: 1, mode: 'Normal', needsMd: true, mdCode: '1026' },
    ])
    const row = rows[0]
    expect(row.printName).toBe('HCK68-4B10 1026')
    expect(row.payload).toBe(`HCK68-4B10 1026.500.${row.uniqueCode}`)
  })

  it('does not auto-append MMYY when mdCode is omitted', () => {
    const rows = buildPrintPlan([
      { part: 'HCK68-4B10', qty: 500, copies: 1, mode: 'Normal', needsMd: true },
    ])
    expect(rows[0].printName).toBe('HCK68-4B10')
  })

  it('does not append a second MMYY tag to an already dated part', () => {
    const rows = buildPrintPlan([
      { part: 'HCK68-4B10 1026', qty: 500, copies: 1, mode: 'Normal', needsMd: true, mdCode: '1126' },
    ])
    expect(rows[0].printName).toBe('HCK68-4B10 1026')
  })

  it('keeps PART.QTY.UNIQUE payloads compatible with the scanner parser', () => {
    const uniqueCode = generateLabelUnique()
    const payload = buildLabelPayload({ part: 'JNJ62-4B10', qty: 400 }, uniqueCode)
    const parsed = parseScan(payload)

    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.value.item_name).toBe('JNJ62-4B10')
    expect(parsed.value.qty).toBe(400)
    expect(parsed.value.parse_version).toBe('legacy')
    expect(parsed.value.unique_id).toBe(uniqueCode)
  })
})

describe('print validation', () => {
  const master = [{ part: 'JNJ62-4B10' }]
  const base = { part: 'JNJ62-4B10', qty: 400, copies: 1, mode: 'Normal' as const }

  it('accepts valid Normal and RE master items', () => {
    expect(validatePrintItem(base, master)).toBeNull()
    expect(validatePrintItem({ ...base, mode: 'RE' }, master)).toBeNull()
    expect(validatePrintItem({ ...base, needsMd: true, mdCode: '1026' }, master)).toBeNull()
  })

  it('rejects parts outside the master', () => {
    expect(validatePrintItem({ ...base, part: 'UNKNOWN' }, master)).toContain('parts_master')
  })

  it.each([
    [{ ...base, qty: 0 }, 'Qty'],
    [{ ...base, copies: 0 }, 'Copies'],
    [{ ...base, needsMd: true, mdCode: '' }, 'Label MD'],
    [{ ...base, needsMd: true, mdCode: '1326' }, 'MMYY'],
  ])('rejects invalid print input', (item, expected) => {
    expect(validatePrintItem(item, master)).toContain(expected)
  })
})
