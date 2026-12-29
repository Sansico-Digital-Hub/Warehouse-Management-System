import * as XLSX from 'xlsx'
import { describe, expect, it } from 'vitest'
import type { ValidationTrxRow } from '../lib/api'
import {
  formatDdMm,
  getCurrentOperationalContext,
  getWeekEndingSaturday,
  parseTabInWorkbook,
  parseTagSheet,
  parseTagWorkbook,
  parseTallySheet,
  parseTallyWorkbook,
  runValidationIn,
  runValidationOut,
  shiftDateMinusOne,
  tallyMeta,
} from '../lib/validationEngine'

function toArrayBuffer(wb: XLSX.WorkBook): ArrayBuffer {
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer | Uint8Array
  if (out instanceof ArrayBuffer) return out
  const copy = new Uint8Array(out.byteLength)
  copy.set(out)
  return copy.buffer
}

function makeTrxRow(overrides: Partial<ValidationTrxRow> & { id: string }): ValidationTrxRow {
  return {
    part: 'PART-A',
    qty: 100,
    unique: `U-${overrides.id}`,
    locator: 'A1-01',
    sourceLocator: 'A1-01',
    occurredAt: '2026-12-23T01:00:00.000Z',
    occurredMs: new Date('2026-12-23T01:00:00.000Z').getTime(),
    timeText: '2026-12-23 08:00:00',
    shift: 1,
    eventKind: 'IN',
    keterangan: '',
    source: 'log_entry',
    ...overrides,
  }
}

describe('validationEngine helpers', () => {
  it('computes operational date & shift in WIB', () => {
    expect(getCurrentOperationalContext(new Date('2026-12-23T00:00:00Z'))).toEqual({
      date: '2026-12-23',
      shift: 1,
    })
    expect(getCurrentOperationalContext(new Date('2026-12-23T08:30:00Z'))).toEqual({
      date: '2026-12-23',
      shift: 2,
    })
    expect(getCurrentOperationalContext(new Date('2026-12-22T23:30:00Z'))).toEqual({
      date: '2026-12-22',
      shift: 3,
    })
    expect(shiftDateMinusOne('2026-12-23')).toBe('2026-12-22')
    expect(formatDdMm('2026-12-23')).toBe('2312')
    expect(getWeekEndingSaturday('2026-12-20', 1)).toBe('2026-12-19')
    expect(getWeekEndingSaturday('2026-12-20', 3)).toBe('2026-12-26')
  })

  it('parses TAB_IN workbook and skips header Part', () => {
    const wb = XLSX.utils.book_new()
    const ws = XLSX.utils.aoa_to_sheet([['Part'], [' part-x '], ['PART-Y'], ['']])
    XLSX.utils.book_append_sheet(wb, ws, 'TAB_IN')
    const parsed = parseTabInWorkbook(toArrayBuffer(wb))
    expect(parsed.count).toBe(2)
    expect(parsed.set.has('PART-X')).toBe(true)
    expect(parsed.set.has('PART-Y')).toBe(true)
  })

  it('parses ID Tag numeric sheets, shift columns, MC skip, and TAB_IN skip', () => {
    const wb = XLSX.utils.book_new()
    const rows: unknown[][] = [
      ['ITEM', 'QTY', 'KET', '', '', '', 'ITEM', 'QTY', 'KET'],
      ['PART-A', 100, '', '', '', '', 'PART-B', 50, ''],
      ['PART-MC', 100, 'MC urgent', '', '', '', '', '', ''],
      ['PART-TIN', 200, '', '', '', '', '', '', ''],
    ]
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), '2312')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Ignore']]), 'Summary')

    const parsedWb = parseTagWorkbook(toArrayBuffer(wb))
    expect(parsedWb.sheetNames).toEqual(['2312'])

    const s1 = parseTagSheet(parsedWb.wb, '2312', 1, new Set(['PART-TIN']))
    expect(s1.mc).toBe(1)
    expect(s1.tabin.map((r) => r.item)).toEqual(['PART-TIN'])
    expect(s1.rows.map((r) => [r.item, r.qty])).toEqual([['PART-A', 100]])

    const s2 = parseTagSheet(parsedWb.wb, '2312', 2, new Set())
    expect(s2.rows.map((r) => [r.item, r.qty])).toEqual([['PART-B', 50]])
  })

  it('parses Tally sheet metadata and reads Kiri before Kanan per page', () => {
    // 2026-12-26 is Saturday; SENIN offset is 5 -> 2026-12-21
    const meta = tallyMeta('SENIN PAGI 26 12 2026')
    expect(meta).toEqual({
      name: 'SENIN PAGI 26 12 2026',
      day: 'SENIN',
      shift: 1,
      weKey: '2026-12-26',
      key: '2026-12-21',
    })

    const wb = XLSX.utils.book_new()
    const aoa: unknown[][] = []
    for (let r = 0; r < 3; r++) aoa.push(new Array(20).fill(null))
    // Header row
    aoa[0][3] = 'PART NUMBER'
    aoa[0][13] = 'PART NUMBER'
    // Data row 1: Kiri (D=3, H=7, I=8, Line B=1) & Kanan (N=13, R=17, S=18, Line L=11)
    aoa[1][1] = 'L1'
    aoa[1][3] = 'PART-KIRI'
    aoa[1][7] = 100
    aoa[1][11] = 'L2'
    aoa[1][13] = 'PART-KANAN'
    aoa[1][17] = 200
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'SENIN PAGI 26 12 2026')

    const parsedWb = parseTallyWorkbook(toArrayBuffer(wb))
    const sheet = parseTallySheet(parsedWb.wb, 'SENIN PAGI 26 12 2026')
    expect(sheet.rows.map((r) => [r.blok, r.part, r.qty, r.po])).toEqual([
      ['Kiri', 'PART-KIRI', 100, 'L1'],
      ['Kanan', 'PART-KANAN', 200, 'L2'],
    ])
  })
})

