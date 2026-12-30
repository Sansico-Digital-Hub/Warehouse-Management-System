import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { ApiError } from '../errors.js'
import { withUser } from '../db.js'
import {
  ADMIN_ROLES,
  LABEL_ROLES,
  OPERATIONAL_ROLES,
  TRANSACTION_ROLES,
  authUser,
  requireApproved,
} from '../auth/middleware.js'

interface RpcSpec {
  args: string[]
  mode: 'rows' | 'scalar' | 'void'
  roles: readonly string[]
}

const RPC_MAP: Record<string, RpcSpec> = {
  get_locator_summary: { args: [], mode: 'rows', roles: OPERATIONAL_ROLES },
  set_locator_capacity: {
    args: ['p_locator_id', 'p_max_capacity'],
    mode: 'void',
    roles: ADMIN_ROLES,
  },
  admin_set_user: { args: ['user_id', 'approved', 'role'], mode: 'void', roles: ADMIN_ROLES },
  admin_delete_user: { args: ['target_user_id'], mode: 'void', roles: ADMIN_ROLES },
  admin_delete_locator: { args: ['locator_id'], mode: 'void', roles: ADMIN_ROLES },
  scan_item: {
    args: ['p_locator_id', 'p_item_name', 'p_qty', 'p_md_date', 'p_unique'],
    mode: 'rows',
    roles: TRANSACTION_ROLES,
  },
  find_active_item_by_unique: {
    args: ['p_unique'],
    mode: 'rows',
    roles: OPERATIONAL_ROLES,
  },
  relocate_item: {
    args: ['p_item_id', 'p_to_locator_id', 'p_qty', 'p_note'],
    mode: 'void',
    roles: TRANSACTION_ROLES,
  },
  get_inventory_listing: { args: [], mode: 'rows', roles: OPERATIONAL_ROLES },
  mark_item_throw: { args: ['p_item_id', 'p_note'], mode: 'scalar', roles: OPERATIONAL_ROLES },
  get_log_rows: { args: ['p_from', 'p_to'], mode: 'rows', roles: OPERATIONAL_ROLES },
  get_monitoring_events: { args: ['p_from', 'p_to'], mode: 'rows', roles: OPERATIONAL_ROLES },
  create_print_labels: {
    args: ['p_station_code', 'p_items'],
    mode: 'rows',
    roles: LABEL_ROLES,
  },
  update_print_label_status: {
    args: ['p_batch_id', 'p_printer_name', 'p_failed_unique_codes'],
    mode: 'void',
    roles: LABEL_ROLES,
  },
  create_scan_pending: {
    args: [
      'p_locator',
      'p_part',
      'p_qty',
      'p_unique_code',
      'p_locator_id',
      'p_description',
      'p_mode',
      'p_parse_version',
      'p_label_id',
    ],
    mode: 'scalar',
    roles: TRANSACTION_ROLES,
  },
  submit_scan: { args: ['p_pending_id'], mode: 'scalar', roles: TRANSACTION_ROLES },
  submit_out_scan: {
    args: ['p_part', 'p_qty', 'p_unique', 'p_locator_id'],
    mode: 'scalar',
    roles: TRANSACTION_ROLES,
  },
}

const bodySchema = z.record(z.string(), z.unknown())

function serializeArg(name: string, value: unknown): unknown {
  if (name === 'p_items' && value !== null && typeof value !== 'string') {
    return JSON.stringify(value)
  }
  return value
}

export async function rpcRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/rpc/:fn', { preHandler: requireApproved }, async (request) => {
    const params = z.object({ fn: z.string() }).parse(request.params)
    const body = bodySchema.parse(request.body ?? {})
    const spec = RPC_MAP[params.fn]
    if (!spec) throw new ApiError(404, `Fungsi ${params.fn} tidak dikenal.`)

    const user = authUser(request)
    if (!spec.roles.includes(user.role)) {
      throw new ApiError(403, 'Anda tidak punya akses ke aksi ini.', 'FORBIDDEN')
    }

    if (user.role !== 'super-admin') {
      if (params.fn === 'admin_set_user') {
        if (body.role === 'super-admin') {
          throw new ApiError(
            403,
            'Hanya super-admin yang dapat menetapkan atau mengubah akun super-admin.',
            'FORBIDDEN'
          )
        }
        if (typeof body.user_id === 'string') {
          await withUser(user.id, async (client) => {
            const { rows } = await client.query<{ role: string }>(
              'select role from public.profiles where id = $1',
              [body.user_id]
            )
            if (rows[0]?.role === 'super-admin') {
              throw new ApiError(
                403,
                'Hanya super-admin yang dapat menetapkan atau mengubah akun super-admin.',
                'FORBIDDEN'
              )
            }
          })
        }
      } else if (params.fn === 'admin_delete_user' && typeof body.target_user_id === 'string') {
        await withUser(user.id, async (client) => {
          const { rows } = await client.query<{ role: string }>(
            'select role from public.profiles where id = $1',
            [body.target_user_id]
          )
          if (rows[0]?.role === 'super-admin') {
            throw new ApiError(
              403,
              'Hanya super-admin yang dapat menghapus akun super-admin.',
              'FORBIDDEN'
            )
          }
        })
      }
    }

    const values = spec.args.map((name) => serializeArg(name, body[name] ?? null))
    const placeholders = values.map((_, index) => `$${index + 1}`).join(', ')
    const signature = `public.${params.fn}(${placeholders})`

    if (spec.mode === 'rows') {
      const { rows } = await withUser(user.id, (client) =>
        client.query(`select * from ${signature}`, values)
      )
      if (params.fn === 'get_locator_summary') {
        return rows.map((row) => ({
          ...row,
          item_count: Number(row.item_count ?? 0),
          total_qty: Number(row.total_qty ?? 0),
          expired_count: Number(row.expired_count ?? 0),
          max_capacity: Number(row.max_capacity ?? 0),
          used_capacity: Number(row.used_capacity ?? 0),
          available_capacity: Number(row.available_capacity ?? 0),
        }))
      }
      return rows
    }

    if (spec.mode === 'scalar') {
      const { rows } = await withUser(user.id, (client) =>
        client.query(`select ${signature} as result`, values)
      )
      return rows[0]?.result ?? null
    }

    await withUser(user.id, (client) => client.query(`select ${signature}`, values))
    return null
  })
}
