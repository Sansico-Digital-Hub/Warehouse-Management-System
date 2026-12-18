# Plan: Login (NIK + Password), Sign-up (Name), Update Data for All Admins

## Goal

1. Login only requires **NIK + Password** (remove Name from login).
2. Sign-up/Register still requires **Name + NIK + Password**.
3. The **Update Data** page is available to all admin roles: `admin`, `admin-pc`, and `super-admin`.

---

## 1. Login = NIK + Password only

### Frontend

- **`src/pages/auth/LoginPage.tsx`**
  - Remove the `name` state.
  - Remove the Name input block (around lines 130-142).
  - Remove `name` from the submit validation (`if (!name.trim() || ...)`).
  - Call `signIn(nik, password)` instead of `signIn(name, nik, password)`.

- **`src/contexts/AuthContext.tsx`**
  - Change `signIn` signature to `(nik: string, password: string)` in:
    - the `AuthContextValue` interface,
    - the default context value,
    - the `useCallback` implementation.
  - Remove the `name` requirement check (`if (!cleanName || ...)`).
  - Remove the post-login server name comparison:
    ```ts
    const serverName = normalizeName(data.user.name)
    if (serverName !== normalizeName(cleanName)) { ... }
    ```
  - Remove the now-unused `normalizeName` import.

- **`src/lib/auth.ts`**
  - Update `describeAuthError` message from `'Invalid name, NIK, or password.'` to `'Invalid NIK or password.'` (currently unused, keep consistent).

### Backend

- **`server/src/routes/auth.ts`**
  - `loginSchema`: drop the `name` field, keep `nik` and `password`.
  - `/api/auth/login`:
    - Remove `const name = normalizeName(body.name)`.
    - Remove the `normalizeName(credentials.name) !== name` check.
    - Keep NIK lookup, password verify, approval check, legacy hash upgrade, rate limiting, and session issuing.
    - Change error text to `'Invalid NIK or password.'`.

---

## 2. Sign-up keeps Name (verify only, no functional change)

- **`src/pages/auth/SignUpPage.tsx`**: Name + NIK + Password + Confirm Password remain required.
- **`server/src/routes/auth.ts` `signupSchema`**: `name`, `nik`, `password` remain required.
- No changes needed beyond confirming the above.

---

## 3. Update Data page for all admins (admin, admin-pc, super-admin)

### Frontend

- **`src/App.tsx`**
  - Route `/admin/update-data`: remove the `superAdminOnly` wrapper so it inherits the parent `requireAdminArea` guard (which already allows `admin`, `admin-pc`, `super-admin`).

- **`src/components/AdminLayout.tsx`**
  - Add the "Update Data" nav item (`/admin/update-data`, icon `database`) to:
    - `ADMIN_NAV_ITEMS`
    - `ADMIN_PC_NAV_ITEMS`
  - It already exists in `SUPER_ADMIN_NAV_ITEMS`.

- **`src/pages/admin/UpdateDataPage.tsx`**
  - Change the role badge from `SUPER-ADMIN` to `ADMIN`.

### Backend

- **`server/src/auth/middleware.ts`**
  - Add dedicated role groups:
    ```ts
    export const BARCODE_ROLES = ['staff', 'user-desktop', 'admin', 'admin-pc', 'super-admin'] as const
    export const BARCODE_WRITE_ROLES = ['admin', 'admin-pc', 'super-admin'] as const
    export const requireBarcodeAccess = requireRole(...BARCODE_ROLES)
    export const requireBarcodeWrite = requireRole(...BARCODE_WRITE_ROLES)
    ```
  - Do **not** add `admin-pc` to `OPERATIONAL_ROLES` or `ADMIN_ROLES` (would over-grant access to items, locators, logs, user management, etc.).

- **`server/src/routes/parts.ts`**
  - `GET /api/barcode-data`: use `requireBarcodeAccess` (preserves staff/user-desktop/admin/super-admin + adds admin-pc).
  - `POST /api/barcode-data`: use `requireBarcodeWrite`.
  - `PUT /api/barcode-data`: use `requireBarcodeWrite`.
  - `PATCH /api/barcode-data/needs-md`: use `requireBarcodeWrite`.
  - `POST /api/barcode-data/delete`: use `requireBarcodeWrite`.
  - `POST /api/barcode-data/upsert`: use `requireBarcodeWrite`.

### Database (RLS)

Writes go through `withUser` (`set local role authenticated`), so RLS applies.

- **Migration `supabase/migrations/003_update_data_admin_access.sql`** (merged into `000_main_query.sql`; file kept for reference)
  - Add helper `public.is_parts_admin()` returning true for approved `admin`, `admin-pc`, or `super-admin`.
  - Update `parts_master_admin_write` policy to use `public.is_parts_admin()`.
  - Do **not** broaden `public.is_admin()` (it would over-grant `admin-pc` on other tables).

- **`supabase/migrations/000_main_query.sql`** and **`000_main_query_supabase.sql`**
  - Mirror the policy/helper change so fresh installs are correct.

---

## 4. Tests & Verification

- **`server/src/routes/routes.test.ts`**
  - Update the admin-pc restriction test:
    - Remove `/api/barcode-data` from the blocked endpoints list.
    - Assert admin-pc can `GET /api/barcode-data` and write (e.g. `POST /api/barcode-data`).
    - Keep other admin-only endpoints blocked for admin-pc.

- Run:
  ```bash
  npm --prefix server test
  npm --prefix server run typecheck
  npm test
  npm run build
  ```

---

## 5. Name Is Still Recorded in Logs (No Extra Work Needed)

Removing the Name field from **login** does not affect logging. The recorded name never comes from the login form; it comes from the user's `profiles.name` row (set at sign-up or when an admin creates the user), resolved via the authenticated user ID.

- JWT/session still carries `name` from the profile: `server/src/routes/auth.ts:145`, `server/src/auth/jwt.ts:18`
- DB log functions write `user_name` by selecting `profiles.name` for the current user: `supabase/migrations/000_main_query.sql:506`, `:1614`, `:1922` (and `log_entry.user_name`)
- Admin audit log stores `actor_id` only (`supabase/migrations/002_api_hardening.sql:8`, merged into `000_main_query.sql`); the name is resolved by joining `profiles` when displayed.
- Frontend resolves actor names from `profiles` too: `src/lib/api.ts:411-457`

The only thing removed is the extra "typed name must match profile name" check (`server/src/routes/auth.ts:172`, `src/contexts/AuthContext.tsx:164`). Nothing else needs to change for logs.

---

## 6. Optional

- Update `flow.md` / `README.md` references to name-based login so docs match the new NIK + Password login.

---

## 7. Single Migration File (Done)

`001_api_auth.sql`, `002_api_hardening.sql`, and `003_update_data_admin_access.sql` are now appended into `000_main_query.sql`. A fresh PostgreSQL install only needs:

1. Run `supabase/migrations/000_main_query.sql` once in pgAdmin on database `wms`.
2. Run `alter role wms_api with login password '<password>'` with the same password used in `server/.env` `DATABASE_URL`.
3. Start the API and frontend.

`001`–`003` remain in the repo as reference but are no longer required. `docker-compose.yml` mounts only `000_main_query.sql`.

Early `alter table public.items add column if not exists ...` statements were added in `000` so re-running the script does not fail at `idx_items_status` before `status` is created.
