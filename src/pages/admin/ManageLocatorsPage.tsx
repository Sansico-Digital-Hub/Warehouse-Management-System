import { useCallback, useEffect, useMemo, useState, type MouseEvent } from 'react'
import {
  adminDeleteLocator,
  getLocatorSummaries,
  setLocatorCapacity,
  type LocatorSummary,
} from '../../lib/api'

export function ManageLocatorsPage() {
  const [locators, setLocators] = useState<LocatorSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [successNotice, setSuccessNotice] = useState<string | null>(null)
  const [globalSearch, setGlobalSearch] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(null)

  const [editing, setEditing] = useState<LocatorSummary | null>(null)
  const [capacityInput, setCapacityInput] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const [locatorsToDelete, setLocatorsToDelete] = useState<LocatorSummary[] | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  const showSuccess = (msg: string) => {
    setSuccessNotice(msg)
    window.setTimeout(() => setSuccessNotice(null), 4000)
  }

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const rows = await getLocatorSummaries()
      setLocators([...rows].sort((a, b) => a.code.localeCompare(b.code)))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load locator list')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const filteredLocators = useMemo(() => {
    const query = globalSearch.trim().toLowerCase()
    if (!query) return locators
    return locators.filter((row) => row.code.toLowerCase().includes(query))
  }, [locators, globalSearch])

  const selectedLocators = useMemo(
    () => locators.filter((row) => selectedIds.includes(row.id)),
    [locators, selectedIds]
  )

  const selectedLocator = selectedLocators.length === 1 ? selectedLocators[0] : null

  useEffect(() => {
    const visible = new Set(filteredLocators.map((row) => row.id))
    setSelectedIds((prev) => {
      const next = prev.filter((id) => visible.has(id))
      return next.length === prev.length ? prev : next
    })
    if (selectionAnchorId && !visible.has(selectionAnchorId)) {
      setSelectionAnchorId(null)
    }
  }, [filteredLocators, selectionAnchorId])

  const handleRowClick = (event: MouseEvent<HTMLTableRowElement>, row: LocatorSummary) => {
    if (event.shiftKey && selectionAnchorId) {
      const start = filteredLocators.findIndex((entry) => entry.id === selectionAnchorId)
      const end = filteredLocators.findIndex((entry) => entry.id === row.id)
      if (start !== -1 && end !== -1) {
        const [from, to] = start < end ? [start, end] : [end, start]
        setSelectedIds(filteredLocators.slice(from, to + 1).map((entry) => entry.id))
        return
      }
    }

    const wasOnlySelected = selectedIds.length === 1 && selectedIds[0] === row.id
    setSelectedIds(wasOnlySelected ? [] : [row.id])
    setSelectionAnchorId(wasOnlySelected ? null : row.id)
  }

  const resetFilters = () => {
    setGlobalSearch('')
  }

  const openCapacityModal = (locator: LocatorSummary) => {
    setEditing(locator)
    setCapacityInput(String(locator.max_capacity))
    setError(null)
  }

  const saveCapacity = async () => {
    if (!editing) return
    const nextCapacity = Number(capacityInput)
    if (!Number.isInteger(nextCapacity) || nextCapacity <= 0) {
      setError('Capacity must be a positive whole number.')
      return
    }
    setIsSaving(true)
    setError(null)
    try {
      await setLocatorCapacity(editing.id, nextCapacity)
      showSuccess(`Capacity for ${editing.code} has been updated to ${nextCapacity}.`)
      setEditing(null)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update capacity')
    } finally {
      setIsSaving(false)
    }
  }

  const confirmDelete = async () => {
    if (!locatorsToDelete?.length) return
    const targets = locatorsToDelete
    let failure: string | null = null
    setIsDeleting(true)
    setError(null)
    try {
      for (const target of targets) {
        await adminDeleteLocator(target.id)
      }
      showSuccess(
        targets.length === 1
          ? `Locator ${targets[0].code} has been deleted.`
          : `${targets.length} locators have been deleted.`
      )
    } catch (err) {
      failure = err instanceof Error ? err.message : 'Failed to delete locator'
    } finally {
      setIsDeleting(false)
      setLocatorsToDelete(null)
      setSelectedIds([])
      setSelectionAnchorId(null)
      await load()
      if (failure) setError(failure)
    }
  }

  const formatNumber = (value: number) =>
    value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')

  const nextCapacity = Number(capacityInput)
  const capacityBelowUsed =
    editing !== null &&
    Number.isInteger(nextCapacity) &&
    nextCapacity > 0 &&
    nextCapacity < editing.used_capacity

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-50 text-slate-900">
      <header className="shrink-0 z-20 flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-6 py-3 shadow-xs">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-semibold text-slate-900">Manage Locator</h2>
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
              placeholder="Search code..."
              className="h-12 w-full rounded-md border border-slate-300 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
            />
          </div>
          <button
            type="button"
            onClick={resetFilters}
            className="h-12 shrink-0 rounded-md border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            Reset Filters
          </button>
          <button
            type="button"
            onClick={() => selectedLocator && openCapacityModal(selectedLocator)}
            disabled={!selectedLocator}
            className="flex h-12 shrink-0 items-center gap-2 rounded-md border border-[#1E3A8A] bg-white px-4 text-sm font-semibold text-[#1E3A8A] hover:bg-blue-50 disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-lg">edit</span>
            <span>Edit</span>
          </button>
          <button
            type="button"
            onClick={() => selectedLocators.length > 0 && setLocatorsToDelete(selectedLocators)}
            disabled={selectedLocators.length === 0}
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
                    Code
                  </th>
                  <th className="border-r border-slate-200 px-2.5 py-2 text-[11px] font-bold uppercase text-slate-600">
                    Description
                  </th>
                  <th className="border-r border-slate-200 px-2.5 py-2 text-center text-[11px] font-bold uppercase text-slate-600">
                    Used
                  </th>
                  <th className="border-r border-slate-200 px-2.5 py-2 text-center text-[11px] font-bold uppercase text-slate-600">
                    Capacity
                  </th>
                  <th className="px-2.5 py-2 text-center text-[11px] font-bold uppercase text-slate-600">
                    Available
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-16 text-center text-sm text-slate-500">
                      <div className="flex flex-col items-center gap-2">
                        <span className="material-symbols-outlined animate-spin text-2xl text-[#1E3A8A]">
                          progress_activity
                        </span>
                        <span className="font-semibold">Loading locators...</span>
                      </div>
                    </td>
                  </tr>
                ) : filteredLocators.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-16 text-center text-sm text-slate-500">
                      <div className="flex flex-col items-center gap-2">
                        <span className="material-symbols-outlined text-4xl text-slate-300">
                          table_rows
                        </span>
                        <p className="font-bold text-slate-700">
                          {locators.length === 0
                            ? 'No locators yet.'
                            : 'No locators match your search.'}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredLocators.map((row) => {
                    const overCapacity = row.used_capacity > row.max_capacity
                    const isSelected = selectedIds.includes(row.id)
                    return (
                      <tr
                        key={row.id}
                        onClick={(event) => handleRowClick(event, row)}
                        aria-selected={isSelected}
                        className={`h-9 cursor-pointer select-none ${
                          isSelected ? 'bg-blue-50/60' : 'bg-white hover:bg-slate-50'
                        }`}
                      >
                        <td className="border-r border-slate-200 px-2.5 py-1 text-left font-mono text-[11px] font-bold text-slate-900 whitespace-nowrap">
                          {row.code}
                        </td>
                        <td
                          className="max-w-[360px] truncate border-r border-slate-200 px-2.5 py-1 text-left text-xs text-slate-700"
                          title={row.description ?? ''}
                        >
                          {row.description || '—'}
                        </td>
                        <td className="border-r border-slate-200 px-2.5 py-1 text-center font-mono text-[11px] font-semibold tabular-nums whitespace-nowrap">
                          {formatNumber(row.used_capacity)}
                        </td>
                        <td className="border-r border-slate-200 px-2.5 py-1 text-center font-mono text-[11px] font-semibold tabular-nums whitespace-nowrap">
                          {formatNumber(row.max_capacity)}
                        </td>
                        <td
                          className={`px-2.5 py-1 text-center font-mono text-[11px] font-semibold tabular-nums whitespace-nowrap ${
                            overCapacity ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          {formatNumber(row.available_capacity)}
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
              Showing {filteredLocators.length} / {locators.length} locators
            </span>
          </div>
        </div>
      </main>

      {editing && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white border border-border rounded-3xl max-w-sm w-full p-6 shadow-2xl flex flex-col gap-4 animate-pop-in">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-primary-50 text-primary-700 flex items-center justify-center shrink-0">
                <span className="material-symbols-rounded text-2xl">straighten</span>
              </div>
              <div>
                <h3 className="font-bold text-base text-ink">Set Capacity</h3>
                <p className="text-xs text-ink-secondary mt-1 leading-relaxed">
                  Locator <strong>{editing.code}</strong> currently holds{' '}
                  <strong>{formatNumber(editing.used_capacity)}</strong> pcs.
                </p>
              </div>
            </div>

            <label className="flex flex-col gap-1 text-xs font-semibold text-ink-secondary">
              Maximum capacity
              <input
                type="number"
                min={1}
                step={1}
                value={capacityInput}
                onChange={(e) => setCapacityInput(e.target.value)}
                className="min-h-[40px] px-3 rounded-xl border border-border text-sm font-semibold text-ink focus:outline-none focus:ring-2 focus:ring-primary-500"
              />
            </label>

            {capacityBelowUsed && (
              <div className="rounded-xl border border-warning/30 bg-warning-light p-3 text-[11px] font-semibold text-warning flex items-start gap-2">
                <span className="material-symbols-rounded text-base">warning</span>
                <span>
                  Capacity is below the current stock. New inbound and move requests will be
                  blocked until usage drops below this value.
                </span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setEditing(null)}
                className="min-h-[36px] px-4 bg-slate-100 text-ink rounded-xl text-xs font-bold hover:bg-slate-200 transition"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void saveCapacity()}
                className="min-h-[36px] px-4 bg-primary-600 text-white rounded-xl text-xs font-bold hover:bg-primary-700 transition shadow-sm flex items-center gap-1.5 disabled:opacity-50"
              >
                {isSaving && (
                  <span className="material-symbols-rounded text-xs animate-spin">
                    progress_activity
                  </span>
                )}
                <span>{isSaving ? 'Saving...' : 'Save'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {locatorsToDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white border border-border rounded-3xl max-w-sm w-full p-6 shadow-2xl flex flex-col gap-4 animate-pop-in">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-danger-light text-danger flex items-center justify-center shrink-0">
                <span className="material-symbols-rounded text-2xl">warning</span>
              </div>
              <div>
                <h3 className="font-bold text-base text-ink">Delete Locator?</h3>
                <p className="text-xs text-ink-secondary mt-1 leading-relaxed">
                  {locatorsToDelete.length === 1 ? (
                    <>
                      Locator <strong>{locatorsToDelete[0].code}</strong> will be removed from the
                      active locator list. The locator will only be deleted when it no longer has
                      active items.
                    </>
                  ) : (
                    <>
                      <strong>{locatorsToDelete.length}</strong> selected locators will be removed
                      from the active locator list. A locator will only be deleted when it no
                      longer has active items.
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setLocatorsToDelete(null)}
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
