const RAW_API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.trim() ?? ''

export const API_BASE = RAW_API_BASE.replace(/\/+$/, '')

export const isApiConfigured =
  !RAW_API_BASE || !/your-api|placeholder|example\.com/i.test(RAW_API_BASE)

export class ApiError extends Error {
  status: number
  code?: string

  constructor(status: number, message: string, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

type QueryValue = string | number | boolean | null | undefined

interface RequestOptions {
  body?: unknown
  query?: Record<string, QueryValue>
  allowRetry?: boolean
}

let refreshPromise: Promise<boolean> | null = null

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const url = `${API_BASE}${path}`
  if (!query) return url
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    params.set(key, String(value))
  }
  const suffix = params.toString()
  return suffix ? `${url}?${suffix}` : url
}

function notifyUnauthorized(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('wms:unauthorized'))
  }
}

async function tryRefresh(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = fetch(`${API_BASE}/api/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
      .then((response) => response.ok)
      .catch(() => false)
      .finally(() => {
        refreshPromise = null
      })
  }
  return refreshPromise
}

async function request<T>(
  method: string,
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const { body, query, allowRetry = true } = options
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  const send = () =>
    fetch(buildUrl(path, query), {
      method,
      credentials: 'include',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })

  let response = await send()

  if (response.status === 401 && allowRetry) {
    const refreshed = await tryRefresh()
    if (refreshed) {
      response = await send()
    }
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`
    let code: string | undefined
    try {
      const payload = (await response.json()) as { error?: string; code?: string }
      if (payload?.error) message = payload.error
      code = payload?.code
    } catch {
      // ignore non-JSON error bodies
    }
    if (response.status === 401) notifyUnauthorized()
    throw new ApiError(response.status, message, code)
  }

  if (response.status === 204) return undefined as T

  const text = await response.text()
  return (text ? (JSON.parse(text) as T) : undefined) as T
}

const inFlightGets = new Map<string, Promise<unknown>>()

export const http = {
  get: <T>(path: string, query?: Record<string, QueryValue>) => {
    const key = buildUrl(path, query)
    const existing = inFlightGets.get(key)
    if (existing) return existing as Promise<T>
    const promise = request<T>('GET', path, { query }).finally(() => {
      inFlightGets.delete(key)
    })
    inFlightGets.set(key, promise)
    return promise
  },
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, { body }),
  authPost: <T>(path: string, body?: unknown) =>
    request<T>('POST', path, { body, allowRetry: false }),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, { body }),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, { body }),
  delete: <T>(path: string) => request<T>('DELETE', path),
  refresh: tryRefresh,
}
