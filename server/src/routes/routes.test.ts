import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'

const { mockQuery, mockPoolEnd, mockWithUser } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockPoolEnd: vi.fn(async () => undefined),
  mockWithUser: vi.fn(),
}))

vi.mock('../db.js', () => ({
  pool: {
    query: mockQuery,
    end: mockPoolEnd,
  },
  withApi: async (fn: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    fn({ query: mockQuery }),
  withUser: async (
    userId: string,
    fn: (client: { query: typeof mockQuery }) => Promise<unknown>,
    actorUserId?: string
  ) => {
    mockWithUser(userId, actorUserId)
    return fn({ query: mockQuery })
  },
}))

import { buildApp } from '../index.js'
import { ACCESS_COOKIE } from '../auth/cookies.js'
import { signAccessToken } from '../auth/jwt.js'

const USER_ID = '00000000-0000-0000-0000-000000000001'
const TARGET_ID = '00000000-0000-0000-0000-000000000002'

async function cookieFor(role: string, approved = true): Promise<string> {
  const token = await signAccessToken({
    sub: USER_ID,
    role,
    approved,
    name: `${role} user`,
    nik: role.toUpperCase().replace(/[^A-Z0-9]/g, ''),
  })
  return `${ACCESS_COOKIE}=${token}`
}

describe('API route integration & role matrix', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = await buildApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    mockQuery.mockReset()
    mockWithUser.mockReset()
    mockQuery.mockResolvedValue({ rows: [], rowCount: 0 })
  })

  it('returns health ok and security headers', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ now: '2026-12-12T00:00:00Z' }] })
    const res = await app.inject({ method: 'GET', url: '/api/health' })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true, now: '2026-12-12T00:00:00Z' })
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['x-frame-options']).toBe('DENY')
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin')
  })

  it('rejects unauthenticated and unapproved requests', async () => {
    const unauth = await app.inject({ method: 'GET', url: '/api/locators' })
    expect(unauth.statusCode).toBe(401)

    const unapproved = await app.inject({
      method: 'GET',
      url: '/api/locators',
      headers: { cookie: await cookieFor('staff', false) },
    })
    expect(unapproved.statusCode).toBe(403)
    expect(unapproved.json().code).toBe('NOT_APPROVED')
  })

  it('restricts admin-pc to labels, print-log, and parts-master', async () => {
    const adminPcCookie = await cookieFor('admin-pc')

    const parts = await app.inject({
      method: 'GET',
      url: '/api/parts-master',
      headers: { cookie: adminPcCookie },
    })
    expect(parts.statusCode).toBe(200)

    const printLog = await app.inject({
      method: 'GET',
      url: '/api/labels/print-log',
      headers: { cookie: adminPcCookie },
    })
    expect(printLog.statusCode).toBe(200)

    const labelRpc = await app.inject({
      method: 'POST',
      url: '/api/rpc/create_print_labels',
      headers: { cookie: adminPcCookie },
      payload: { p_station_code: 'ST0001', p_items: [] },
    })
    expect(labelRpc.statusCode).toBe(200)

    const barcodeRead = await app.inject({
      method: 'GET',
      url: '/api/barcode-data',
      headers: { cookie: adminPcCookie },
    })
    expect(barcodeRead.statusCode).toBe(200)

    mockQuery.mockResolvedValueOnce({ rows: [{ part: 'HCW15-JA10' }] })
    const barcodeWrite = await app.inject({
      method: 'POST',
      url: '/api/barcode-data',
      headers: { cookie: adminPcCookie },
      payload: { part: 'HCW15-JA10', description: 'Part', qty: 10 },
    })
    expect(barcodeWrite.statusCode).toBe(200)

    for (const blocked of [
      { method: 'GET' as const, url: '/api/items/all' },
      { method: 'GET' as const, url: '/api/locators' },
      { method: 'GET' as const, url: '/api/logs/rows' },
      { method: 'GET' as const, url: '/api/profiles' },
      { method: 'POST' as const, url: '/api/rpc/scan_item' },
    ]) {
      const res = await app.inject({
        method: blocked.method,
        url: blocked.url,
        headers: { cookie: adminPcCookie },
        payload: blocked.method === 'POST' ? {} : undefined,
      })
      expect(res.statusCode).toBe(403)
      expect(res.json().code).toBe('FORBIDDEN')
    }
  })

  it('enforces staff vs admin vs super-admin boundaries', async () => {
    const staffCookie = await cookieFor('staff')
    const adminCookie = await cookieFor('admin')
    const superCookie = await cookieFor('super-admin')

    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/items/all',
          headers: { cookie: staffCookie },
        })
      ).statusCode
    ).toBe(200)

    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/labels/print-log',
          headers: { cookie: staffCookie },
        })
      ).statusCode
    ).toBe(403)

    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/profiles',
          headers: { cookie: staffCookie },
        })
      ).statusCode
    ).toBe(403)

    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/rpc/admin_set_user',
          headers: { cookie: staffCookie },
          payload: {},
        })
      ).statusCode
    ).toBe(403)

    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/profiles',
          headers: { cookie: adminCookie },
        })
      ).statusCode
    ).toBe(200)

    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/admin/users/${TARGET_ID}/force-logout`,
          headers: { cookie: adminCookie },
        })
      ).statusCode
    ).toBe(403)

    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 2 })
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 })
    const forceRes = await app.inject({
      method: 'POST',
      url: `/api/admin/users/${TARGET_ID}/force-logout`,
      headers: { cookie: superCookie },
    })
    expect(forceRes.statusCode).toBe(204)
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('update public.auth_sessions'),
      [TARGET_ID]
    )
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('api_write_audit_log'),
      expect.arrayContaining([USER_ID, 'force_logout', TARGET_ID])
    )
  })

  it('allows only super-admin to set Comp Code', async () => {
    const adminCookie = await cookieFor('admin')
    const superCookie = await cookieFor('super-admin')

    const denied = await app.inject({
      method: 'PATCH',
      url: `/api/profiles/${TARGET_ID}/comp-code`,
      headers: { cookie: adminCookie },
      payload: { compCode: 'NER-WH' },
    })
    expect(denied.statusCode).toBe(403)

    mockQuery.mockResolvedValueOnce({ rows: [{ comp_code: 'NER-WH' }], rowCount: 1 })
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/profiles/${TARGET_ID}/comp-code`,
      headers: { cookie: superCookie },
      payload: { compCode: 'NER-WH' },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ compCode: 'NER-WH' })
    expect(mockQuery).toHaveBeenCalledWith('select public.admin_set_comp_code($1, $2) as comp_code', [
      TARGET_ID,
      'NER-WH',
    ])
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('api_write_audit_log'),
      expect.arrayContaining([USER_ID, 'admin_set_comp_code', TARGET_ID])
    )
  })

  it('requires the account Comp Code when saving printed labels', async () => {
    const adminPcCookie = await cookieFor('admin-pc')
    const items = [
      {
        part: 'JNJ62-4B10',
        print_name: 'JNJ62-4B10',
        qty: 400,
        mode: 'Normal',
        unique_code: 'NER-WH26110300333705',
      },
    ]

    mockQuery.mockResolvedValueOnce({ rows: [{ comp_code: null }], rowCount: 1 })
    const missing = await app.inject({
      method: 'POST',
      url: '/api/labels/print',
      headers: { cookie: adminPcCookie },
      payload: { items },
    })
    expect(missing.statusCode).toBe(400)
    expect(missing.json().code).toBe('COMP_CODE_REQUIRED')

    mockQuery.mockResolvedValueOnce({ rows: [{ comp_code: 'NER-WH' }], rowCount: 1 })
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'label-1' }], rowCount: 1 })
    const ok = await app.inject({
      method: 'POST',
      url: '/api/labels/print',
      headers: { cookie: adminPcCookie },
      payload: { items },
    })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toEqual([{ id: 'label-1' }])
    expect(mockQuery).toHaveBeenCalledWith('select * from public.create_print_labels($1, $2::jsonb)', [
      'NER-WH',
      JSON.stringify(items),
    ])
  })

  it('batches throw and outbound scan requests', async () => {
    const desktopCookie = await cookieFor('user-desktop')
    const ids = [TARGET_ID, '00000000-0000-0000-0000-000000000003']

    const throwRes = await app.inject({
      method: 'POST',
      url: '/api/items/bulk-throw',
      headers: { cookie: desktopCookie },
      payload: { ids, reason: 'ZONK' },
    })
    expect(throwRes.statusCode).toBe(200)
    expect(throwRes.json()).toEqual({ count: 2 })
    expect(mockQuery).toHaveBeenCalledWith('select public.mark_item_throw($1, $2)', [
      ids[0],
      'ZONK',
    ])
    expect(mockQuery).toHaveBeenCalledWith('select public.mark_item_throw($1, $2)', [
      ids[1],
      'ZONK',
    ])

    mockQuery.mockReset()
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'trx-1' }], rowCount: 1 })
    mockQuery.mockRejectedValueOnce(Object.assign(new Error('duplicate'), { code: '23505' }))

    const batchRes = await app.inject({
      method: 'POST',
      url: '/api/outbound/scan-batch',
      headers: { cookie: desktopCookie },
      payload: {
        items: [
          { part: 'PART-A', qty: 1, unique: 'U1' },
          { part: 'PART-B', qty: 2, unique: 'U2' },
        ],
      },
    })
    expect(batchRes.statusCode).toBe(200)
    expect(batchRes.json()).toEqual({
      results: [
        { index: 0, ok: true, id: 'trx-1' },
        { index: 1, ok: false, error: 'Data sudah ada (duplikat).', code: '23505' },
      ],
    })
  })

  it('rejects unknown RPCs and cross-origin mutations', async () => {
    const adminCookie = await cookieFor('admin')

    const unknownRpc = await app.inject({
      method: 'POST',
      url: '/api/rpc/drop_everything',
      headers: { cookie: adminCookie },
      payload: {},
    })
    expect(unknownRpc.statusCode).toBe(404)

    const crossOrigin = await app.inject({
      method: 'POST',
      url: '/api/locators',
      headers: {
        cookie: adminCookie,
        host: 'wms.example.com',
        origin: 'https://evil.example.com',
      },
      payload: { code: 'LOC-1' },
    })
    expect(crossOrigin.statusCode).toBe(403)
    expect(crossOrigin.json().code).toBe('CSRF_FORBIDDEN')

    mockQuery.mockResolvedValueOnce({ rows: [{ id: TARGET_ID, code: 'LOC-1' }] })
    const sameOrigin = await app.inject({
      method: 'POST',
      url: '/api/locators',
      headers: {
        cookie: adminCookie,
        host: 'wms.example.com',
        origin: 'https://wms.example.com',
      },
      payload: { code: 'LOC-1' },
    })
    expect(sameOrigin.statusCode).toBe(200)
  })

  it('resolves inventory listing entry time from IN log entries', async () => {
    const adminCookie = await cookieFor('admin')
    const sampleRows = [
      {
        id: TARGET_ID,
        locator: 'B2-01',
        part: 'PART-A',
        description: 'Sample Part',
        qty: 100,
        keterangan: 'Moved from A1-01 to B2-01',
        unique_code: 'NER-001',
        md_date: null,
        created_at: '2026-12-01T02:00:00.000Z',
      },
    ]
    mockQuery.mockResolvedValueOnce({ rows: sampleRows, rowCount: 1 })

    const res = await app.inject({
      method: 'GET',
      url: '/api/inventory/listing',
      headers: { cookie: adminCookie },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual(sampleRows)
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("le.event_type = 'IN'")
    )
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('coalesce(fi.occurred_at, i.created_at) as created_at')
    )
  })

  it('groups inventory listing and facets by locator and part when grouped=true', async () => {
    const adminCookie = await cookieFor('admin')
    const groupedRows = [
      {
        id: 'B2-01::PART-A',
        locator: 'B2-01',
        part: 'PART-A',
        description: 'Sample Part',
        qty: 250,
        item_ids: [TARGET_ID, '00000000-0000-0000-0000-000000000003'],
        md: '1026',
        created_at: '2026-12-01T02:00:00.000Z',
        non_md_first_in_at: null,
      },
    ]
    mockQuery.mockResolvedValueOnce({ rows: groupedRows, rowCount: 1 })

    const res = await app.inject({
      method: 'GET',
      url: '/api/inventory/listing?scope=full&grouped=true',
      headers: { cookie: adminCookie },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual(groupedRows)
    const listingSql = String(mockQuery.mock.calls[0]?.[0] ?? '')
    expect(listingSql).toContain(
      "group by upper(trim(coalesce(locator, ''))), upper(trim(coalesce(part, '')))"
    )
    expect(listingSql).toContain('sum(qty)::int as qty')
    expect(listingSql).toContain('array_agg(id order by created_at asc) as item_ids')

    mockQuery.mockResolvedValueOnce({ rows: [{ value: '250' }], rowCount: 1 })
    const facetRes = await app.inject({
      method: 'GET',
      url: '/api/inventory/listing-facets?column=qty&grouped=true',
      headers: { cookie: adminCookie },
    })
    expect(facetRes.statusCode).toBe(200)
    expect(facetRes.json()).toEqual(['250'])
    const facetSql = String(mockQuery.mock.calls[1]?.[0] ?? '')
    expect(facetSql).toContain('from grouped')

    for (const invalidCol of ['md', 'time']) {
      const badFacet = await app.inject({
        method: 'GET',
        url: `/api/inventory/listing-facets?column=${invalidCol}&grouped=true`,
        headers: { cookie: adminCookie },
      })
      expect(badFacet.statusCode).toBe(400)
    }
  })

  it('returns FIFO-ordered pivot recommendations excluding OUT and THROW', async () => {
    const adminCookie = await cookieFor('admin')

    const emptyRes = await app.inject({
      method: 'GET',
      url: '/api/inventory/pivot?part=%20%20',
      headers: { cookie: adminCookie },
    })
    expect(emptyRes.statusCode).toBe(400)

    const samplePivot = [
      {
        locator: 'A1-01',
        qty: 50,
        first_in_at: '2026-11-10T01:00:00.000Z',
      },
      {
        locator: 'C3-02',
        qty: 120,
        first_in_at: '2026-12-05T04:30:00.000Z',
      },
    ]
    mockQuery.mockResolvedValueOnce({ rows: samplePivot, rowCount: 2 })

    const res = await app.inject({
      method: 'GET',
      url: '/api/inventory/pivot?part=HCW15-JA10',
      headers: { cookie: adminCookie },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual(samplePivot)
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining("not in ('OUT', 'THROW')"),
      ['hcw15-ja10']
    )
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('order by min(coalesce(fi.occurred_at, mi.created_at)) asc'),
      ['hcw15-ja10']
    )

    mockQuery.mockResolvedValueOnce({ rows: [samplePivot[0]], rowCount: 1 })
    const exactRes = await app.inject({
      method: 'GET',
      url: '/api/inventory/pivot?part=HCW15-JA10&exact=true',
      headers: { cookie: adminCookie },
    })
    expect(exactRes.statusCode).toBe(200)
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('lower(trim(i.item_name)) = $1'),
      ['hcw15-ja10']
    )

    const sampleSuggestions = [
      { part: 'JKG-01', description: 'Bracket', total_qty: 40, locator_count: 2 },
    ]
    mockQuery.mockResolvedValueOnce({ rows: sampleSuggestions, rowCount: 1 })
    const sugRes = await app.inject({
      method: 'GET',
      url: '/api/inventory/pivot-suggestions?q=jkg',
      headers: { cookie: adminCookie },
    })
    expect(sugRes.statusCode).toBe(200)
    expect(sugRes.json()).toEqual(sampleSuggestions)
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('lower(i.item_name) like $2'),
      ['jkg', 'jkg%']
    )
  })

  it('allows pivot endpoints for all operational roles except admin-pc', async () => {
    const pivotUrls = [
      '/api/inventory/pivot?part=PART-A',
      '/api/inventory/pivot-locator?locator=A1-01',
      '/api/inventory/pivot-items?part=PART-A&locator=A1-01',
      '/api/inventory/pivot-suggestions?q=part',
    ]

    for (const role of ['staff', 'user-desktop', 'admin', 'super-admin']) {
      const cookie = await cookieFor(role)
      for (const url of pivotUrls) {
        const res = await app.inject({
          method: 'GET',
          url,
          headers: { cookie },
        })
        expect(res.statusCode).toBe(200)
      }
    }

    const adminPcCookie = await cookieFor('admin-pc')
    for (const url of pivotUrls) {
      const res = await app.inject({
        method: 'GET',
        url,
        headers: { cookie: adminPcCookie },
      })
      expect(res.statusCode).toBe(403)
      expect(res.json().code).toBe('FORBIDDEN')
    }
  })

  it('returns distinct_item_count alongside item_count on locator summaries', async () => {
    const staffCookie = await cookieFor('staff')
    const sampleRows = [
      {
        id: TARGET_ID,
        code: 'A1-01',
        description: 'Rack A1',
        item_count: '5',
        distinct_item_count: '2',
        total_qty: '50',
        last_item_name: 'PART-A',
        last_updated: '2026-12-20T00:00:00.000Z',
        expired_count: '1',
        max_capacity: '100',
        used_capacity: '50',
        available_capacity: '50',
      },
    ]
    mockQuery.mockResolvedValueOnce({ rows: sampleRows, rowCount: 1 })

    const res = await app.inject({
      method: 'GET',
      url: '/api/locators/summary',
      headers: { cookie: staffCookie },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual([
      {
        ...sampleRows[0],
        item_count: 5,
        distinct_item_count: 2,
        total_qty: 50,
        expired_count: 1,
        max_capacity: 100,
        used_capacity: 50,
        available_capacity: 50,
      },
    ])
    const calledSql = String(mockQuery.mock.calls[0]?.[0] ?? '')
    expect(calledSql).toContain('count(distinct upper(trim(i.item_name)))')
    expect(calledSql).toContain('i.deleted_at is null')
    expect(calledSql).toContain("i.status = 'in_storage'")
    expect(calledSql).toContain("not in ('OUT', 'THROW')")
    expect(calledSql).toContain('i.qty > 0')
  })

  it('removes manual item creation endpoints for all roles', async () => {
    for (const role of ['admin', 'staff', 'user-desktop']) {
      const cookie = await cookieFor(role)

      const restRes = await app.inject({
        method: 'POST',
        url: '/api/items/manual',
        headers: { cookie },
        payload: {
          locatorId: TARGET_ID,
          itemName: 'PART-A',
          qty: 5,
        },
      })
      expect(restRes.statusCode).toBe(404)

      const rpcRes = await app.inject({
        method: 'POST',
        url: '/api/rpc/create_manual_item',
        headers: { cookie },
        payload: {
          p_locator_id: TARGET_ID,
          p_item_name: 'PART-A',
          p_qty: 5,
        },
      })
      expect(rpcRes.statusCode).toBe(404)
    }
  })

  it('formats operational_date as YYYY-MM-DD on GET /api/logs/monitoring', async () => {
    const adminCookie = await cookieFor('admin')
    const sampleRows = [
      {
        operational_date: '2026-12-23',
        shift: 1,
        event_type: 'IN',
        total_qty: '500',
        total_events: '2',
      },
    ]
    mockQuery.mockResolvedValueOnce({ rows: sampleRows, rowCount: 1 })

    const res = await app.inject({
      method: 'GET',
      url: '/api/logs/monitoring?from=2026-12-23&to=2026-12-29',
      headers: { cookie: adminCookie },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual(sampleRows)
    const calledSql = String(mockQuery.mock.calls[0]?.[0] ?? '')
    expect(calledSql).toContain("to_char(operational_date, 'YYYY-MM-DD') as operational_date")
    expect(mockQuery).toHaveBeenCalledWith(calledSql, ['2026-12-23', '2026-12-29'])
  })

  it('restricts GET /api/logs/validation-trx to admin only', async () => {
    for (const role of ['staff', 'user-desktop', 'admin-pc', 'super-admin']) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/logs/validation-trx?date=2026-12-23&shifts=1,3',
        headers: { cookie: await cookieFor(role) },
      })
      expect(res.statusCode).toBe(403)
    }

    mockQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })

    const res = await app.inject({
      method: 'GET',
      url: '/api/logs/validation-trx?date=2026-12-23&shifts=1,3',
      headers: { cookie: await cookieFor('admin') },
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.date).toBe('2026-12-23')
    expect(body.requestedShifts).toEqual([1, 3])
    expect(body.shiftsMeta).toHaveLength(3)
    expect(body.rows).toEqual([])
  })

  it('prevents admin from escalating to, modifying, or deleting super-admin accounts', async () => {
    const adminCookie = await cookieFor('admin')
    const superCookie = await cookieFor('super-admin')

    const escalatePatch = await app.inject({
      method: 'PATCH',
      url: `/api/profiles/${TARGET_ID}`,
      headers: { cookie: adminCookie },
      payload: { approved: true, role: 'super-admin' },
    })
    expect(escalatePatch.statusCode).toBe(403)
    expect(escalatePatch.json().code).toBe('FORBIDDEN')
    expect(mockQuery).not.toHaveBeenCalled()

    mockQuery.mockResolvedValueOnce({ rows: [{ role: 'super-admin' }], rowCount: 1 })
    const modifySuperPatch = await app.inject({
      method: 'PATCH',
      url: `/api/profiles/${TARGET_ID}`,
      headers: { cookie: adminCookie },
      payload: { approved: false, role: 'staff' },
    })
    expect(modifySuperPatch.statusCode).toBe(403)
    expect(modifySuperPatch.json().code).toBe('FORBIDDEN')

    mockQuery.mockResolvedValueOnce({ rows: [{ role: 'super-admin' }], rowCount: 1 })
    const deleteSuper = await app.inject({
      method: 'DELETE',
      url: `/api/profiles/${TARGET_ID}`,
      headers: { cookie: adminCookie },
    })
    expect(deleteSuper.statusCode).toBe(403)
    expect(deleteSuper.json().code).toBe('FORBIDDEN')

    const escalateRpc = await app.inject({
      method: 'POST',
      url: '/api/rpc/admin_set_user',
      headers: { cookie: adminCookie },
      payload: { user_id: TARGET_ID, approved: true, role: 'super-admin' },
    })
    expect(escalateRpc.statusCode).toBe(403)
    expect(escalateRpc.json().code).toBe('FORBIDDEN')

    mockQuery.mockResolvedValueOnce({ rows: [{ role: 'super-admin' }], rowCount: 1 })
    const deleteSuperRpc = await app.inject({
      method: 'POST',
      url: '/api/rpc/admin_delete_user',
      headers: { cookie: adminCookie },
      payload: { target_user_id: TARGET_ID },
    })
    expect(deleteSuperRpc.statusCode).toBe(403)
    expect(deleteSuperRpc.json().code).toBe('FORBIDDEN')

    mockQuery.mockReset()
    mockQuery.mockResolvedValueOnce({ rows: [{ role: 'staff' }], rowCount: 1 })
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 })
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 })
    const validAdminChange = await app.inject({
      method: 'PATCH',
      url: `/api/profiles/${TARGET_ID}`,
      headers: { cookie: adminCookie },
      payload: { approved: true, role: 'admin' },
    })
    expect(validAdminChange.statusCode).toBe(204)

    mockQuery.mockReset()
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 })
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 })
    const superAssign = await app.inject({
      method: 'PATCH',
      url: `/api/profiles/${TARGET_ID}`,
      headers: { cookie: superCookie },
      payload: { approved: true, role: 'super-admin' },
    })
    expect(superAssign.statusCode).toBe(204)

    mockQuery.mockReset()
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 })
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 })
    const superDelete = await app.inject({
      method: 'DELETE',
      url: `/api/profiles/${TARGET_ID}`,
      headers: { cookie: superCookie },
    })
    expect(superDelete.statusCode).toBe(204)
  })

  it('rate limits /api/auth/signup per IP', async () => {
    const remoteAddress = '198.51.100.42'
    for (let i = 0; i < 10; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/signup',
        remoteAddress,
        payload: { name: 'Bad', nik: 'BAD@NIK', password: 'secret' },
      })
      expect(res.statusCode).toBe(400)
    }

    const limited = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      remoteAddress,
      payload: { name: 'Bad', nik: 'BAD@NIK', password: 'secret' },
    })
    expect(limited.statusCode).toBe(429)
    expect(limited.json().code).toBe('RATE_LIMITED')
  })

  it('blocks staff from IN/MOVE/OUT endpoints while keeping pivot, inventory, and throw access', async () => {
    const staffCookie = await cookieFor('staff')
    const adminPcCookie = await cookieFor('admin-pc')

    const blockedUrls = [
      '/api/items/scan',
      '/api/relocations',
      '/api/scan/pending',
      '/api/scan/submit',
      '/api/outbound/scan',
      '/api/outbound/scan-batch',
      '/api/locators',
      '/api/rpc/scan_item',
      '/api/rpc/relocate_item',
      '/api/rpc/create_scan_pending',
      '/api/rpc/submit_scan',
      '/api/rpc/submit_out_scan',
    ]

    for (const url of blockedUrls) {
      const res = await app.inject({
        method: 'POST',
        url,
        headers: { cookie: staffCookie },
        payload: {},
      })
      expect(res.statusCode).toBe(403)
      expect(res.json().code).toBe('FORBIDDEN')
    }

    const pivotRes = await app.inject({
      method: 'GET',
      url: '/api/inventory/pivot?part=PART-A',
      headers: { cookie: staffCookie },
    })
    expect(pivotRes.statusCode).toBe(200)

    const listingRes = await app.inject({
      method: 'GET',
      url: '/api/inventory/listing?scope=full&grouped=true',
      headers: { cookie: staffCookie },
    })
    expect(listingRes.statusCode).toBe(200)

    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'trx-throw-staff' }], rowCount: 1 })
    const throwRes = await app.inject({
      method: 'POST',
      url: '/api/items/throw',
      headers: { cookie: staffCookie },
      payload: { itemId: TARGET_ID, note: 'ZONK' },
    })
    expect(throwRes.statusCode).toBe(200)

    const bulkThrowRes = await app.inject({
      method: 'POST',
      url: '/api/items/bulk-throw',
      headers: { cookie: staffCookie },
      payload: { ids: [TARGET_ID], reason: 'ZONK' },
    })
    expect(bulkThrowRes.statusCode).toBe(200)

    mockQuery.mockResolvedValueOnce({ rows: [{ result: 'trx-throw-rpc' }], rowCount: 1 })
    const throwRpcRes = await app.inject({
      method: 'POST',
      url: '/api/rpc/mark_item_throw',
      headers: { cookie: staffCookie },
      payload: { p_item_id: TARGET_ID, p_note: 'ZONK' },
    })
    expect(throwRpcRes.statusCode).toBe(200)

    const adminPcThrow = await app.inject({
      method: 'POST',
      url: '/api/items/throw',
      headers: { cookie: adminPcCookie },
      payload: { itemId: TARGET_ID, note: 'ZONK' },
    })
    expect(adminPcThrow.statusCode).toBe(403)
    expect(adminPcThrow.json().code).toBe('FORBIDDEN')

    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: USER_ID,
          name: 'Staff User',
          nik: 'STAFF1',
          role: 'staff',
          approved: true,
          must_change_password: false,
          comp_code: null,
        },
      ],
      rowCount: 1,
    })
    const meRes = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: staffCookie },
    })
    expect(meRes.statusCode).toBe(200)
  })

  it('allows user-desktop to access inventory listing, totals, facets, and throw', async () => {
    const desktopCookie = await cookieFor('user-desktop')

    for (const url of [
      '/api/inventory/listing?scope=full&grouped=true',
      '/api/inventory/listing-totals',
      '/api/inventory/listing-facets?column=part&grouped=true',
    ]) {
      const res = await app.inject({
        method: 'GET',
        url,
        headers: { cookie: desktopCookie },
      })
      expect(res.statusCode).toBe(200)
    }

    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'trx-throw-1' }], rowCount: 1 })
    const throwRes = await app.inject({
      method: 'POST',
      url: '/api/items/throw',
      headers: { cookie: desktopCookie },
      payload: { itemId: TARGET_ID, note: 'ZONK' },
    })
    expect(throwRes.statusCode).toBe(200)
    expect(throwRes.body).toBe('trx-throw-1')
  })

  it('allows only super-admin to create users via POST /api/admin/users', async () => {
    const adminCookie = await cookieFor('admin')
    const superCookie = await cookieFor('super-admin')

    const denied = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { cookie: adminCookie },
      payload: { name: 'New Staff', nik: 'NEW001', password: 'password123', role: 'staff' },
    })
    expect(denied.statusCode).toBe(403)
    expect(denied.json().code).toBe('FORBIDDEN')

    mockQuery.mockReset()
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 }) // getCredentials (not found)
    mockQuery.mockResolvedValueOnce({ rows: [{ id: TARGET_ID }], rowCount: 1 }) // api_register_user
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 }) // admin_set_user
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 }) // api_write_audit_log
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          user_id: TARGET_ID,
          email: 'new001@warehouse.local',
          password_hash: 'hash',
          name: 'New Staff',
          nik: 'NEW001',
          role: 'staff',
          approved: true,
          must_change_password: false,
          comp_code: null,
        },
      ],
      rowCount: 1,
    }) // getCredentials
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: TARGET_ID,
          name: 'New Staff',
          nik: 'NEW001',
          role: 'staff',
          approved: true,
          must_change_password: false,
          comp_code: null,
        },
      ],
      rowCount: 1,
    }) // getProfile

    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { cookie: superCookie },
      payload: { name: 'New Staff', nik: 'NEW001', password: 'password123', role: 'staff' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      user: {
        id: TARGET_ID,
        name: 'New Staff',
        nik: 'NEW001',
        role: 'staff',
        approved: true,
        compCode: null,
        mustChangePassword: false,
      },
    })
  })

  it('blocks super-admin from labels endpoints while allowing admin', async () => {
    const superCookie = await cookieFor('super-admin')
    const adminCookie = await cookieFor('admin')

    for (const req of [
      { method: 'GET' as const, url: '/api/labels/print-log' },
      { method: 'POST' as const, url: '/api/labels/print', payload: { items: [] } },
      {
        method: 'POST' as const,
        url: '/api/rpc/create_print_labels',
        payload: { p_station_code: 'ST0001', p_items: [] },
      },
    ]) {
      const res = await app.inject({
        method: req.method,
        url: req.url,
        headers: { cookie: superCookie },
        payload: req.payload,
      })
      expect(res.statusCode).toBe(403)
      expect(res.json().code).toBe('FORBIDDEN')
    }

    const adminPrintLog = await app.inject({
      method: 'GET',
      url: '/api/labels/print-log',
      headers: { cookie: adminCookie },
    })
    expect(adminPrintLog.statusCode).toBe(200)

    const adminLabelRpc = await app.inject({
      method: 'POST',
      url: '/api/rpc/create_print_labels',
      headers: { cookie: adminCookie },
      payload: { p_station_code: 'ST0001', p_items: [] },
    })
    expect(adminLabelRpc.statusCode).toBe(200)
  })

  it('verifies operator NIK for transaction roles only', async () => {
    for (const role of ['staff', 'admin-pc']) {
      const denied = await app.inject({
        method: 'POST',
        url: '/api/auth/verify-operator',
        headers: { cookie: await cookieFor(role) },
        payload: { nik: 'OP001' },
      })
      expect(denied.statusCode).toBe(403)
    }

    const desktopCookie = await cookieFor('user-desktop')

    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 })
    const missing = await app.inject({
      method: 'POST',
      url: '/api/auth/verify-operator',
      headers: { cookie: desktopCookie },
      payload: { nik: 'UNKNOWN' },
    })
    expect(missing.statusCode).toBe(404)
    expect(missing.json().code).toBe('OPERATOR_NOT_FOUND')

    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          user_id: TARGET_ID,
          email: 'op001@warehouse.local',
          password_hash: 'secret-hash',
          name: 'Budi',
          nik: 'op001',
          role: 'staff',
          approved: false,
          must_change_password: false,
        },
      ],
      rowCount: 1,
    })
    const unapproved = await app.inject({
      method: 'POST',
      url: '/api/auth/verify-operator',
      headers: { cookie: desktopCookie },
      payload: { nik: 'op001' },
    })
    expect(unapproved.statusCode).toBe(403)
    expect(unapproved.json().code).toBe('OPERATOR_NOT_APPROVED')

    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          user_id: TARGET_ID,
          email: 'op001@warehouse.local',
          password_hash: 'secret-hash',
          name: 'Budi',
          nik: 'op001',
          role: 'staff',
          approved: true,
          must_change_password: false,
        },
      ],
      rowCount: 1,
    })
    const ok = await app.inject({
      method: 'POST',
      url: '/api/auth/verify-operator',
      headers: { cookie: desktopCookie },
      payload: { nik: 'op001' },
    })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toEqual({
      operator: {
        id: TARGET_ID,
        nik: 'OP001',
        name: 'Budi',
      },
    })
  })

  it('passes verified operator user id as actorUserId for user-desktop mutations', async () => {
    const desktopCookie = await cookieFor('user-desktop')
    const operatorCredRow = { user_id: TARGET_ID, approved: true }

    // Unknown operatorNik rejected with 404
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 })
    const unknownScan = await app.inject({
      method: 'POST',
      url: '/api/items/scan',
      headers: { cookie: desktopCookie },
      payload: {
        locatorId: TARGET_ID,
        itemName: 'PART-A',
        qty: 10,
        operatorNik: 'NOPE',
      },
    })
    expect(unknownScan.statusCode).toBe(404)
    expect(unknownScan.json().code).toBe('OPERATOR_NOT_FOUND')

    // IN scan
    mockQuery.mockResolvedValueOnce({ rows: [operatorCredRow], rowCount: 1 })
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'item-1' }], rowCount: 1 })
    const scanRes = await app.inject({
      method: 'POST',
      url: '/api/items/scan',
      headers: { cookie: desktopCookie },
      payload: {
        locatorId: TARGET_ID,
        itemName: 'PART-A',
        qty: 10,
        operatorNik: 'OP001',
      },
    })
    expect(scanRes.statusCode).toBe(200)
    expect(mockWithUser).toHaveBeenLastCalledWith(USER_ID, TARGET_ID)

    // MOVE relocation
    mockQuery.mockResolvedValueOnce({ rows: [operatorCredRow], rowCount: 1 })
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 })
    const moveRes = await app.inject({
      method: 'POST',
      url: '/api/relocations',
      headers: { cookie: desktopCookie },
      payload: {
        itemId: TARGET_ID,
        toLocatorId: '00000000-0000-0000-0000-000000000003',
        qty: 10,
        operatorNik: 'OP001',
      },
    })
    expect(moveRes.statusCode).toBe(204)
    expect(mockWithUser).toHaveBeenLastCalledWith(USER_ID, TARGET_ID)

    // OUT batch
    mockQuery.mockResolvedValueOnce({ rows: [operatorCredRow], rowCount: 1 })
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'trx-out-1' }], rowCount: 1 })
    const outRes = await app.inject({
      method: 'POST',
      url: '/api/outbound/scan-batch',
      headers: { cookie: desktopCookie },
      payload: {
        items: [{ part: 'PART-A', qty: 10, unique: 'U1' }],
        operatorNik: 'OP001',
      },
    })
    expect(outRes.statusCode).toBe(200)
    expect(mockWithUser).toHaveBeenLastCalledWith(USER_ID, TARGET_ID)

    // THROW bulk
    mockQuery.mockResolvedValueOnce({ rows: [operatorCredRow], rowCount: 1 })
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 })
    const throwRes = await app.inject({
      method: 'POST',
      url: '/api/items/bulk-throw',
      headers: { cookie: desktopCookie },
      payload: {
        ids: [TARGET_ID],
        reason: 'ZONK',
        operatorNik: 'OP001',
      },
    })
    expect(throwRes.statusCode).toBe(200)
    expect(mockWithUser).toHaveBeenLastCalledWith(USER_ID, TARGET_ID)
  })
})
