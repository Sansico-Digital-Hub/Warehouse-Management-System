import pg from 'pg'
import type { PoolClient } from 'pg'
import { config } from './config.js'

const { Pool } = pg

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: Number(process.env.DB_POOL_MAX ?? 10),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
})

pool.on('error', (error) => {
  console.error('Unexpected PostgreSQL pool error:', error)
})

export async function withApi<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    return await fn(client)
  } finally {
    client.release()
  }
}

export async function withUser<T>(
  userId: string,
  fn: (client: PoolClient) => Promise<T>,
  actorUserId?: string
): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('begin')
    if (actorUserId) {
      await client.query(
        "select set_config('role', 'authenticated', true), set_config('app.current_user_id', $1, true), set_config('app.actor_user_id', $2, true)",
        [userId, actorUserId]
      )
    } else {
      // Combine role + user id setup into a single round-trip.
      await client.query(
        "select set_config('role', 'authenticated', true), set_config('app.current_user_id', $1, true)",
        [userId]
      )
    }
    const result = await fn(client)
    await client.query('commit')
    return result
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
  }
}
