import { describe, expect, it } from 'vitest'
import {
  buildValidationTrxResponse,
  formatWibDateTime,
  getOperationalWindow,
  getWeekEndingSaturday,
  parseRequestedShifts,
} from './validationTrx.js'

describe('validationTrx helpers (Makro.bas parity)', () => {
  it('computes operational window from 07:00 WIB to next day 07:00 WIB', () => {
    const win = getOperationalWindow('2026-12-23')
    expect(win.startIso).toBe('2026-12-23T07:00:00+07:00')
    expect(win.endIso).toBe('2026-12-24T07:00:00+07:00')
    expect(win.endMs - win.startMs).toBe(24 * 60 * 60 * 1000)
  })

  it('computes Week Ending Saturday matching Makro.bas GetWeekEndingSaturday', () => {
    // 2026-12-20 is Sunday
    expect(getWeekEndingSaturday('2026-12-20', 1)).toBe('2026-12-19')
    expect(getWeekEndingSaturday('2026-12-20', 2)).toBe('2026-12-26')
    expect(getWeekEndingSaturday('2026-12-20', 3)).toBe('2026-12-26')
    // 2026-12-23 is Wednesday
    expect(getWeekEndingSaturday('2026-12-23', 1)).toBe('2026-12-26')
    // 2026-12-26 is Saturday
    expect(getWeekEndingSaturday('2026-12-26', 3)).toBe('2026-12-26')
  })

  it('parses requested shifts and formats WIB timestamps', () => {
    expect(parseRequestedShifts('3,1,1')).toEqual([1, 3])
    expect(parseRequestedShifts(undefined)).toEqual([1, 2, 3])
    expect(formatWibDateTime(new Date('2026-12-23T00:05:00Z').getTime())).toBe(
      '2026-12-23 07:05:00'
    )
  })

  it('assigns shifts accurately across boundaries and marks shift status', () => {
    const res = buildValidationTrxResponse({
      date: '2026-12-23',
      requestedShifts: [1, 2, 3],
      nowMs: new Date('2026-12-23T16:30:00+07:00').getTime(),
      prevLocRows: [],
      reLabelRows: [],
      logRows: [
        {
          id: '1',
          event_type: 'IN',
          occurred_at: '2026-12-23T07:00:00+07:00',
          payload: { part: 'PART-A', qty: 100, unique_code: 'U1', locator: 'A1' },
        },
        {
          id: '2',
          event_type: 'IN',
          occurred_at: '2026-12-23T15:00:00+07:00',
          payload: { part: 'PART-A', qty: 100, unique_code: 'U2', locator: 'A1' },
        },
        {
          id: '3',
          event_type: 'IN',
          occurred_at: '2026-12-23T23:00:00+07:00',
          payload: { part: 'PART-A', qty: 100, unique_code: 'U3', locator: 'A1' },
        },
        {
          id: '4',
          event_type: 'IN',
          occurred_at: '2026-12-24T06:59:59+07:00',
          payload: { part: 'PART-A', qty: 100, unique_code: 'U4', locator: 'A1' },
        },
      ],
    })

    expect(res.rows.map((r) => [r.unique, r.shift])).toEqual([
      ['U1', 1],
      ['U2', 2],
      ['U3', 3],
      ['U4', 3],
    ])
    expect(res.shiftsMeta.map((m) => m.status)).toEqual([
      'completed',
      'running',
      'upcoming',
    ])
  })

  it('keeps all scans including < 15s same-key scans and blank unique_code rows', () => {
    const res = buildValidationTrxResponse({
      date: '2026-12-23',
      requestedShifts: [1],
      prevLocRows: [],
      reLabelRows: [],
      logRows: [
        {
          id: '1',
          event_type: 'IN',
          occurred_at: '2026-12-23T08:00:00+07:00',
          payload: { part: 'P1', qty: 50, unique_code: 'UQ1', locator: 'A1' },
        },
        {
          id: '2',
          event_type: 'IN',
          occurred_at: '2026-12-23T08:00:14+07:00',
          payload: { part: 'P1', qty: 50, unique_code: 'uq1', locator: 'a1' },
        },
        {
          id: '3',
          event_type: 'IN',
          occurred_at: '2026-12-23T08:00:16+07:00',
          payload: { part: 'P1', qty: 50, unique_code: '', locator: 'A1' },
        },
        {
          id: '4',
          event_type: 'IN',
          occurred_at: '2026-12-23T08:00:20+07:00',
          payload: { part: '  ', qty: 50, unique_code: 'NO-PART', locator: 'A1' },
        },
      ],
    })

    expect(res.rows).toHaveLength(3)
    expect(res.shiftsMeta[0].doubleScanDropped).toBe(0)
    expect(res.shiftsMeta[0].keptCount).toBe(3)
  })

  it('detects MOVE from previous locator history and normalizes OUT locator', () => {
    const res = buildValidationTrxResponse({
      date: '2026-12-23',
      requestedShifts: [1],
      prevLocRows: [
        { unique_key: 'UQ-MOV', event_type: 'IN', locator: 'A1-01', to_locator: null },
      ],
      reLabelRows: [],
      logRows: [
        {
          id: '1',
          event_type: 'IN',
          occurred_at: '2026-12-23T08:10:00+07:00',
          payload: { part: 'P1', qty: 100, unique_code: 'UQ-MOV', locator: 'B2-03' },
        },
        {
          id: '2',
          event_type: 'OUT',
          occurred_at: '2026-12-23T09:00:00+07:00',
          payload: { part: 'P1', qty: 100, unique_code: 'UQ-OUT', locator: 'B2-03' },
        },
      ],
    })

    expect(res.rows[0].eventKind).toBe('MOVE')
    expect(res.rows[0].keterangan).toBe('MOVE dari A1-01 ke B2-03')
    expect(res.shiftsMeta[0].movingCount).toBe(1)

    expect(res.rows[1].eventKind).toBe('OUT')
    expect(res.rows[1].locator).toBe('OUT')
    expect(res.rows[1].sourceLocator).toBe('B2-03')
  })

  it('merges and deduplicates RE from labels (print log) and log_entry + legacy THROW RE', () => {
    const res = buildValidationTrxResponse({
      date: '2026-12-23',
      requestedShifts: [1],
      prevLocRows: [],
      logRows: [
        {
          id: 'l-re-dup',
          event_type: 'RE',
          occurred_at: '2026-12-23T08:05:00+07:00',
          payload: { part: 'P1', qty: 100, unique_code: 'RE-DUP' },
        },
        {
          id: 'l-throw-re',
          event_type: 'THROW',
          occurred_at: '2026-12-23T08:10:00+07:00',
          payload: { part: 'P1', qty: 50, unique_code: 'RE-LEGACY', note: 'RE' },
        },
        {
          id: 'l-throw-real',
          event_type: 'THROW',
          occurred_at: '2026-12-23T08:15:00+07:00',
          payload: { part: 'P1', qty: 25, unique_code: 'TH-1', note: 'RETURN damaged' },
        },
      ],
      reLabelRows: [
        {
          id: 'lbl-dup',
          part: 'P1',
          qty: 100,
          unique_code: 'RE-DUP',
          mode: 'RE',
          print_status: 'sent',
          station_code: 'ST0001',
          event_at: '2026-12-23T08:05:00+07:00',
        },
        {
          id: 'lbl-only',
          part: 'P2',
          qty: 75,
          unique_code: 'RE-ONLY',
          mode: 'RE',
          print_status: 'created',
          station_code: 'ST0001',
          event_at: '2026-12-23T08:20:00+07:00',
        },
        {
          id: 'lbl-cancel',
          part: 'P2',
          qty: 75,
          unique_code: 'RE-CANCEL',
          mode: 'RE',
          print_status: 'cancelled',
          station_code: 'ST0001',
          event_at: '2026-12-23T08:25:00+07:00',
        },
      ],
    })

    const reRows = res.rows.filter((r) => r.eventKind === 'RE')
    expect(reRows.map((r) => r.unique).sort()).toEqual([
      'RE-DUP',
      'RE-LEGACY',
      'RE-ONLY',
    ])
    expect(reRows.find((r) => r.unique === 'RE-DUP')?.source).toBe('labels')
    expect(res.rows.filter((r) => r.eventKind === 'THROW').map((r) => r.unique)).toEqual([
      'TH-1',
    ])
    expect(res.shiftsMeta[0].reCount).toBe(3)
  })
})

