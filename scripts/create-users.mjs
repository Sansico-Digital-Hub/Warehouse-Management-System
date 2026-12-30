import fs from 'fs'
import path from 'path'

function loadEnvFile(filePath) {
  const env = {}
  if (!fs.existsSync(filePath)) return env

  fs.readFileSync(filePath, 'utf-8')
    .split('\n')
    .forEach((line) => {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) return
      const [key, ...rest] = trimmed.split('=')
      if (key && rest.length > 0) env[key.trim()] = rest.join('=').trim()
    })

  return env
}

const envAdminPath = path.resolve(process.cwd(), '.env.admin')
const env = loadEnvFile(envAdminPath)

const apiUrl = (env.API_URL || process.env.API_URL || 'http://127.0.0.1:8787')
  .trim()
  .replace(/\/+$/, '')
const superAdminNik =
  env.SUPERADMIN_NIK || process.env.SUPERADMIN_NIK || 'SUPERADMIN'
const superAdminPassword =
  env.SUPERADMIN_PASSWORD || process.env.SUPERADMIN_PASSWORD
const password = env.WAREHOUSE_PASSWORD || process.env.WAREHOUSE_PASSWORD

if (!superAdminPassword || !password) {
  console.error('Lengkapi .env.admin:')
  console.error('API_URL=http://127.0.0.1:8787')
  console.error('SUPERADMIN_NIK=SUPERADMIN')
  console.error('SUPERADMIN_PASSWORD=password-super-admin')
  console.error('WAREHOUSE_PASSWORD=password-bersama-semua-user')
  process.exit(1)
}

const usersPath = path.resolve(process.cwd(), process.argv[2] || 'users.json')
if (!fs.existsSync(usersPath)) {
  console.error(`File ${usersPath} tidak ditemukan.`)
  console.error('Salin scripts/users.example.json menjadi users.json lalu isi datanya.')
  process.exit(1)
}

let users
try {
  users = JSON.parse(fs.readFileSync(usersPath, 'utf-8'))
} catch (err) {
  console.error('users.json bukan JSON yang valid:', err.message)
  process.exit(1)
}

if (!Array.isArray(users) || users.length === 0) {
  console.error('users.json harus berisi array user yang tidak kosong.')
  process.exit(1)
}

const ROLE_ALIASES = {
  user: 'staff',
  staff: 'staff',
  admin: 'admin',
  'user-desktop': 'user-desktop',
  'admin-pc': 'admin-pc',
  'super-admin': 'super-admin',
}

const seen = new Set()
const prepared = []
for (const [index, user] of users.entries()) {
  const name = String(user.name ?? '').trim()
  const nik = String(user.nik ?? '').trim().replace(/\s+/g, '')
  const role = ROLE_ALIASES[String(user.role ?? 'user').trim().toLowerCase()]

  if (!name || !nik) {
    console.error(`Baris ${index + 1}: name dan nik wajib diisi.`)
    process.exit(1)
  }
  if (!/^[a-z0-9]+$/i.test(nik)) {
    console.error(`Baris ${index + 1}: NIK hanya boleh huruf dan angka.`)
    process.exit(1)
  }
  if (!role) {
    console.error(`Baris ${index + 1}: role tidak dikenal.`)
    process.exit(1)
  }
  if (seen.has(nik.toLowerCase())) {
    console.error(`Baris ${index + 1}: NIK ${nik} duplikat.`)
    process.exit(1)
  }
  seen.add(nik.toLowerCase())

  prepared.push({ name, nik, role })
}

let cookie = ''

function captureCookies(response) {
  const setCookie = response.headers.getSetCookie?.() ?? []
  if (setCookie.length === 0) return
  cookie = setCookie.map((value) => value.split(';')[0]).join('; ')
}

async function api(pathname, options = {}) {
  const response = await fetch(`${apiUrl}${pathname}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { cookie } : {}),
      ...(options.headers ?? {}),
    },
  })
  captureCookies(response)

  const text = await response.text()
  let data = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }

  if (!response.ok) {
    const message =
      data && typeof data === 'object' && data.error
        ? data.error
        : `HTTP ${response.status}`
    throw new Error(message)
  }

  return data
}

async function run() {
  console.log(`Menyiapkan ${prepared.length} akun dari ${usersPath}...`)
  console.log(`API: ${apiUrl}`)

  await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      nik: superAdminNik,
      password: superAdminPassword,
    }),
  })

  const profiles = await api('/api/profiles')
  const byNik = new Map(
    (profiles ?? []).map((profile) => [String(profile.nik ?? '').toLowerCase(), profile])
  )

  let created = 0
  let updated = 0

  for (const user of prepared) {
    const existing = byNik.get(user.nik.toLowerCase())

    if (existing) {
      await api(`/api/profiles/${existing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ approved: true, role: user.role }),
      })
      await api(`/api/admin/users/${existing.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      })
      updated += 1
      console.log(`[update] ${user.name} (${user.nik}) - ${user.role}`)
    } else {
      await api('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: user.name,
          nik: user.nik,
          password,
          role: user.role,
        }),
      })
      created += 1
      console.log(`[create] ${user.name} (${user.nik}) - ${user.role}`)
    }
  }

  await api('/api/auth/logout', { method: 'POST', body: '{}' }).catch(() => undefined)

  console.log('--------------------------------------------')
  console.log(`Selesai: ${created} akun baru, ${updated} akun diperbarui.`)
  console.log('Password bersama tersimpan di .env.admin - jangan dikomit.')
  console.log('--------------------------------------------')
}

run().catch((err) => {
  console.error('Terjadi kesalahan fatal:', err)
  process.exit(1)
})