describe('runValidationIn', () => {
  it('aggregates multiple scans by Part Number (ignoring MD and blank unique), tracks shortfall/excess, and excludes TAB_IN', () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['ITEM', 'QTY', 'KET'],
        ['PART-A', 500, ''],
        ['PART-B', 500, ''],
        ['PART-TIN', 200, ''],
      ]),
      '2312'
    )

    const trxRows: ValidationTrxRow[] = [
      // 5 x 100 = 500 for PART-A (including MD suffix & blank unique) -> fulfills ID Tag 500 as ok
      makeTrxRow({ id: 'a1', part: 'PART-A', qty: 100, unique: 'UA1' }),
      makeTrxRow({ id: 'a2', part: 'PART-A 1226', qty: 100, unique: 'UA2' }),
      makeTrxRow({ id: 'a3', part: 'PART-A', qty: 100, unique: '' }),
      makeTrxRow({ id: 'a4', part: 'PART-A', qty: 100, unique: 'UA4' }),
      makeTrxRow({ id: 'a5', part: 'PART-A', qty: 100, unique: 'UA5' }),
      // 3 x 100 = 300 for PART-B against ID Tag 500 -> miss with take=300, short=200
      makeTrxRow({ id: 'b1', part: 'PART-B', qty: 100, unique: 'UB1' }),
      makeTrxRow({ id: 'b2', part: 'PART-B', qty: 100, unique: 'UB2' }),
      makeTrxRow({ id: 'b3', part: 'PART-B', qty: 100, unique: 'UB3' }),
      // Extra scan not in ID Tag -> extra
      makeTrxRow({ id: 'e1', part: 'PART-EXTRA', qty: 150, unique: 'UE1' }),
      // TAB_IN scan (exception) -> ONLY in tabin, never in list or extra
      makeTrxRow({ id: 't1', part: 'PART-TIN', qty: 250, unique: 'UT1' }),
      makeTrxRow({ id: 't2', part: 'PART-TIN-ONLY', qty: 75, unique: 'UT2' }),
      // MOVE / OUT / RE -> skipped
      makeTrxRow({
        id: 'm1',
        part: 'PART-B',
        qty: 50,
        unique: 'UM1',
        eventKind: 'MOVE',
        keterangan: 'MOVE dari A1 ke B1',
      }),
      makeTrxRow({
        id: 'o1',
        part: 'PART-B',
        qty: 50,
        unique: 'UO1',
        eventKind: 'OUT',
        locator: 'OUT',
      }),
      makeTrxRow({
        id: 'r1',
        part: 'PART-B',
        qty: 50,
        unique: 'UR1',
        eventKind: 'RE',
        locator: 'RE',
      }),
    ]

    const res = runValidationIn({
      wb,
      sheetName: '2312',
      shifts: [1],
      trxRows,
      tabInSet: new Set(['PART-TIN', 'PART-TIN-ONLY']),
    })

    expect(res.list.map((r) => [r.item, r.take, r.short, r.status])).toEqual([
      ['PART-A', 500, 0, 'ok'],
      ['PART-B', 300, 200, 'miss'],
    ])
    expect(res.list[0].k).toBe('Gabungan 5 scan')
    expect(res.list[1].k).toBe('Kurang 200')
    expect(res.extra.map((r) => [r.part, r.leftQty])).toEqual([['PART-EXTRA', 150]])
    expect(res.tabin.map((r) => [r.item, r.qty, r.scanQty])).toEqual([
      ['PART-TIN', 200, 250],
      ['PART-TIN-ONLY', null, 75],
    ])
    expect(res.skip).toHaveLength(3)
  })

  it('places excess scanned qty for a fulfilled ID Tag part into extra', () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['ITEM', 'QTY', 'KET'],
        ['PART-A', 300, ''],
      ]),
      '2312'
    )

    const res = runValidationIn({
      wb,
      sheetName: '2312',
      shifts: [1],
      trxRows: [
        makeTrxRow({ id: '1', part: 'PART-A', qty: 200, unique: 'U1' }),
        makeTrxRow({ id: '2', part: 'PART-A', qty: 250, unique: 'U2' }),
      ],
      tabInSet: new Set(),
    })

    expect(res.list[0].status).toBe('ok')
    expect(res.list[0].take).toBe(300)
    expect(res.extra).toHaveLength(1)
    expect(res.extra[0].part).toBe('PART-A')
    expect(res.extra[0].leftQty).toBe(150)
    expect(res.extra[0].inTag).toBe(true)
  })
})

