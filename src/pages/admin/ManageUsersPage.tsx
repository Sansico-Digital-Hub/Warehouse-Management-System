import { useCallback, useEffect, useMemo, useState, type FormEvent, type MouseEvent } from 'react'
import {
  adminCreateUser,
  adminDeleteUser,
  adminSetCompCode,
  adminSetUser,
  getProfiles,
  type Profile,
} from '../../lib/api'
import { useAuth } from '../../contexts/AuthContext'

type UserRole = Profile['role']

const ROLE_OPTIONS: Array<{ value: UserRole; label: string }> = [
  { value: 'staff', label: 'User' },
  { value: 'user-desktop', label: 'User-Desktop' },
  { value: 'admin-pc', label: 'Admin-PC' },
  { value: 'admin', label: 'Admin' },
  { value: 'super-admin', label: 'Super-Admin' },
]

const ROLE_LABELS = Object.fromEntries(
  ROLE_OPTIONS.map((option) => [option.value, option.label])
) as Record<UserRole, string>

const ALL_ROLES = ROLE_OPTIONS.map((option) => option.value)

type RolePopoverState = {
  top: number
  left: number
  search: string
  selected: UserRole[]
}

function roleSelectClass(role: UserRole): string {
  if (role === 'super-admin') return 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200'
  if (role === 'admin') return 'bg-primary-50 text-primary-700 border-primary-200'
  if (role === 'admin-pc') return 'bg-indigo-50 text-indigo-700 border-indigo-200'
  if (role === 'user-desktop') return 'bg-amber-50 text-amber-700 border-amber-200'
  return 'bg-slate-50 text-slate-600 border-slate-200'
}

