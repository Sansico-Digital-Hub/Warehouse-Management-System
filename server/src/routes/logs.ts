import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withUser } from '../db.js'
import { authUser, requireOperational, requireRole } from '../auth/middleware.js'
import {
  buildValidationTrxResponse,
  getOperationalWindow,
  parseRequestedShifts,
  type RawLogEntryRow,
  type RawPrevLocRow,
  type RawReLabelRow,
} from '../lib/validationTrx.js'

const rangeQuery = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
})

const monitoringQuery = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
})

const validationTrxQuery = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal harus YYYY-MM-DD.'),
  shifts: z.string().optional(),
})

export async function logRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/logs/rows', { preHandler: requireOperational }, async (request) => {
    const query = rangeQuery.parse(request.query)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query('select * from public.get_log_rows($1, $2)', [
        query.from ?? null,
        query.to ?? null,
      ])
    )
    return rows
  })

  app.get('/api/logs/monitoring', { preHandler: requireOperational }, async (request) => {
    const query = monitoringQuery.parse(request.query)
    const user = authUser(request)
    const { rows } = await withUser(user.id, (client) =>
      client.query(
        `select to_char(operational_date, 'YYYY-MM-DD') as operational_date,
                shift,
                event_type,
                total_qty,
                total_events
           from public.get_monitoring_events($1, $2)`,
        [query.from, query.to]
      )
    )
    return rows
  })

  app.get('/api/logs/validation-trx', { preHandler: requireRole('admin') }, async (request) => {
    const query = validationTrxQuery.parse(request.query)
    const requestedShifts = parseRequestedShifts(query.shifts)
    const { startIso, endIso } = getOperationalWindow(query.date)
    const user = authUser(request)

    const { logRows, prevLocRows, reLabelRows } = await withUser(
      user.id,
      async (client) => {
        const logResult = await client.query<RawLogEntryRow>(
          `select id, event_type, payload, occurred_at
             from public.log_entry
            where occurred_at >= $1::timestamptz
              and occurred_at < $2::timestamptz
              and event_type in ('IN', 'MOVE', 'OUT', 'OUT PREPARE', 'RE', 'THROW')
            order by occurred_at asc, id asc`,
          [startIso, endIso]
        )

        const uniqueKeys = [
          ...new Set(
            logResult.rows
              .map((row) => String(row.payload?.unique_code ?? '').trim().toUpperCase())
              .filter(Boolean)
          ),
        ]

        let prevRows: RawPrevLocRow[] = []
        if (uniqueKeys.length > 0) {
          const prevResult = await client.query<RawPrevLocRow>(
            `select distinct on (upper(trim(coalesce(payload ->> 'unique_code', ''))))
                    upper(trim(coalesce(payload ->> 'unique_code', ''))) as unique_key,
                    event_type,
                    payload ->> 'locator' as locator,
                    payload ->> 'to_locator' as to_locator
               from public.log_entry
              where occurred_at < $1::timestamptz
                and event_type in ('IN', 'MOVE', 'OUT', 'OUT PREPARE', 'THROW')
                and upper(trim(coalesce(payload ->> 'unique_code', ''))) = any($2::text[])
              order by upper(trim(coalesce(payload ->> 'unique_code', ''))),
                       occurred_at desc,
                       id desc`,
            [startIso, uniqueKeys]
          )
          prevRows = prevResult.rows
        }

        const labelResult = await client.query<RawReLabelRow>(
          `select id,
                  part,
                  qty,
                  unique_code,
                  mode,
                  print_status,
                  station_code,
                  coalesce(printed_at, created_at) as event_at
             from public.labels
            where upper(coalesce(mode, '')) = 'RE'
              and coalesce(print_status, 'created') <> 'cancelled'
              and coalesce(printed_at, created_at) >= $1::timestamptz
              and coalesce(printed_at, created_at) < $2::timestamptz
            order by coalesce(printed_at, created_at) asc, id asc`,
          [startIso, endIso]
        )

        return {
          logRows: logResult.rows,
          prevLocRows: prevRows,
          reLabelRows: labelResult.rows,
        }
      }
    )

    return buildValidationTrxResponse({
      date: query.date,
      requestedShifts,
      logRows,
      prevLocRows,
      reLabelRows,
    })
  })
}