describe('runValidationOut', () => {
  it('applies H-1 Tally mapping, Pool OUT = max(0, OUT + THROW - RE), OUT PREPARE, and excludes IN from Shift OUT', () => {
    // Operational date: 2026-12-22 -> H-1 Tally date: 2026-12-21 (SENIN PAGI 26 12 2026)
    const wb = XLSX.utils.book_new()
    const aoa: unknown[][] = []
    for (let r = 0; r < 4; r++) aoa.push(new Array(20).fill(null))
    aoa[0][3] = 'PART NUMBER'
    aoa[1][1] = 'L1'
    aoa[1][3] = 'PART-A'
    aoa[1][7] = 10
    aoa[2][1] = 'L2'
    aoa[2][3] = 'PART-A'
    aoa[2][7] = 5
    aoa[3][1] = 'L3'
    aoa[3][3] = 'PART-TIN'
    aoa[3][7] = 50
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'SENIN PAGI 26 12 2026')
    const parsedTally = parseTallyWorkbook(toArrayBuffer(wb))

    const trxRows: ValidationTrxRow[] = [
      // Regular rack IN row -> must NOT appear in Shift OUT
      makeTrxRow({
        id: 'in-1',
        part: 'PART-A',
        qty: 99,
        unique: 'U-IN-1',
        locator: 'A1-01',
        eventKind: 'IN',
      }),
      makeTrxRow({
        id: 'out-1',
        part: 'PART-A',
        qty: 8,
        unique: 'U-OUT-1',
        locator: 'OUT',
        sourceLocator: 'A1-01',
        eventKind: 'OUT',
      }),
      makeTrxRow({
        id: 'thr-1',
        part: 'PART-A',
        qty: 4,
        unique: 'U-THR-1',
        locator: 'THROW',
        sourceLocator: 'THROW',
        eventKind: 'THROW',
        keterangan: 'THROW: damaged',
      }),
      makeTrxRow({
        id: 're-1',
        part: 'PART-A',
        qty: 2,
        unique: 'U-RE-1',
        locator: 'RE',
        eventKind: 'RE',
        keterangan: 'RE',
        source: 'labels',
      }),
      makeTrxRow({
        id: 'prep-1',
        part: 'PART-A',
        qty: 3,
        unique: 'U-PREP-1',
        locator: 'OUT PREPARE',
        eventKind: 'OUT PREPARE',
        keterangan: 'OUT PREPARE',
      }),
      makeTrxRow({
        id: 'out-b',
        part: 'PART-B',
        qty: 6,
        unique: 'U-OUT-B',
        locator: 'OUT',
        eventKind: 'OUT',
      }),
      makeTrxRow({
        id: 'out-blank-1',
        part: 'PART-C',
        qty: 4,
        unique: '',
        locator: 'OUT',
        eventKind: 'OUT',
      }),
      makeTrxRow({
        id: 'out-blank-2',
        part: 'PART-C',
        qty: 5,
        unique: '',
        locator: 'OUT',
        eventKind: 'OUT',
      }),
    ]

    const res = runValidationOut({
      wb: parsedTally.wb,
      sheets: parsedTally.sheets,
      byName: parsedTally.byName,
      operationalDate: '2026-12-22',
      shifts: [1],
      trxRows,
      tabInSet: new Set(['PART-TIN']),
    })

    // Pool A = max(0, (8 + 4) - 2) = 10 -> row 1 (10) out, row 2 (5) belum (short 5)
    expect(res.list.map((x) => [x.part, x.take, x.short, x.status])).toEqual([
      ['PART-A', 10, 0, 'out'],
      ['PART-A', 0, 5, 'belum'],
    ])
    expect(res.tabin.map((x) => x.part)).toEqual(['PART-TIN'])
    expect(res.extra.map((x) => [x.part, x.net])).toEqual([
      ['PART-B', 6],
      ['PART-C', 9],
    ])
    expect(res.prepareQty).toBe(3)
    expect(res.throwQty).toBe(4)
    expect(res.relabelQty).toBe(2)

    // Shift OUT must NOT contain IN rack row
    expect(res.outRows.some((r) => r.unique === 'U-IN-1')).toBe(false)
    expect(res.outRows.map((r) => r.status).sort()).toEqual([
      'OUT',
      'OUT',
      'OUT',
      'OUT',
      'OUT PREPARE',
      'RE',
      'THROW',
    ])
  })
})