export function ManageUsersPage() {
  const { user } = useAuth()
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [successNotice, setSuccessNotice] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [compCodeBusyId, setCompCodeBusyId] = useState<string | null>(null)
  const [compCodeDrafts, setCompCodeDrafts] = useState<Record<string, string>>({})
  const [globalSearch, setGlobalSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState<UserRole[] | null>(null)
  const [rolePopover, setRolePopover] = useState<RolePopoverState | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(null)

  const [usersToDelete, setUsersToDelete] = useState<Profile[] | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  const [isAddModalOpen, setIsAddModalOpen] = useState(false)
  const [newUsername, setNewUsername] = useState('')
  const [newNik, setNewNik] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [isCreating, setIsCreating] = useState(false)
  const [addError, setAddError] = useState<string | null>(null)

  const showSuccess = (msg: string) => {
    setSuccessNotice(msg)
    window.setTimeout(() => setSuccessNotice(null), 4000)
  }

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const rows = await getProfiles()
      setProfiles(
        [...rows].sort((a, b) => {
          if (a.approved !== b.approved) return a.approved ? 1 : -1
          return a.name.localeCompare(b.name)
        })
      )
      setCompCodeDrafts({})
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load user list')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const filteredProfiles = useMemo(() => {
    const query = globalSearch.trim().toLowerCase()
    return profiles.filter((row) => {
      if (query && !row.name.toLowerCase().includes(query)) return false
      if (roleFilter !== null && !roleFilter.includes(row.role)) return false
      return true
    })
  }, [profiles, globalSearch, roleFilter])

  const selectedProfiles = useMemo(
    () => profiles.filter((row) => selectedIds.includes(row.id)),
    [profiles, selectedIds]
  )

  const isProtectedRow = useCallback(
    (row: Profile) => !user?.isSuperAdmin && row.role === 'super-admin',
    [user?.isSuperAdmin]
  )

  useEffect(() => {
    const visible = new Set(
      filteredProfiles.filter((row) => !isProtectedRow(row)).map((row) => row.id)
    )
    setSelectedIds((prev) => {
      const next = prev.filter((id) => visible.has(id) && id !== user?.id)
      return next.length === prev.length ? prev : next
    })
    if (selectionAnchorId && (!visible.has(selectionAnchorId) || selectionAnchorId === user?.id)) {
      setSelectionAnchorId(null)
    }
  }, [filteredProfiles, selectionAnchorId, user?.id, isProtectedRow])

  const resetFilters = () => {
    setGlobalSearch('')
    setRoleFilter(null)
    setRolePopover(null)
  }

  const handleRowClick = (event: MouseEvent<HTMLTableRowElement>, row: Profile) => {
    if (row.id === user?.id || isProtectedRow(row)) return

    if (event.shiftKey && selectionAnchorId) {
      const start = filteredProfiles.findIndex((entry) => entry.id === selectionAnchorId)
      const end = filteredProfiles.findIndex((entry) => entry.id === row.id)
      if (start !== -1 && end !== -1) {
        const [from, to] = start < end ? [start, end] : [end, start]
        setSelectedIds(
          filteredProfiles
            .slice(from, to + 1)
            .filter((entry) => entry.id !== user?.id && !isProtectedRow(entry))
            .map((entry) => entry.id)
        )
        return
      }
    }

    const wasOnlySelected = selectedIds.length === 1 && selectedIds[0] === row.id
    setSelectedIds(wasOnlySelected ? [] : [row.id])
    setSelectionAnchorId(wasOnlySelected ? null : row.id)
  }

  const openRolePopover = (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    setRolePopover({
      top: rect.bottom + 4,
      left: Math.max(16, Math.min(rect.left, window.innerWidth - 272)),
      search: '',
      selected: roleFilter ?? ALL_ROLES,
    })
  }

  const toggleRoleValue = (value: UserRole) => {
    setRolePopover((prev) => {
      if (!prev) return prev
      const selected = prev.selected.includes(value)
        ? prev.selected.filter((item) => item !== value)
        : [...prev.selected, value]
      return { ...prev, selected }
    })
  }

  const applyRoleFilter = () => {
    if (!rolePopover) return
    if (rolePopover.selected.length === ALL_ROLES.length) {
      setRoleFilter(null)
    } else {
      setRoleFilter(rolePopover.selected)
    }
    setRolePopover(null)
  }

  const toggleSelectAllRole = () => {
    setRolePopover((prev) => {
      if (!prev) return prev
      const query = prev.search.trim().toLowerCase()
      const visible = ALL_ROLES.filter((value) =>
        (ROLE_LABELS[value] ?? value).toLowerCase().includes(query)
      )
      const allVisibleSelected =
        visible.length > 0 && visible.every((value) => prev.selected.includes(value))
      const selected = allVisibleSelected
        ? prev.selected.filter((value) => !visible.includes(value))
        : Array.from(new Set([...prev.selected, ...visible]))
      return { ...prev, selected }
    })
  }

  const rolePopoverValues = useMemo(() => {
    if (!rolePopover) return []
    const query = rolePopover.search.trim().toLowerCase()
    return ALL_ROLES.filter((value) =>
      (ROLE_LABELS[value] ?? value).toLowerCase().includes(query)
    )
  }, [rolePopover])

  const allRoleValuesSelected =
    rolePopover !== null &&
    rolePopoverValues.length > 0 &&
    rolePopoverValues.every((value) => rolePopover.selected.includes(value))

  const update = async (row: Profile, approved: boolean, role: UserRole) => {
    setBusyId(row.id)
    setError(null)
    try {
      await adminSetUser(row.id, approved, role)
      showSuccess(`${row.name}'s account has been updated.`)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user')
    } finally {
      setBusyId(null)
    }
  }

  const clearCompCodeDraft = (userId: string) => {
    setCompCodeDrafts((prev) => {
      const next = { ...prev }
      delete next[userId]
      return next
    })
  }

  const saveCompCode = async (row: Profile) => {
    const draft = compCodeDrafts[row.id]
    if (draft === undefined) return
    const current = (row.comp_code ?? '').toUpperCase()
    if (draft.trim().toUpperCase() === current) {
      clearCompCodeDraft(row.id)
      return
    }

    setCompCodeBusyId(row.id)
    setError(null)
    try {
      const saved = await adminSetCompCode(row.id, draft)
      setProfiles((prev) =>
        prev.map((profile) => (profile.id === row.id ? { ...profile, comp_code: saved } : profile))
      )
      clearCompCodeDraft(row.id)
      showSuccess(
        saved
          ? `${row.name}'s Comp Code has been updated to ${saved}.`
          : `${row.name}'s Comp Code has been cleared.`
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update Comp Code')
    } finally {
      setCompCodeBusyId(null)
    }
  }

  const openAddModal = () => {
    setNewUsername('')
    setNewNik('')
    setNewPassword('')
    setShowNewPassword(false)
    setAddError(null)
    setIsAddModalOpen(true)
  }

  const closeAddModal = () => {
    if (isCreating) return
    setIsAddModalOpen(false)
    setAddError(null)
  }

  const handleCreateUser = async (event: FormEvent) => {
    event.preventDefault()
    if (isCreating) return

    const name = newUsername.trim()
    const nik = newNik.trim().replace(/\s+/g, '')
    const password = newPassword

    if (!name || !nik || !password) {
      setAddError('All fields are required')
      return
    }
    if (!/^[a-z0-9]+$/i.test(nik)) {
      setAddError('NIK may only contain letters and numbers')
      return
    }
    if (password.length < 6) {
      setAddError('Password must be at least 6 characters')
      return
    }

    setIsCreating(true)
    setAddError(null)
    try {
      await adminCreateUser({ name, nik, password, role: 'staff' })
      setIsAddModalOpen(false)
      setNewUsername('')
      setNewNik('')
      setNewPassword('')
      setShowNewPassword(false)
      showSuccess(`Account ${name} (${nik}) has been created.`)
      await load()
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Failed to create user')
    } finally {
      setIsCreating(false)
    }
  }

  const confirmDelete = async () => {
    if (!usersToDelete?.length) return
    const targets = usersToDelete
    let failure: string | null = null
    setIsDeleting(true)
    setError(null)
    try {
      for (const target of targets) {
        await adminDeleteUser(target.id)
      }
      showSuccess(
        targets.length === 1
          ? `Account ${targets[0].name} (${targets[0].nik}) has been deleted.`
          : `${targets.length} user accounts have been deleted.`
      )
    } catch (err) {
      failure = err instanceof Error ? err.message : 'Failed to delete user'
    } finally {
      setIsDeleting(false)
      setUsersToDelete(null)
      setSelectedIds([])
      setSelectionAnchorId(null)
      await load()
      if (failure) setError(failure)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-50 text-slate-900">
      <header className="shrink-0 z-20 flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-6 py-3 shadow-xs">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-semibold text-slate-900">Manage Users</h2>
          <span className="rounded bg-blue-100 px-2.5 py-0.5 text-[11px] font-bold text-[#1E3A8A]">
            ADMIN
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative w-64">
            <span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-lg text-slate-500">
              search
            </span>
            <input
              type="search"
              value={globalSearch}
              onChange={(event) => setGlobalSearch(event.target.value)}
              placeholder="Search name..."
              className="h-12 w-full rounded-md border border-slate-300 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
            />
          </div>
          <button
            type="button"
            onClick={openAddModal}
            className="flex h-12 shrink-0 items-center gap-2 rounded-md bg-[#1E3A8A] px-4 text-sm font-semibold text-white hover:bg-blue-700"
          >
            <span className="material-symbols-outlined text-lg">person_add</span>
            <span>Add User</span>
          </button>
          <button
            type="button"
            onClick={resetFilters}
            className="h-12 shrink-0 rounded-md border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            Reset Filters
          </button>
          <button
            type="button"
            onClick={() => selectedProfiles.length > 0 && setUsersToDelete(selectedProfiles)}
            disabled={selectedProfiles.length === 0}
            className="flex h-12 shrink-0 items-center gap-2 rounded-md border border-red-200 bg-white px-4 text-sm font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-lg">delete</span>
            <span>Delete</span>
          </button>
        </div>
      </header>

      <main className="flex flex-1 min-h-0 flex-col gap-4 p-5 overflow-hidden">
        {error && (
          <div className="shrink-0 flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
            <span className="material-symbols-outlined text-base">error</span>
            <span>{error}</span>
          </div>
        )}

        {successNotice && (
          <div className="shrink-0 flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-700">
            <span className="material-symbols-outlined text-base">check_circle</span>
            <span>{successNotice}</span>
          </div>
        )}

        <div className="flex flex-1 min-h-0 flex-col overflow-hidden rounded-md border border-slate-300 bg-white">
          <div className="flex-1 min-h-0 overflow-auto">
            <table className="w-full min-w-max table-fixed border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-slate-50">
                <tr className="border-b border-slate-200">
                  <th className="border-r border-slate-200 px-2.5 py-2 text-[11px] font-bold uppercase text-slate-600">
                    Name
                  </th>
                  <th className="border-r border-slate-200 px-2.5 py-2 text-[11px] font-bold uppercase text-slate-600">
                    NIK
                  </th>
                  <th className="border-r border-slate-200 px-2.5 py-2">
                    <div className="flex items-center justify-between gap-1.5 whitespace-nowrap">
                      <span className="text-[11px] font-bold uppercase text-slate-600">Role</span>
                      <button
                        type="button"
                        onClick={openRolePopover}
                        aria-label="Filter ROLE"
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                          roleFilter !== null
                            ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                            : 'border-slate-300 bg-white text-slate-500 hover:border-[#1E3A8A] hover:text-[#1E3A8A]'
                        }`}
                      >
                        <span className="material-symbols-outlined text-sm">arrow_drop_down</span>
                      </button>
                    </div>
                  </th>
                  <th className="border-r border-slate-200 px-2.5 py-2 text-[11px] font-bold uppercase text-slate-600">
                    Comp Code
                  </th>
                  <th className="border-r border-slate-200 px-2.5 py-2 text-[11px] font-bold uppercase text-slate-600">
                    Status
                  </th>
                  <th className="px-2.5 py-2 text-[11px] font-bold uppercase text-slate-600">
                    Access
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-16 text-center text-sm text-slate-500">
                      <div className="flex flex-col items-center gap-2">
                        <span className="material-symbols-outlined animate-spin text-2xl text-[#1E3A8A]">
                          progress_activity
                        </span>
                        <span className="font-semibold">Loading users...</span>
                      </div>
                    </td>
                  </tr>
                ) : filteredProfiles.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-16 text-center text-sm text-slate-500">
                      <div className="flex flex-col items-center gap-2">
                        <span className="material-symbols-outlined text-4xl text-slate-300">
                          table_rows
                        </span>
                        <p className="font-bold text-slate-700">
                          {profiles.length === 0
                            ? 'No registered users yet.'
                            : 'No users match your filters.'}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredProfiles.map((row) => {
                    const isSelf = row.id === user?.id
                    const protectedRow = isProtectedRow(row)
                    const isSelected = selectedIds.includes(row.id)
                    const busy = busyId === row.id
                    const compCodeEligible =
                      row.role === 'super-admin' || row.role === 'admin' || row.role === 'admin-pc'
                    const compCodeBusy = compCodeBusyId === row.id
                    return (
                      <tr
                        key={row.id}
                        onClick={(event) => handleRowClick(event, row)}
                        aria-selected={isSelected}
                        className={`h-9 select-none ${
                          isSelf || protectedRow ? 'cursor-default' : 'cursor-pointer'
                        } ${
                          isSelected
                            ? 'bg-blue-100'
                            : row.approved
                              ? 'bg-white hover:bg-slate-50'
                              : 'bg-amber-50/60 hover:bg-amber-50'
                        }`}
                      >
                        <td className="border-r border-slate-200 px-2.5 py-1 text-left text-xs font-semibold text-slate-900 whitespace-nowrap">
                          {row.name}
                        </td>
                        <td className="border-r border-slate-200 px-2.5 py-1 text-left text-xs text-slate-600 whitespace-nowrap">
                          {row.nik}
                        </td>
                        <td className="border-r border-slate-200 px-2.5 py-1 text-left whitespace-nowrap">
                          <select
                            value={row.role}
                            disabled={busy || isSelf || protectedRow}
                            onClick={(event) => event.stopPropagation()}
                            onChange={(event) =>
                              void update(row, row.approved, event.target.value as UserRole)
                            }
                            className={`cursor-pointer rounded-lg border px-2 py-1 text-xs font-bold uppercase disabled:cursor-not-allowed disabled:opacity-50 ${roleSelectClass(row.role)}`}
                          >
                            {ROLE_OPTIONS.map((option) => (
                              <option
                                key={option.value}
                                value={option.value}
                                disabled={option.value === 'super-admin' && !user?.isSuperAdmin}
                              >
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td
                          className="border-r border-slate-200 px-2.5 py-1 text-left whitespace-nowrap"
                          onClick={(event) => event.stopPropagation()}
                        >
                          {compCodeEligible ? (
                            <input
                              value={compCodeDrafts[row.id] ?? row.comp_code ?? ''}
                              maxLength={6}
                              disabled={compCodeBusy || !user?.isSuperAdmin}
                              placeholder="Set code"
                              aria-label={`Comp Code for ${row.name}`}
                              title="6-character CompName prefix for label unique codes"
                              onClick={(event) => event.stopPropagation()}
                              onChange={(event) =>
                                setCompCodeDrafts((prev) => ({
                                  ...prev,
                                  [row.id]: event.target.value
                                    .toUpperCase()
                                    .replace(/[^A-Z0-9-]/g, '')
                                    .slice(0, 6),
                                }))
                              }
                              onBlur={() => void saveCompCode(row)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault()
                                  event.currentTarget.blur()
                                }
                              }}
                              className="w-24 rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-xs uppercase text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A] disabled:cursor-not-allowed disabled:bg-slate-100 disabled:opacity-60"
                            />
                          ) : (
                            <span className="text-xs text-slate-400">-</span>
                          )}
                        </td>
                        <td className="border-r border-slate-200 px-2.5 py-1 text-left whitespace-nowrap">
                          {row.approved ? (
                            <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                              <span className="material-symbols-outlined text-sm">check_circle</span>
                              <span>Approved</span>
                            </span>
                          ) : (
                            <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                              Pending
                            </span>
                          )}
                        </td>
                        <td className="px-2.5 py-1 text-left whitespace-nowrap">
                          {isSelf ? (
                            <span className="text-xs text-slate-400">Your account</span>
                          ) : protectedRow ? (
                            <span className="text-xs text-slate-400">Super-Admin only</span>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={(event) => {
                                event.stopPropagation()
                                void update(row, !row.approved, row.role)
                              }}
                              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition"
                            >
                              {busy ? 'Working...' : row.approved ? 'Revoke access' : 'Approve'}
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-auto shrink-0 flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2">
            <span className="text-xs text-slate-600 tabular-nums">
              Showing {filteredProfiles.length} / {profiles.length} users
            </span>
          </div>
        </div>
      </main>

      {rolePopover && (
        <>
          <button
            type="button"
            aria-label="Close role filter"
            onClick={() => setRolePopover(null)}
            className="fixed inset-0 z-40 cursor-default"
          />
          <div
            className="fixed z-50 flex w-64 flex-col gap-2.5 rounded-md border border-slate-300 bg-white p-3 shadow-xl"
            style={{ top: rolePopover.top, left: rolePopover.left }}
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
              <span className="text-[11px] font-bold uppercase text-slate-900">Filter: ROLE</span>
              <button
                type="button"
                onClick={() => setRolePopover(null)}
                aria-label="Close filter"
                className="text-slate-500 hover:text-slate-900"
              >
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>

            <div className="relative">
              <span className="material-symbols-outlined pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-base text-slate-500">
                search
              </span>
              <input
                type="text"
                value={rolePopover.search}
                onChange={(event) =>
                  setRolePopover((prev) => prev && { ...prev, search: event.target.value })
                }
                placeholder="Search values..."
                className="w-full rounded border border-slate-300 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
              />
            </div>

            <div className="flex max-h-44 flex-col gap-1 overflow-y-auto rounded border border-slate-200 bg-slate-50/50 p-1.5">
              {rolePopoverValues.length === 0 ? (
                <p className="p-2 text-center text-xs text-slate-500">No values</p>
              ) : (
                rolePopoverValues.map((value) => (
                  <label
                    key={value}
                    className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs text-slate-900 hover:bg-white"
                  >
                    <input
                      type="checkbox"
                      checked={rolePopover.selected.includes(value)}
                      onChange={() => toggleRoleValue(value)}
                      className="h-3.5 w-3.5 rounded border-slate-300 accent-[#1E3A8A]"
                    />
                    <span className="truncate">{ROLE_LABELS[value] ?? value}</span>
                  </label>
                ))
              )}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-1.5">
              <button
                type="button"
                onClick={toggleSelectAllRole}
                className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
              >
                {allRoleValuesSelected ? 'Unselect All' : 'Select All'}
              </button>
              <button
                type="button"
                onClick={applyRoleFilter}
                className="rounded bg-[#1E3A8A] px-3 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
              >
                Apply
              </button>
            </div>
          </div>
        </>
      )}

      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white border border-border rounded-3xl max-w-sm w-full p-6 shadow-2xl flex flex-col gap-4 animate-pop-in">
            <h3 className="font-bold text-base text-ink">Add User</h3>

            {addError && (
              <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-semibold text-red-700">
                <span className="material-symbols-outlined text-base">error</span>
                <span>{addError}</span>
              </div>
            )}

            <form onSubmit={(event) => void handleCreateUser(event)} className="flex flex-col gap-3.5">
              <div>
                <label
                  htmlFor="add-user-username"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  Username
                </label>
                <input
                  id="add-user-username"
                  type="text"
                  autoComplete="off"
                  value={newUsername}
                  onChange={(event) => setNewUsername(event.target.value)}
                  disabled={isCreating}
                  className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-900 focus:border-[#1E3A8A] focus:outline-none focus:ring-1 focus:ring-[#1E3A8A] disabled:opacity-50"
                />
              </div>

              <div>
                <label
                  htmlFor="add-user-nik"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  NIK
                </label>
                <input
                  id="add-user-nik"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={newNik}
                  onChange={(event) => setNewNik(event.target.value)}
                  disabled={isCreating}
                  className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm font-medium text-slate-900 focus:border-[#1E3A8A] focus:outline-none focus:ring-1 focus:ring-[#1E3A8A] disabled:opacity-50"
                />
              </div>

              <div>
                <label
                  htmlFor="add-user-password"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="add-user-password"
                    type={showNewPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                    disabled={isCreating}
                    className="h-11 w-full rounded-xl border border-slate-300 bg-white pl-3.5 pr-11 text-sm font-medium text-slate-900 focus:border-[#1E3A8A] focus:outline-none focus:ring-1 focus:ring-[#1E3A8A] disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-900"
                  >
                    <span className="material-symbols-outlined text-lg">
                      {showNewPassword ? 'visibility_off' : 'visibility'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={isCreating}
                  onClick={closeAddModal}
                  className="min-h-[36px] px-4 bg-slate-100 text-ink rounded-xl text-xs font-bold hover:bg-slate-200 transition disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isCreating}
                  className="min-h-[36px] px-4 bg-[#1E3A8A] text-white rounded-xl text-xs font-bold hover:bg-blue-700 transition shadow-sm flex items-center gap-1.5 disabled:opacity-50"
                >
                  {isCreating && (
                    <span className="material-symbols-rounded text-xs animate-spin">
                      progress_activity
                    </span>
                  )}
                  <span>{isCreating ? 'Saving...' : 'Add User'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {usersToDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white border border-border rounded-3xl max-w-sm w-full p-6 shadow-2xl flex flex-col gap-4 animate-pop-in">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-danger-light text-danger flex items-center justify-center shrink-0">
                <span className="material-symbols-rounded text-2xl">warning</span>
              </div>
              <div>
                <h3 className="font-bold text-base text-ink">Delete User?</h3>
                <p className="text-xs text-ink-secondary mt-1 leading-relaxed">
                  {usersToDelete.length === 1 ? (
                    <>
                      User <strong>{usersToDelete[0].name}</strong> (NIK:{' '}
                      <strong>{usersToDelete[0].nik}</strong>) will be permanently deleted from
                      the system and database.
                    </>
                  ) : (
                    <>
                      <strong>{usersToDelete.length}</strong> selected users will be permanently
                      deleted from the system and database.
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setUsersToDelete(null)}
                className="min-h-[36px] px-4 bg-slate-100 text-ink rounded-xl text-xs font-bold hover:bg-slate-200 transition"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void confirmDelete()}
                className="min-h-[36px] px-4 bg-danger text-white rounded-xl text-xs font-bold hover:bg-red-700 transition shadow-sm flex items-center gap-1.5"
              >
                {isDeleting && (
                  <span className="material-symbols-rounded text-xs animate-spin">
                    progress_activity
                  </span>
                )}
                <span>{isDeleting ? 'Deleting...' : 'Yes, Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
