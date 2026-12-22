import { useEffect, useMemo, useState } from 'react'
import { PrintLogPanel } from '../../components/PrintLogPanel'
import { SearchableSelect } from '../../components/SearchableSelect'
import { ThermalPrintRoot } from '../../components/ThermalPrintRoot'
import { useAuth } from '../../contexts/AuthContext'
import { useThermalPrint } from '../../hooks/useThermalPrint'
import {
  createPrintLabels,
  findRecentLabelUniques,
  getPartsMaster,
  type PartMaster,
} from '../../lib/api'
import {
  buildLabelPayload,
  buildPrintPlan,
  formatMonthLabel,
  generateLabelUnique,
  labelPartForPrint,
  normalizeCompCode,
  validatePrintItem,
  type LabelMode,
  type PlannedLabel,
} from '../../lib/label'

interface QueueRow extends PlannedLabel {
  id: string
  description: string | null
}

const QUEUE_STORAGE_KEY = 'wms.thermalPrintQueue'

function loadStoredQueue(): QueueRow[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem(QUEUE_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (entry): entry is QueueRow =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as QueueRow).id === 'string' &&
        typeof (entry as QueueRow).part === 'string' &&
        typeof (entry as QueueRow).qty === 'number' &&
        typeof (entry as QueueRow).copies === 'number' &&
        ((entry as QueueRow).mode === 'Normal' || (entry as QueueRow).mode === 'RE') &&
        typeof (entry as QueueRow).uniqueCode === 'string' &&
        typeof (entry as QueueRow).payload === 'string' &&
        typeof (entry as QueueRow).copyIndex === 'number'
    )
  } catch {
    return []
  }
}

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random()}`
}

const UNIQUE_WINDOW_MS = 24 * 60 * 60 * 1000

/**
 * Generates fresh unique codes for the whole queue, then screens them against
 * the `labels` table for the last 24 hours. Any code that already exists is
 * replaced with a brand-new code so printed data never becomes ambiguous.
 */
async function replaceDuplicateUniques(rows: QueueRow[], compCode: string): Promise<QueueRow[]> {
  const since = new Date(Date.now() - UNIQUE_WINDOW_MS).toISOString()
  const used = new Set<string>()

  const screened = rows.map((row) => {
    const uniqueCode = generateLabelUnique(used, new Date(), compCode)
    const printName = row.mdCode ? labelPartForPrint(row) : (row.printName ?? labelPartForPrint(row))
    used.add(uniqueCode)
    return {
      ...row,
      printName,
      uniqueCode,
      payload: buildLabelPayload({ part: printName, qty: row.qty }, uniqueCode),
    }
  })

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const existing = await findRecentLabelUniques(
      screened.map((row) => row.uniqueCode),
      since
    )
    const duplicates = screened.filter((row) => existing.has(row.uniqueCode.toUpperCase()))
    if (duplicates.length === 0) break
    for (const row of duplicates) {
      const uniqueCode = generateLabelUnique(used, new Date(), compCode)
      const printName = row.mdCode
        ? labelPartForPrint(row)
        : (row.printName ?? labelPartForPrint(row))
      used.add(uniqueCode)
      row.printName = printName
      row.uniqueCode = uniqueCode
      row.payload = buildLabelPayload({ part: printName, qty: row.qty }, uniqueCode)
    }
  }

  return screened
}

export function BuatLabelPage() {
  const { user, refreshProfile } = useAuth()
  const isAdminPc = !!user?.isAdminPc
  const roleLabel = user?.isSuperAdmin ? 'SUPER-ADMIN' : isAdminPc ? 'ADMIN-PC' : 'ADMIN'
  const compCode = normalizeCompCode(user?.compCode ?? '') ?? ''
  const [parts, setParts] = useState<PartMaster[]>([])
  const [selectedPart, setSelectedPart] = useState('')
  const [qty, setQty] = useState('400')
  const [copies, setCopies] = useState('1')
  const [mode, setMode] = useState<LabelMode>('Normal')
  const [mdCode, setMdCode] = useState('')
  const [queue, setQueue] = useState<QueueRow[]>(() => loadStoredQueue())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [isLogOpen, setIsLogOpen] = useState(false)
  const { print, job } = useThermalPrint()

  useEffect(() => {
    void refreshProfile()
  }, [refreshProfile])

  useEffect(() => {
    if (typeof localStorage === 'undefined') return
    try {
      localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue))
    } catch {
      // Ignore storage quota or access errors
    }
  }, [queue])

  useEffect(() => {
    let isCurrent = true
    getPartsMaster()
      .then((data) => {
        if (!isCurrent) return
        setParts(data)
        setSelectedPart((previous) => previous || data[0]?.part || '')
      })
      .catch((err: unknown) => {
        if (!isCurrent) return
        setError(err instanceof Error ? err.message : 'Failed to load parts master')
      })
    return () => {
      isCurrent = false
    }
  }, [])

  const selected = useMemo(
    () => parts.find((part) => part.part === selectedPart) ?? null,
    [parts, selectedPart]
  )

  useEffect(() => {
    if (selected) setQty(String(selected.qty))
    setMdCode('')
  }, [selected?.part])

  const partOptions = useMemo(
    () =>
      parts.map((part) => ({
        value: part.part,
        label: `${part.part} — ${part.description ?? 'No description'}`,
        sublabel: part.description ?? undefined,
      })),
    [parts]
  )

  const previewPayload = useMemo(() => {
    if (queue.length > 0) return queue[queue.length - 1].payload
    if (!compCode || !selected || !selectedPart.trim()) return ''
    const item = {
      part: selectedPart,
      qty: Number(qty),
      copies: Number(copies),
      mode,
      needsMd: !!selected.needs_md,
      mdCode: selected.needs_md ? mdCode.trim() : null,
    }
    if (validatePrintItem(item, parts)) return ''
    const unique = generateLabelUnique(undefined, new Date(), compCode)
    return buildLabelPayload(item, unique)
  }, [queue, compCode, selected, selectedPart, qty, copies, mode, mdCode, parts])

  async function addToQueue() {
    setError(null)
    if (!compCode) {
      setError('Comp Code belum diatur untuk akun ini. Minta super-admin mengisi Comp Code di Manage Users.')
      return
    }
    const item = {
      part: selectedPart,
      qty: Number(qty),
      copies: Number(copies),
      mode,
      needsMd: !!selected?.needs_md,
      mdCode: selected?.needs_md ? mdCode.trim() : null,
      fromLoc: selected?.from_loc ?? null,
      toLoc: selected?.to_loc ?? null,
      monthLabel: formatMonthLabel(),
    }
    const validation = validatePrintItem(item, parts)
    if (validation) {
      setError(validation)
      return
    }

    const planned = buildPrintPlan(
      [item],
      new Set(queue.map((row) => row.uniqueCode)),
      compCode
    )
    const rows = planned.map((row) => ({
      ...row,
      id: makeId(),
      description: selected?.description ?? null,
    }))
    setQueue((previous) => [...previous, ...rows])
    setCopies('1')
  }

  function removeRow(id: string) {
    setQueue((previous) => previous.filter((row) => row.id !== id))
  }

  function resetQueue() {
    setQueue([])
    setError(null)
  }

  async function handlePrint() {
    if (queue.length === 0) {
      setError('Add at least one label to the list before printing')
      return
    }
    setError(null)
    setBusy(true)

    try {
      const freshProfile = await refreshProfile()
      const activeCompCode = normalizeCompCode(freshProfile?.compCode ?? compCode) ?? ''
      if (!activeCompCode) {
        setError('Comp Code belum diatur untuk akun ini. Minta super-admin mengisi Comp Code di Manage Users.')
        return
      }

      let freshQueue: QueueRow[]
      try {
        freshQueue = await replaceDuplicateUniques(queue, activeCompCode)
      } catch (err) {
        setError(
          `Failed to verify unique codes: ${err instanceof Error ? err.message : 'unknown error'}`
        )
        return
      }
      setQueue(freshQueue)

      try {
        await createPrintLabels({ stationCode: activeCompCode, items: freshQueue })
      } catch (err) {
        setError(
          `Label printed, but failed to save: ${err instanceof Error ? err.message : 'unknown error'}`
        )
      }

      const started = await print({
        locatorCode: activeCompCode,
        headerLabel: 'STATION',
        labelSize: '80-roll',
        items: freshQueue.map((row) => ({
          item_name: row.printName ?? row.part,
          qty: row.qty,
          unique_id: row.uniqueCode,
          payload: row.payload,
          md_label: row.monthLabel?.trim() || null,
          description: row.description ?? null,
          fromLoc: row.fromLoc ?? null,
          toLoc: row.toLoc ?? null,
        })),
      })
      if (!started) {
        setError('No label with a Unique Code available to print')
      } else {
        setQueue([])
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to print labels')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-50 text-slate-900">
      <header className="shrink-0 z-20 flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-6 py-3 shadow-xs">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-semibold text-slate-900">Create Thermal Labels</h2>
          <span className="rounded bg-blue-100 px-2.5 py-0.5 text-[11px] font-bold text-[#1E3A8A]">
            {roleLabel}
          </span>
        </div>
        {!isAdminPc && (
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setIsLogOpen(true)}
              className="flex h-10 items-center gap-2 rounded-md border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <span className="material-symbols-outlined text-lg">receipt_long</span>
              <span>Print Log</span>
            </button>
            <button
              type="button"
              onClick={resetQueue}
              disabled={busy || queue.length === 0}
              className="flex h-10 items-center gap-2 rounded-md border border-red-300 bg-white px-4 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-lg">delete_sweep</span>
              <span>Reset Queue</span>
            </button>
          </div>
        )}
      </header>

      <main className="grid flex-1 min-h-0 grid-cols-12 items-start gap-5 overflow-y-auto p-5 pb-24 lg:grid-rows-[minmax(0,1fr)] lg:items-stretch lg:overflow-hidden lg:pb-5">
        <div className="col-span-12 flex flex-col gap-5 lg:col-span-7 lg:h-full lg:min-h-0 lg:overflow-y-auto">
          <section className="flex shrink-0 flex-col gap-4 rounded-md border border-slate-300 bg-white p-5">
          <h3 className="text-base font-semibold">Label Parameters</h3>
          {error && (
            <div className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
              <span className="material-symbols-outlined text-base">error</span>
              <span>{error}</span>
            </div>
          )}

          {!compCode && (
            <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
              <span className="material-symbols-outlined text-base">warning</span>
              <span>
                Comp Code belum diatur untuk akun ini. Minta super-admin mengisi Comp Code di Manage
                Users.
              </span>
            </div>
          )}

          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold text-slate-500">Part (Parts Master)</span>
            <SearchableSelect
              options={partOptions}
              value={selectedPart}
              onChange={setSelectedPart}
              placeholder="Select a part..."
              searchPlaceholder="Search part or description..."
              emptyLabel={parts.length === 0 ? 'No parts available' : 'No matching parts'}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-500">Qty</span>
              <input
                type="number"
                min={1}
                value={qty}
                onChange={(event) => setQty(event.target.value)}
                className="rounded-md border border-slate-300 px-3 py-2 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-500">Copies</span>
              <input
                type="number"
                min={1}
                max={100}
                value={copies}
                onChange={(event) => setCopies(event.target.value)}
                className="rounded-md border border-slate-300 px-3 py-2 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
              />
            </label>
            {selected?.needs_md && (
              <label className="col-span-2 flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-500">
                  Label MD (MMYY) <span className="text-red-600">*</span>
                </span>
                <input
                  value={mdCode}
                  maxLength={4}
                  inputMode="numeric"
                  placeholder="e.g. 1026"
                  onChange={(event) =>
                    setMdCode(event.target.value.replace(/\D/g, '').slice(0, 4))
                  }
                  className="rounded-md border border-slate-300 px-3 py-2 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
                />
              </label>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold text-slate-500">Mode</span>
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="mode"
                  checked={mode === 'Normal'}
                  onChange={() => setMode('Normal')}
                  className="h-3.5 w-3.5 accent-[#1E3A8A]"
                />
                Normal
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="mode"
                  checked={mode === 'RE'}
                  onChange={() => setMode('RE')}
                  className="h-3.5 w-3.5 accent-[#1E3A8A]"
                />
                Recreate (RE)
              </label>
            </div>
          </div>

          {mode === 'RE' && (
            <div className="flex flex-col gap-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-2">
              <span className="text-[11px] font-semibold text-amber-900">
                Recreate / Replacement Label (RE)
              </span>
              <p className="text-xs text-amber-900">
                RE creates a new label with a new QR and unique code, just like Normal, and records
                an RE log entry. Replacing or deleting the old label is done manually outside this
                print system.
              </p>
            </div>
          )}

          <button
            type="button"
            onClick={addToQueue}
            className="flex h-10 items-center justify-center gap-2 rounded-md border border-[#1E3A8A] bg-white text-sm font-semibold text-[#1E3A8A] hover:bg-blue-50"
          >
            <span className="material-symbols-outlined text-base">add</span>
            Add to List
          </button>
          </section>

          <section className="flex shrink-0 flex-col gap-3 rounded-md border border-slate-300 bg-white p-5">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-base font-semibold">Data Preview</h3>
              <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-500">
                Scan Result
              </span>
            </div>
            <div className="min-h-12 rounded-md border border-slate-200 bg-slate-50 px-3 py-3">
              <p className="break-all font-mono text-sm text-slate-800">
                {previewPayload || 'Belum ada data'}
              </p>
            </div>
          </section>
        </div>

        <section className="col-span-12 flex flex-col rounded-md border border-slate-300 bg-white p-5 lg:col-span-5 lg:h-full lg:min-h-0">
          <div className="mb-3 flex shrink-0 items-center justify-between">
            <h3 className="text-base font-semibold">Print Queue</h3>
            <span className="text-xs text-slate-500">{queue.length} label</span>
          </div>
          {queue.length === 0 ? (
            <p className="rounded-md border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-500">
              No labels yet. Select a part, then click Add to List.
            </p>
          ) : (
            <div className="min-h-0 flex-1 overflow-auto">
              <table className="w-full min-w-[420px] table-fixed text-left text-xs">
                <thead className="sticky top-0 z-10 border-b border-slate-300 bg-slate-50 text-[11px] uppercase text-slate-500 shadow-[inset_0_-1px_0_#cbd5e1]">
                  <tr>
                    <th className="px-3 py-2">No.</th>
                    <th className="px-3 py-2">Part</th>
                    <th className="px-3 py-2">Qty</th>
                    <th className="px-3 py-2">Copies</th>
                    <th className="px-3 py-2">Mode</th>
                    <th className="px-3 py-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {queue.map((row, index) => (
                    <tr key={row.id}>
                      <td className="px-3 py-2 font-mono">{index + 1}</td>
                      <td className="px-3 py-2">
                        <div className="font-mono font-semibold">{row.printName ?? row.part}</div>
                        <div className="text-slate-500">{row.description ?? ''}</div>
                      </td>
                      <td className="px-3 py-2">{row.qty}</td>
                      <td className="px-3 py-2">
                        {row.copyIndex}/{row.copies}
                      </td>
                      <td className="px-3 py-2 font-semibold">
                        {row.mode === 'Normal' ? 'NR' : 'RE'}
                      </td>
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          onClick={() => removeRow(row.id)}
                          className="rounded border border-red-200 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      <div className="shrink-0 z-20 flex items-center justify-between gap-4 border-t border-slate-200 bg-white px-6 py-3">
        <p className="hidden text-xs text-slate-500 sm:block">
          Printing uses the browser dialog — select the thermal printer in the dialog, do not choose “Save as PDF”.
        </p>
        <button
          type="button"
          onClick={handlePrint}
          disabled={busy}
          className="flex h-12 items-center gap-2 rounded-md bg-[#1E3A8A] px-6 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
        >
          <span className="material-symbols-outlined text-lg">print</span>
          <span>{busy ? 'Preparing...' : 'Print Labels'}</span>
        </button>
      </div>

      <ThermalPrintRoot job={job} />

      {isLogOpen && <PrintLogPanel onClose={() => setIsLogOpen(false)} />}
    </div>
  )
}
