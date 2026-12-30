import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
} from 'react'
import {
  getValidationTrx,
  type ValidationShiftNumber,
  type ValidationTrxResponse,
} from '../../lib/api'
import {
  BARCODE_EXCEL_EXTENSIONS,
  MAX_VALIDATION_EXCEL_BYTES,
  WORKBOOK_EXCEL_EXTENSIONS,
  validateExcelFile,
} from '../../lib/excelValidation'
import {
  autoLoadInMasters,
  autoLoadOutMasters,
  resetAutoInputPaths,
} from '../../lib/validationAutoInput'
import {
  exportValidationInExcel,
  exportValidationOutExcel,
  formatDateIdShort,
  formatDdMm,
  formatNumberId,
  formatWibHourMinute,
  formatWibTime,
  getCurrentOperationalContext,
  niceTop,
  parseTabInWorkbook,
  parseTagWorkbook,
  parseTallyWorkbook,
  resolveAutoTallySheet,
  runValidationIn,
  runValidationOut,
  shiftDateMinusOne,
  type InExtraRow,
  type InListItem,
  type InTabInRow,
  type OutComparisonRow,
  type OutTrxStatus,
  type ParsedTagWorkbook,
  type ParsedTallyWorkbook,
} from '../../lib/validationEngine'

type Mode = 'in' | 'out'
type InTab = 'all' | 'ok' | 'miss' | 'extra' | 'tin'
type OutTab = 'all' | 'out' | 'belum' | 'extra' | 'tin' | 'shift_out'
type PopoverCol = 'part' | 'loc' | 'status'

interface FilterPopoverState {
  col: PopoverCol
  label: string
  top: number
  left: number
  search: string
}

const OUT_STATUS_BADGE: Record<OutTrxStatus, string> = {
  OUT: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  THROW: 'bg-sky-100 text-sky-800 border-sky-200',
  RE: 'bg-amber-100 text-amber-800 border-amber-200',
  'OUT PREPARE': 'bg-slate-100 text-slate-700 border-slate-200',
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReduced(mq.matches)
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return reduced
}

function AnimatedNumber({ value, reduced }: { value: number; reduced: boolean }) {
  const [display, setDisplay] = useState(value)
  const prevRef = useRef(value)

  useEffect(() => {
    const from = prevRef.current
    prevRef.current = value
    if (reduced || from === value) {
      setDisplay(value)
      return
    }
    const start = performance.now()
    const duration = 450
    let raf = 0
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - p, 3)
      setDisplay(Math.round(from + (value - from) * eased))
      if (p < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value, reduced])

  return <>{formatNumberId(display)}</>
}

export function ValidationPage() {
  const reducedMotion = usePrefersReducedMotion()
  const initialCtx = useMemo(() => getCurrentOperationalContext(), [])

  // ─── Mode & Date/Shift Controls ────────────────────────────────────────────
  const [mode, setMode] = useState<Mode>('in')
  const [opDate, setOpDate] = useState(initialCtx.date)
  const [inShifts, setInShifts] = useState<ValidationShiftNumber[]>([1, 2, 3])
  const [outShift, setOutShift] = useState<1 | 3>(initialCtx.shift === 3 ? 3 : 1)

  // ─── DB Transaction State ──────────────────────────────────────────────────
  const [trxData, setTrxData] = useState<ValidationTrxResponse | null>(null)
  const [trxLoading, setTrxLoading] = useState(false)
  const [trxError, setTrxError] = useState<string | null>(null)
  const trxSeqRef = useRef(0)

  // ─── Master Files State (TAB_IN persists across IN <-> OUT) ────────────────
  const [tabInState, setTabInState] = useState<{
    name: string
    set: Set<string>
    count: number
    err: string
  }>({ name: '', set: new Set(), count: 0, err: '' })

  const [tagData, setTagData] = useState<(ParsedTagWorkbook & { fileName: string }) | null>(null)
  const [tagSheet, setTagSheet] = useState('')
  const [tagAutoMsg, setTagAutoMsg] = useState('')

  const [tallyData, setTallyData] = useState<(ParsedTallyWorkbook & { fileName: string }) | null>(null)
  const [tallySheet, setTallySheet] = useState('')
  const [tallyManualSheet, setTallyManualSheet] = useState('')
  const [tallyAutoMsg, setTallyAutoMsg] = useState('')

  // ─── UI State ──────────────────────────────────────────────────────────────
  const [errMsg, setErrMsg] = useState('')
  const [autoBusy, setAutoBusy] = useState(false)
  const [resetDone, setResetDone] = useState(false)
  const [dragZone, setDragZone] = useState<string | null>(null)
  const [foldOpen, setFoldOpen] = useState(false)
  const [chartMounted, setChartMounted] = useState(false)

  // IN Table Controls
  const [inTab, setInTab] = useState<InTab>('all')
  const [inShiftFilter, setInShiftFilter] = useState<'all' | ValidationShiftNumber>('all')
  const [inSearch, setInSearch] = useState('')
  const [inFilterItem, setInFilterItem] = useState('')
  const [inFilterLoc, setInFilterLoc] = useState('')
  const [uOpen, setUOpen] = useState(false)
  const [kOpen, setKOpen] = useState(false)

  // OUT Table Controls
  const [outTab, setOutTab] = useState<OutTab>('all')
  const [outSearch, setOutSearch] = useState('')
  const [outFilterPart, setOutFilterPart] = useState('')
  const [outFilterStatus, setOutFilterStatus] = useState('')
  const [expandedOutKeys, setExpandedOutKeys] = useState<Set<string>>(() => new Set())

  // Filter Popover
  const [popover, setPopover] = useState<FilterPopoverState | null>(null)

  const tagInputRef = useRef<HTMLInputElement>(null)
  const tallyInputRef = useRef<HTMLInputElement>(null)
  const tabInInputRef = useRef<HTMLInputElement>(null)

  const activeShifts = useMemo<ValidationShiftNumber[]>(
    () => (mode === 'in' ? inShifts : [outShift]),
    [mode, inShifts, outShift]
  )

  // ─── Fetch DB Transaction Log ──────────────────────────────────────────────
  const loadTrxFromDb = useCallback(
    async (dateStr: string, shiftsToLoad: ValidationShiftNumber[]) => {
      if (!dateStr || shiftsToLoad.length === 0) {
        setTrxData(null)
        return
      }
      const seq = ++trxSeqRef.current
      setTrxLoading(true)
      setTrxError(null)
      try {
        const res = await getValidationTrx({ date: dateStr, shifts: shiftsToLoad })
        if (seq !== trxSeqRef.current) return
        setTrxData(res)
      } catch (err) {
        if (seq !== trxSeqRef.current) return
        setTrxData(null)
        setTrxError(
          err instanceof Error ? err.message : 'Gagal mengambil log transaksi dari database.'
        )
      } finally {
        if (seq === trxSeqRef.current) setTrxLoading(false)
      }
    },
    []
  )

  useEffect(() => {
    void loadTrxFromDb(opDate, activeShifts)
  }, [opDate, activeShifts, loadTrxFromDb])

  // Auto-select ID Tag sheet when opDate or tagData changes
  useEffect(() => {
    if (!tagData) {
      setTagSheet('')
      setTagAutoMsg('')
      return
    }
    const cand = formatDdMm(opDate)
    const hit = tagData.sheetNames.find((s) => s.trim() === cand)
    if (hit) {
      setTagSheet(hit)
      setTagAutoMsg(`Otomatis dari tanggal ${formatDateIdShort(opDate)}`)
    } else {
      setTagSheet((prev) =>
        prev && tagData.sheetNames.includes(prev) ? prev : tagData.sheetNames[0] ?? ''
      )
      setTagAutoMsg(`Sheet "${cand}" tidak ada, pilih manual`)
    }
  }, [tagData, opDate])

  // Auto-select Tally sheet when opDate, outShift, or tallyData changes
  useEffect(() => {
    if (!tallyData) {
      setTallySheet('')
      setTallyAutoMsg('')
      return
    }
    if (tallyManualSheet && tallyData.byName.has(tallyManualSheet)) {
      const m = tallyData.byName.get(tallyManualSheet)!
      if (m.shift === outShift) {
        setTallySheet(m.name)
        setTallyAutoMsg('Dipilih manual')
        return
      }
    }
    const hit = resolveAutoTallySheet(tallyData.sheets, opDate, outShift)
    if (hit) {
      setTallySheet(hit.name)
      setTallyAutoMsg(
        `Otomatis H-1 (${formatDateIdShort(shiftDateMinusOne(opDate))}, Shift ${outShift})`
      )
    } else {
      setTallySheet('')
      setTallyAutoMsg(
        `Sheet ${formatDateIdShort(shiftDateMinusOne(opDate))} Shift ${outShift} tidak ada, pilih manual`
      )
    }
  }, [tallyData, opDate, outShift, tallyManualSheet])

  // Reset chart animation when result changes
  useEffect(() => {
    setChartMounted(false)
    if (reducedMotion) {
      setChartMounted(true)
      return
    }
    const raf = requestAnimationFrame(() => {
      requestAnimationFrame(() => setChartMounted(true))
    })
    return () => cancelAnimationFrame(raf)
  }, [mode, tagSheet, tallySheet, trxData, reducedMotion])

  // Close filter popover on outside click
  useEffect(() => {
    if (!popover) return
    const onDocClick = (e: globalThis.MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (!target) return
      if (target.closest('[data-filter-pop]') || target.closest('[data-filter-btn]')) return
      setPopover(null)
    }
    document.addEventListener('click', onDocClick)
    return () => document.removeEventListener('click', onDocClick)
  }, [popover])

  // ─── File Loaders ──────────────────────────────────────────────────────────
  const handleLoadTagFile = useCallback(async (file: File) => {
    try {
      validateExcelFile(file, {
        maxBytes: MAX_VALIDATION_EXCEL_BYTES,
        allowedExtensions: WORKBOOK_EXCEL_EXTENSIONS,
      })
      const parsed = parseTagWorkbook(await file.arrayBuffer())
      setTagData({ ...parsed, fileName: file.name })
      setErrMsg('')
    } catch (err) {
      setTagData(null)
      setTagSheet('')
      setErrMsg(err instanceof Error ? err.message : String(err))
    }
  }, [])

  const handleLoadTallyFile = useCallback(async (file: File) => {
    try {
      validateExcelFile(file, {
        maxBytes: MAX_VALIDATION_EXCEL_BYTES,
        allowedExtensions: WORKBOOK_EXCEL_EXTENSIONS,
      })
      const parsed = parseTallyWorkbook(await file.arrayBuffer(), file.name)
      setTallyManualSheet('')
      setTallyData({ ...parsed, fileName: file.name })
      setErrMsg('')
    } catch (err) {
      setTallyData(null)
      setTallySheet('')
      setTallyManualSheet('')
      setErrMsg(err instanceof Error ? err.message : String(err))
    }
  }, [])

  const handleLoadTabInFile = useCallback(async (file: File) => {
    try {
      validateExcelFile(file, {
        maxBytes: MAX_VALIDATION_EXCEL_BYTES,
        allowedExtensions: BARCODE_EXCEL_EXTENSIONS,
      })
      const parsed = parseTabInWorkbook(await file.arrayBuffer())
      setTabInState({ name: file.name, set: parsed.set, count: parsed.count, err: '' })
      setErrMsg('')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setTabInState({ name: '', set: new Set(), count: 0, err: msg })
      setErrMsg(`TAB_IN: ${msg}`)
    }
  }, [])

  const handleAutoInput = async () => {
    setAutoBusy(true)
    setErrMsg('')
    try {
      if (mode === 'in') {
        const primaryShift = inShifts[0] ?? 1
        const { tagFile, tabInFile } = await autoLoadInMasters(opDate, primaryShift)
        await handleLoadTagFile(tagFile)
        if (tabInFile) await handleLoadTabInFile(tabInFile)
      } else {
        const { tallyFile, tabInFile } = await autoLoadOutMasters(opDate)
        await handleLoadTallyFile(tallyFile)
        if (tabInFile) await handleLoadTabInFile(tabInFile)
      }
      await loadTrxFromDb(opDate, activeShifts)
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) {
        setErrMsg(err instanceof Error ? err.message : String(err))
      }
    } finally {
      setAutoBusy(false)
    }
  }

  const handleResetPath = async () => {
    const label = mode === 'in' ? 'IN (ID Tag & Tab In)' : 'OUT (Tally Sheet & Tab In)'
    if (
      !window.confirm(
        `Reset path Input Otomatis ${label}?\nFolder tersimpan akan dilupakan dan perlu dipilih lagi.`
      )
    ) {
      return
    }
    await resetAutoInputPaths(mode)
    setResetDone(true)
    window.setTimeout(() => setResetDone(false), 1600)
  }

  const handleResetPage = () => {
    setErrMsg('')
    setPopover(null)
    setExpandedOutKeys(new Set())
    if (mode === 'in') {
      setTagData(null)
      setTagSheet('')
      setTagAutoMsg('')
      setInSearch('')
      setInFilterItem('')
      setInFilterLoc('')
      setInShiftFilter('all')
    } else {
      setTallyData(null)
      setTallySheet('')
      setTallyManualSheet('')
      setTallyAutoMsg('')
      setOutSearch('')
      setOutFilterPart('')
      setOutFilterStatus('')
    }
  }

  // ─── Compute Validation Results ────────────────────────────────────────────
  const inResult = useMemo(() => {
    if (mode !== 'in' || !tagData || !tagSheet || !trxData || inShifts.length === 0) {
      return null
    }
    return runValidationIn({
      wb: tagData.wb,
      sheetName: tagSheet,
      shifts: inShifts,
      trxRows: trxData.rows,
      tabInSet: tabInState.set,
      tabInError: tabInState.err,
    })
  }, [mode, tagData, tagSheet, trxData, inShifts, tabInState])

  const outResult = useMemo(() => {
    if (mode !== 'out' || !tallyData || !trxData) {
      return null
    }
    return runValidationOut({
      wb: tallyData.wb,
      sheets: tallyData.sheets,
      byName: tallyData.byName,
      operationalDate: opDate,
      shifts: [outShift],
      manualSheet: tallyManualSheet || undefined,
      trxRows: trxData.rows,
      tabInSet: tabInState.set,
      tabInError: tabInState.err,
    })
  }, [mode, tallyData, trxData, opDate, outShift, tallyManualSheet, tabInState])

  const hasResult = mode === 'in' ? Boolean(inResult) : Boolean(outResult && outResult.shifts.length > 0)

  // Reset shift filter if removed
  useEffect(() => {
    if (inResult && inShiftFilter !== 'all' && !inResult.shifts.includes(inShiftFilter)) {
      setInShiftFilter('all')
    }
  }, [inResult, inShiftFilter])

  // Active Shift Meta from DB
  const selectedShiftMetas = useMemo(() => {
    if (!trxData) return []
    const set = new Set<ValidationShiftNumber>(activeShifts)
    return trxData.shiftsMeta.filter((m) => set.has(m.shift))
  }, [trxData, activeShifts])

  const dbTotals = useMemo(() => {
    let kept = 0
    let moving = 0
    let re = 0
    const running: Array<{ shift: ValidationShiftNumber; end: string }> = []
    for (const m of selectedShiftMetas) {
      kept += m.keptCount
      moving += m.movingCount
      re += m.reCount
      if (m.status === 'running') {
        running.push({ shift: m.shift, end: formatWibHourMinute(m.endIso) })
      }
    }
    return { kept, moving, re, running }
  }, [selectedShiftMetas])

  const infoMessages = useMemo(() => {
    const msgs: string[] = []
    for (const r of dbTotals.running) {
      msgs.push(
        `Shift ${r.shift} masih berlangsung (selesai pukul ${r.end} WIB). Data ditampilkan secara live.`
      )
    }
    if (mode === 'in' && inResult) {
      msgs.push(...inResult.msgs)
    } else if (mode === 'out' && outResult) {
      msgs.push(...outResult.msgs)
    }
    return msgs
  }, [dbTotals, mode, inResult, outResult])

  // ─── IN Derived Display Data ───────────────────────────────────────────────
  const inStats = useMemo(() => {
    if (!inResult) {
      return { tag: 0, masuk: 0, miss: 0, scans: 0, unique: 0, mc: 0, extra: 0, tin: 0 }
    }
    const sh = inResult.shifts.filter((s) => inShiftFilter === 'all' || s === inShiftFilter)
    const sum = (k: 'tag' | 'ok' | 'miss' | 'scans' | 'unique' | 'mc' | 'extra' | 'tin') =>
      sh.reduce((a, s) => a + (inResult.per[s]?.[k] ?? 0), 0)
    return {
      tag: sum('tag'),
      masuk: sum('ok'),
      miss: sum('miss'),
      scans: sum('scans'),
      unique: sum('unique'),
      mc: sum('mc'),
      extra: sum('extra'),
      tin: sum('tin'),
    }
  }, [inResult, inShiftFilter])

  const inBaseRows = useMemo(() => {
    if (!inResult) return []
    const byShift = <T extends { shift: ValidationShiftNumber }>(arr: T[]) =>
      inShiftFilter === 'all' ? arr : arr.filter((x) => x.shift === inShiftFilter)
    if (inTab === 'extra') return byShift(inResult.extra)
    if (inTab === 'tin') return byShift(inResult.tabin)
    const all = byShift(inResult.list)
    if (inTab === 'ok') return all.filter((x) => x.status === 'ok')
    if (inTab === 'miss') return all.filter((x) => x.status === 'miss')
    return all
  }, [inResult, inShiftFilter, inTab])

  const inFilteredRows = useMemo(() => {
    const q = inSearch.trim().toLowerCase()
    if (inTab === 'extra') {
      return (inBaseRows as InExtraRow[]).filter((x) => {
        if (inFilterItem && x.part !== inFilterItem) return false
        if (inFilterLoc && !x.scans.some((u) => u.loc === inFilterLoc)) return false
        if (q) {
          const hay = `${x.part} ${x.totalScanQty} ${x.leftQty} ${x.k} ${x.scans
            .map((u) => `${u.unique} ${u.loc}`)
            .join(' ')}`.toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      })
    }
    if (inTab === 'tin') {
      return (inBaseRows as InTabInRow[]).filter((x) => {
        if (inFilterItem && x.item !== inFilterItem) return false
        if (inFilterLoc && !x.scans.some((u) => u.loc === inFilterLoc)) return false
        if (q) {
          const hay = `${x.item} ${x.qty ?? ''} ${x.scanQty} ${x.ket} ${x.k}`.toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      })
    }
    return (inBaseRows as InListItem[]).filter((x) => {
      if (inFilterItem && x.item !== inFilterItem) return false
      if (inFilterLoc && !x.us.some((u) => u.loc === inFilterLoc)) return false
      if (q) {
        const hay = `${x.item} ${x.qty ?? ''} ${x.take} ${x.short} ${x.ket} ${x.k} ${x.us
          .map((u) => `${u.unique} ${u.loc}`)
          .join(' ')} ${x.status === 'miss' ? 'belum masuk' : 'ok'}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [inBaseRows, inTab, inFilterItem, inFilterLoc, inSearch])

  // ─── OUT Derived Display Data ──────────────────────────────────────────────
  const outStats = useMemo(() => {
    if (!outResult) return { tag: 0, out: 0, miss: 0 }
    const p = outResult.per[outShift]
    return {
      tag: p?.tag ?? 0,
      out: p?.out ?? 0,
      miss: p?.miss ?? 0,
    }
  }, [outResult, outShift])

  const outFilteredRows = useMemo(() => {
    if (!outResult) return []
    const q = outSearch.trim().toLowerCase()
    if (outTab === 'shift_out') {
      return outResult.outRows.filter((r) => {
        if (outFilterPart && r.part !== outFilterPart) return false
        if (outFilterStatus && r.status !== outFilterStatus) return false
        if (q) {
          const hay = `${r.part} ${r.unique} ${r.qty ?? ''} ${r.sourceLocator} ${r.loc} ${r.timeText} ${r.status} ${r.ket}`.toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      })
    }
    let source: OutComparisonRow[] = outResult.list
    if (outTab === 'out') source = outResult.list.filter((x) => x.status === 'out')
    else if (outTab === 'belum') source = outResult.list.filter((x) => x.status === 'belum')
    else if (outTab === 'extra') source = outResult.extra
    else if (outTab === 'tin') source = outResult.tabin
    return source.filter((x) => {
      if (outFilterPart && x.part !== outFilterPart) return false
      if (q) {
        const hay = `${x.part} ${x.po} ${x.k} ${x.outRows.map((r) => r.unique).join(' ')} ${x.prepareRows
          .map((r) => r.unique)
          .join(' ')} ${x.tallyDet.map((d) => d.ket).join(' ')}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [outResult, outTab, outFilterPart, outFilterStatus, outSearch])

  // ─── Filter Popover Options ────────────────────────────────────────────────
  const openFilterPopover = (
    e: MouseEvent<HTMLElement>,
    col: PopoverCol,
    label: string
  ) => {
    e.stopPropagation()
    if (popover && popover.col === col) {
      setPopover(null)
      return
    }
    const rect = e.currentTarget.getBoundingClientRect()
    const width = 264
    let left = rect.left
    if (left + width > window.innerWidth - 12) left = window.innerWidth - width - 12
    if (left < 10) left = 10
    setPopover({ col, label, top: rect.bottom + 6, left, search: '' })
  }

  const popoverData = useMemo(() => {
    if (!popover) return { total: 0, current: '', options: [] as Array<{ val: string; count: number }> }
    const counts = new Map<string, number>()
    let total = 0
    let current = ''

    if (mode === 'in') {
      current = popover.col === 'part' ? inFilterItem : inFilterLoc
      if (inTab === 'extra') {
        const rows = inBaseRows as InExtraRow[]
        const src = rows.filter((x) => {
          if (popover.col !== 'part' && inFilterItem && x.part !== inFilterItem) return false
          if (popover.col !== 'loc' && inFilterLoc && !x.scans.some((u) => u.loc === inFilterLoc)) {
            return false
          }
          return true
        })
        total = src.length
        for (const x of src) {
          const vals =
            popover.col === 'part'
              ? [x.part]
              : [...new Set(x.scans.map((u) => u.loc))]
          for (const v of vals) {
            if (v) counts.set(v, (counts.get(v) ?? 0) + 1)
          }
        }
      } else if (inTab === 'tin') {
        const rows = inBaseRows as InTabInRow[]
        const src = rows.filter((x) => {
          if (popover.col !== 'part' && inFilterItem && x.item !== inFilterItem) return false
          if (popover.col !== 'loc' && inFilterLoc && !x.scans.some((u) => u.loc === inFilterLoc)) {
            return false
          }
          return true
        })
        total = src.length
        for (const x of src) {
          const vals =
            popover.col === 'part'
              ? [x.item]
              : [...new Set(x.scans.map((u) => u.loc))]
          for (const v of vals) {
            if (v) counts.set(v, (counts.get(v) ?? 0) + 1)
          }
        }
      } else {
        const rows = inBaseRows as InListItem[]
        const src = rows.filter((x) => {
          if (popover.col !== 'part' && inFilterItem && x.item !== inFilterItem) return false
          if (popover.col !== 'loc' && inFilterLoc && !x.us.some((u) => u.loc === inFilterLoc)) {
            return false
          }
          return true
        })
        total = src.length
        for (const x of src) {
          const vals =
            popover.col === 'part'
              ? [x.item]
              : [...new Set(x.us.map((u) => u.loc))]
          for (const v of vals) {
            if (v) counts.set(v, (counts.get(v) ?? 0) + 1)
          }
        }
      }
    } else if (outResult) {
      current = popover.col === 'status' ? outFilterStatus : outFilterPart
      if (outTab === 'shift_out') {
        const src = outResult.outRows.filter((r) => {
          if (popover.col !== 'part' && outFilterPart && r.part !== outFilterPart) return false
          if (popover.col !== 'status' && outFilterStatus && r.status !== outFilterStatus) return false
          return true
        })
        total = src.length
        for (const r of src) {
          const val = popover.col === 'status' ? r.status : r.part
          if (val) counts.set(val, (counts.get(val) ?? 0) + 1)
        }
      } else {
        let src: OutComparisonRow[] = outResult.list
        if (outTab === 'out') src = outResult.list.filter((x) => x.status === 'out')
        else if (outTab === 'belum') src = outResult.list.filter((x) => x.status === 'belum')
        else if (outTab === 'extra') src = outResult.extra
        else if (outTab === 'tin') src = outResult.tabin
        total = src.length
        for (const x of src) {
          if (x.part) counts.set(x.part, (counts.get(x.part) ?? 0) + 1)
        }
      }
    }

    const q = popover.search.trim().toLowerCase()
    const options = [...counts.keys()]
      .sort((a, b) => a.localeCompare(b))
      .map((val) => ({ val, count: counts.get(val) ?? 0 }))
      .filter((o) => !q || o.val.toLowerCase().includes(q))

    return { total, current, options }
  }, [
    popover,
    mode,
    inTab,
    inBaseRows,
    inFilterItem,
    inFilterLoc,
    outResult,
    outTab,
    outFilterPart,
    outFilterStatus,
  ])

  const applyPopoverValue = (val: string) => {
    if (!popover) return
    if (mode === 'in') {
      if (popover.col === 'part') setInFilterItem(val)
      else setInFilterLoc(val)
    } else {
      if (popover.col === 'status') setOutFilterStatus(val)
      else setOutFilterPart(val)
    }
    setPopover(null)
  }

  // ─── Drag & Drop Helper ────────────────────────────────────────────────────
  const makeDropHandlers = (key: string, onFile: (file: File) => void) => ({
    onDragEnter: (e: DragEvent) => {
      e.preventDefault()
      setDragZone(key)
    },
    onDragOver: (e: DragEvent) => {
      e.preventDefault()
      setDragZone(key)
    },
    onDragLeave: (e: DragEvent) => {
      e.preventDefault()
      setDragZone((prev) => (prev === key ? null : prev))
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault()
      setDragZone(null)
      const file = e.dataTransfer.files?.[0]
      if (file) onFile(file)
    },
  })

  const toggleInShift = (shift: ValidationShiftNumber) => {
    setInShifts((prev) => {
      if (prev.includes(shift)) {
        if (prev.length === 1) return prev
        return prev.filter((s) => s !== shift)
      }
      return [...prev, shift].sort((a, b) => a - b)
    })
  }

  const toggleOutExpand = (key: string) => {
    setExpandedOutKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const handleDownload = () => {
    if (mode === 'in' && inResult) {
      exportValidationInExcel(inResult, opDate)
    } else if (mode === 'out' && outResult && outResult.shifts.length > 0) {
      exportValidationOutExcel(outResult, opDate)
    }
  }

  const handleSwitchMode = (next: Mode) => {
    if (next === mode) return
    setMode(next)
    setErrMsg('')
    setPopover(null)
    setExpandedOutKeys(new Set())
  }

  // ─── Chart Data ────────────────────────────────────────────────────────────
  const chartData = useMemo(() => {
    if (mode === 'in' && inResult) {
      const items = ([1, 2, 3] as ValidationShiftNumber[]).map((s) => {
        const p = inResult.per[s]
        return p
          ? { s, has: true, total: p.tag, ok: p.ok, miss: p.miss }
          : { s, has: false, total: 0, ok: 0, miss: 0 }
      })
      const maxVal = Math.max(1, ...items.map((x) => x.ok + x.miss))
      const notes: string[] = []
      if (inStats.extra > 0) {
        notes.push(`${formatNumberId(inStats.extra)} Part punya sisa scan / tidak di ID Tag`)
      }
      if (inStats.tin > 0) {
        notes.push(`${formatNumberId(inStats.tin)} Part dikecualikan (TAB_IN)`)
      }
      return {
        items,
        ...niceTop(maxVal),
        okLabel: 'Sudah masuk',
        missLabel: 'Belum masuk',
        pctSuffix: 'masuk',
        note: notes.join(' · '),
      }
    }
    if (mode === 'out' && outResult && outResult.shifts.length > 0) {
      const items = outResult.shifts.map((s) => {
        const p = outResult.per[s]
        return p
          ? { s, has: true, total: p.tag, ok: p.out, miss: p.miss }
          : { s, has: false, total: 0, ok: 0, miss: 0 }
      })
      const maxVal = Math.max(1, ...items.map((x) => x.total))
      const parts: string[] = []
      if (outResult.extra.length) {
        parts.push(`${formatNumberId(outResult.extra.length)} Part punya sisa OUT / tanpa Tally`)
      }
      if (outResult.tabin.length) {
        parts.push(`${formatNumberId(outResult.tabin.length)} Part dikecualikan (TAB_IN)`)
      }
      if (outResult.relabelQty) {
        parts.push(`${formatNumberId(outResult.relabelQty)} qty RE (log print) dikurangkan`)
      }
      if (outResult.throwQty) {
        parts.push(`${formatNumberId(outResult.throwQty)} qty THROW dihitung sebagai OUT`)
      }
      if (outResult.prepareQty) {
        parts.push(`${formatNumberId(outResult.prepareQty)} qty OUT PREPARE (belum keluar)`)
      }
      return {
        items,
        ...niceTop(maxVal),
        okLabel: 'Sudah Out',
        missLabel: 'Belum Out',
        pctSuffix: 'sudah out',
        note: parts.length ? parts.join(' · ') : 'Semua Part OUT ada di Tally.',
      }
    }
    return null
  }, [mode, inResult, outResult])

  const accentBar = mode === 'in' ? 'bg-teal-600' : 'bg-indigo-600'
  const accentText = mode === 'in' ? 'text-teal-700' : 'text-indigo-700'
  const accentSoft = mode === 'in' ? 'bg-teal-50 border-teal-200' : 'bg-indigo-50 border-indigo-200'
  const accentBtn =
    mode === 'in'
      ? 'bg-teal-700 hover:bg-teal-800 text-white'
      : 'bg-[#1E3A8A] hover:bg-blue-900 text-white'

  const renderFilterHeader = (label: string, col: PopoverCol, alignRight = false) => {
    const active =
      mode === 'in'
        ? col === 'part'
          ? Boolean(inFilterItem)
          : Boolean(inFilterLoc)
        : col === 'status'
        ? Boolean(outFilterStatus)
        : Boolean(outFilterPart)

    return (
      <th
        data-filter-btn
        onClick={(e) => openFilterPopover(e, col, label)}
        title={`Klik untuk filter ${label}`}
        className={`sticky top-0 z-10 cursor-pointer select-none border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-bold text-slate-700 transition hover:bg-slate-100 whitespace-nowrap ${
          alignRight ? 'text-right' : 'text-left'
        }`}
      >
        <span className="inline-flex items-center gap-1.5">
          <span>{label}</span>
          <span
            className={`inline-flex h-4 w-4 items-center justify-center rounded border text-[10px] transition ${
              active
                ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                : 'border-slate-300 bg-white text-slate-500'
            }`}
          >
            {active ? '▼' : '▾'}
          </span>
        </span>
      </th>
    )
  }

  const activeFilterChips: Array<{ key: string; label: string; value: string; onClear: () => void }> =
    mode === 'in'
      ? [
          ...(inFilterItem
            ? [
                {
                  key: 'item',
                  label: inTab === 'all' || inTab === 'ok' || inTab === 'miss' ? 'ITEM' : 'PART',
                  value: inFilterItem,
                  onClear: () => setInFilterItem(''),
                },
              ]
            : []),
          ...(inFilterLoc
            ? [
                {
                  key: 'loc',
                  label: 'LOKATOR',
                  value: inFilterLoc,
                  onClear: () => setInFilterLoc(''),
                },
              ]
            : []),
        ]
      : [
          ...(outFilterPart
            ? [
                {
                  key: 'part',
                  label: 'PART',
                  value: outFilterPart,
                  onClear: () => setOutFilterPart(''),
                },
              ]
            : []),
          ...(outFilterStatus
            ? [
                {
                  key: 'status',
                  label: 'STATUS',
                  value: outFilterStatus,
                  onClear: () => setOutFilterStatus(''),
                },
              ]
            : []),
        ]

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-[#F8FAFC]">
      {/* ─── Header ──────────────────────────────────────────────────────── */}
      <header className="shrink-0 z-20 border-b border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h2 className="text-xl font-bold tracking-tight text-slate-900">Validation</h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold transition-colors ${
                  mode === 'in'
                    ? 'bg-teal-100 text-teal-800'
                    : 'bg-indigo-100 text-indigo-800'
                }`}
              >
                {mode === 'in' ? 'ID Tag vs Log DB' : 'Tally Sheet vs Log DB'}
              </span>
            </div>
            <p className="mt-0.5 text-xs font-medium text-slate-500">
              {mode === 'in'
                ? 'Validasi barang masuk (ID Tag) terhadap log transaksi database per shift'
                : 'Validasi pengeluaran barang (Tally Sheet) terhadap log OUT & print label RE'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {/* IN / OUT Mode Switcher */}
            <div
              role="tablist"
              aria-label="Mode validasi"
              className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-100 p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'in'}
                onClick={() => handleSwitchMode('in')}
                className={`min-h-[34px] rounded-lg px-4 text-xs font-bold transition-all ${
                  mode === 'in'
                    ? 'bg-teal-700 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                IN
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'out'}
                onClick={() => handleSwitchMode('out')}
                className={`min-h-[34px] rounded-lg px-4 text-xs font-bold transition-all ${
                  mode === 'out'
                    ? 'bg-[#1E3A8A] text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                OUT
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleResetPath()}
              title={`Reset path Input Otomatis ${mode.toUpperCase()}`}
              aria-label="Reset path Input Otomatis"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
            >
              <span className="material-symbols-outlined text-lg">
                {resetDone ? 'check' : 'folder_off'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleResetPage}
              title="Reset file master & filter pada mode ini"
              className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-base">restart_alt</span>
              <span>Reset</span>
            </button>
          </div>
        </div>
      </header>

      {/* ─── Main Scrollable Body ────────────────────────────────────────── */}
      <main className="flex-1 min-h-0 overflow-y-auto p-6">
        <div className="mx-auto flex max-w-[1360px] flex-col gap-5">
          {/* Error Banner */}
          {(errMsg || trxError) && (
            <div className="animate-fade-in flex items-start justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800 shadow-xs">
              <div className="flex items-start gap-2.5">
                <span className="material-symbols-outlined text-xl text-red-600 shrink-0 mt-0.5">
                  error
                </span>
                <span>{errMsg || trxError}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setErrMsg('')
                  setTrxError(null)
                }}
                aria-label="Tutup pesan error"
                className="rounded-lg p-1 text-red-600 hover:bg-red-100"
              >
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>
          )}

          {/* ─── 2-Column Main Grid (matching New Monitoring FIX) ──────── */}
          <div className="grid grid-cols-1 items-stretch gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
            {/* LEFT COLUMN: Sheet Selector + Stats + Grouped Bar Chart */}
            <div className="flex min-w-0 flex-col gap-4">
              {/* Sheet Selector & Warnings */}
              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition-all duration-300">
                <div className="flex flex-wrap items-center gap-3">
                  <label
                    htmlFor="val-sheet-select"
                    className="text-xs font-bold uppercase tracking-wide text-slate-600"
                  >
                    {mode === 'in' ? 'Sheet ID Tag' : 'Sheet Tally'}
                  </label>
                  {mode === 'in' ? (
                    <select
                      id="val-sheet-select"
                      value={tagSheet}
                      disabled={!tagData}
                      onChange={(e) => {
                        setTagSheet(e.target.value)
                        setTagAutoMsg('')
                      }}
                      className="min-h-[38px] min-w-[160px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100 disabled:bg-slate-50 disabled:text-slate-400"
                    >
                      {!tagData ? (
                        <option value="">Belum ada file ID Tag</option>
                      ) : (
                        tagData.sheetNames.map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))
                      )}
                    </select>
                  ) : (
                    <select
                      id="val-sheet-select"
                      value={tallySheet}
                      disabled={!tallyData}
                      onChange={(e) => {
                        setTallyManualSheet(e.target.value)
                        setTallySheet(e.target.value)
                        setTallyAutoMsg('Dipilih manual')
                      }}
                      className="min-h-[38px] min-w-[220px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-50 disabled:text-slate-400"
                    >
                      {!tallyData ? (
                        <option value="">Belum ada file Tally Sheet</option>
                      ) : (
                        <>
                          {!tallySheet && <option value="">Pilih sheet…</option>}
                          {tallyData.sheets.map((m) => (
                            <option key={m.name} value={m.name}>
                              {m.name} · {formatDateIdShort(m.key)}
                            </option>
                          ))}
                        </>
                      )}
                    </select>
                  )}

                  {(mode === 'in' ? tagAutoMsg : tallyAutoMsg) && (
                    <span className="text-xs font-medium text-slate-500">
                      {mode === 'in' ? tagAutoMsg : tallyAutoMsg}
                    </span>
                  )}
                </div>

                {infoMessages.length > 0 && (
                  <div className="animate-fade-in mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900">
                    <ul className="space-y-1">
                      {infoMessages.map((msg, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="material-symbols-outlined text-sm text-amber-600 shrink-0 mt-0.5">
                            info
                          </span>
                          <span>{msg}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>

              {/* 3 Stat Cards + Chart */}
              {hasResult && chartData ? (
                <div className="animate-page-enter flex flex-1 flex-col gap-4">
                  {/* Stat Cards */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                      <p className="text-xs font-semibold text-slate-500">
                        {mode === 'in' ? 'Total ID Tag' : 'Baris Tally'}
                      </p>
                      <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-slate-900">
                        <AnimatedNumber
                          value={mode === 'in' ? inStats.tag : outStats.tag}
                          reduced={reducedMotion}
                        />
                      </p>
                    </div>
                    <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 shadow-xs">
                      <p className="text-xs font-semibold text-emerald-800">
                        {mode === 'in' ? 'Sudah masuk' : 'Sudah Out'}
                      </p>
                      <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-emerald-700">
                        <AnimatedNumber
                          value={mode === 'in' ? inStats.masuk : outStats.out}
                          reduced={reducedMotion}
                        />
                      </p>
                    </div>
                    <div className="rounded-2xl border border-red-200 bg-red-50 p-4 shadow-xs">
                      <p className="text-xs font-semibold text-red-800">
                        {mode === 'in' ? 'Belum masuk' : 'Belum Out'}
                      </p>
                      <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-red-700">
                        <AnimatedNumber
                          value={mode === 'in' ? inStats.miss : outStats.miss}
                          reduced={reducedMotion}
                        />
                      </p>
                    </div>
                  </div>

                  {/* Grouped Bar Chart */}
                  <section className="flex flex-1 flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-slate-900">Ringkasan per shift</h3>
                      {mode === 'in' && inResult && inResult.shifts.length > 1 && (
                        <div className="inline-flex items-center gap-1 rounded-xl bg-slate-100 p-1">
                          {(['all', ...inResult.shifts] as const).map((s) => (
                            <button
                              key={String(s)}
                              type="button"
                              onClick={() => setInShiftFilter(s)}
                              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                                inShiftFilter === s
                                  ? 'bg-teal-700 text-white shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {s === 'all' ? 'Semua' : `Shift ${s}`}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-4 text-xs font-medium text-slate-500">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500" />
                        {chartData.okLabel}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-xs bg-red-500" />
                        {chartData.missLabel}
                      </span>
                    </div>

                    {/* Plot Area */}
                    <div className="relative mt-4 flex-1 min-h-[260px] pl-11">
                      {/* Grid Lines */}
                      <div className="pointer-events-none absolute inset-x-0 bottom-14 top-5 left-11">
                        {Array.from(
                          { length: Math.round(chartData.top / chartData.step) + 1 },
                          (_, i) => {
                            const val = i * chartData.step
                            const pct = (val / chartData.top) * 100
                            return (
                              <div
                                key={val}
                                style={{ bottom: `${pct}%` }}
                                className="absolute inset-x-0 border-t border-dashed border-slate-200"
                              >
                                <span className="absolute -left-11 w-9 -translate-y-1/2 text-right font-mono text-[11px] text-slate-400">
                                  {formatNumberId(val)}
                                </span>
                              </div>
                            )
                          }
                        )}
                      </div>

                      {/* Bar Groups */}
                      <div className="absolute inset-x-0 bottom-0 top-5 left-11 flex">
                        {chartData.items.map((x, i) => {
                          const dim =
                            !x.has ||
                            (mode === 'in' && inShiftFilter !== 'all' && inShiftFilter !== x.s)
                          const okH = chartMounted ? (x.ok / chartData.top) * 100 : 0
                          const missH = chartMounted ? (x.miss / chartData.top) * 100 : 0
                          const pctText =
                            x.has && x.total > 0
                              ? `${Math.round((x.ok / x.total) * 100)}% ${chartData.pctSuffix}`
                              : x.has
                              ? '-'
                              : 'belum dipilih'
                          return (
                            <div
                              key={x.s}
                              className={`flex min-w-0 flex-1 flex-col transition-opacity duration-300 ${
                                dim ? 'opacity-30' : 'opacity-100'
                              }`}
                            >
                              <div className="flex flex-1 items-end justify-center gap-2 border-b border-slate-200 px-2">
                                <div
                                  style={{
                                    height: `${okH}%`,
                                    transitionDelay: `${i * 70}ms`,
                                  }}
                                  title={`Shift ${x.s} · ${chartData.okLabel}: ${formatNumberId(x.ok)}`}
                                  className="relative min-w-[20px] max-w-[54px] flex-1 rounded-t-md bg-emerald-500 transition-[height] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
                                >
                                  <span className="absolute bottom-full left-1/2 -translate-x-1/2 pb-1 font-mono text-[11px] font-bold text-slate-700 tabular-nums">
                                    {formatNumberId(x.ok)}
                                  </span>
                                </div>
                                <div
                                  style={{
                                    height: `${missH}%`,
                                    transitionDelay: `${i * 70 + 40}ms`,
                                  }}
                                  title={`Shift ${x.s} · ${chartData.missLabel}: ${formatNumberId(x.miss)}`}
                                  className="relative min-w-[20px] max-w-[54px] flex-1 rounded-t-md bg-red-500 transition-[height] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
                                >
                                  <span className="absolute bottom-full left-1/2 -translate-x-1/2 pb-1 font-mono text-[11px] font-bold text-slate-700 tabular-nums">
                                    {formatNumberId(x.miss)}
                                  </span>
                                </div>
                              </div>
                              <div className="flex h-14 flex-col items-center justify-center pt-1 text-center">
                                <span className="text-xs font-bold text-slate-800">
                                  Shift {x.s}
                                </span>
                                <span className="text-[11px] font-medium text-slate-400">
                                  {pctText}
                                </span>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>

                    {chartData.note && (
                      <p className="mt-3 border-t border-slate-100 pt-2.5 text-xs font-medium text-slate-500">
                        {chartData.note}
                      </p>
                    )}
                  </section>
                </div>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-16 text-center">
                  <div
                    className={`flex h-14 w-14 items-center justify-center rounded-2xl border ${accentSoft} ${accentText}`}
                  >
                    <span className="material-symbols-outlined text-3xl">
                      {mode === 'in' ? 'fact_check' : 'outbox'}
                    </span>
                  </div>
                  <h3 className="mt-4 text-sm font-bold text-slate-800">
                    {mode === 'in'
                      ? 'Unggah file ID Tag untuk memulai validasi IN'
                      : 'Unggah file Tally Sheet untuk memulai validasi OUT'}
                  </h3>
                  <p className="mt-1 max-w-md text-xs text-slate-500">
                    Data log transaksi diambil otomatis dari database berdasarkan tanggal operasional
                    dan shift (aturan 07:00 WIB) dan dicocokkan berdasarkan Part Number (mengabaikan
                    MD).
                  </p>
                </div>
              )}
            </div>

            {/* RIGHT COLUMN: Master Uploads + DB Log Control + Input Otomatis */}
            <aside className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              {/* Dropzone 1: Master File (ID Tag / Tally Sheet) */}
              <div
                role="button"
                tabIndex={0}
                onClick={() =>
                  (mode === 'in' ? tagInputRef : tallyInputRef).current?.click()
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    ;(mode === 'in' ? tagInputRef : tallyInputRef).current?.click()
                  }
                }}
                {...makeDropHandlers('master', (file) =>
                  void (mode === 'in'
                    ? handleLoadTagFile(file)
                    : handleLoadTallyFile(file))
                )}
                className={`cursor-pointer rounded-xl border-2 border-dashed p-3.5 transition-all ${
                  dragZone === 'master'
                    ? 'scale-[1.01] border-[#1E3A8A] bg-blue-50/60'
                    : (mode === 'in' ? tagData : tallyData)
                    ? mode === 'in'
                      ? 'border-solid border-teal-600 bg-teal-50/40'
                      : 'border-solid border-indigo-600 bg-indigo-50/40'
                    : 'border-slate-200 hover:border-slate-400 hover:bg-slate-50'
                }`}
              >
                <input
                  ref={tagInputRef}
                  type="file"
                  accept=".xlsx,.xlsm,.xls"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) void handleLoadTagFile(f)
                    e.target.value = ''
                  }}
                />
                <input
                  ref={tallyInputRef}
                  type="file"
                  accept=".xlsx,.xlsm,.xls"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) void handleLoadTallyFile(f)
                    e.target.value = ''
                  }}
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900">
                    {mode === 'in' ? 'ID Tag' : 'Tally Sheet'}
                  </span>
                  {(mode === 'in' ? tagData : tallyData) && (
                    <span className={`material-symbols-outlined text-base ${accentText}`}>
                      check_circle
                    </span>
                  )}
                </div>
                <p className="mt-1 break-all text-xs text-slate-500">
                  {mode === 'in'
                    ? tagData
                      ? `${tagData.fileName} · ${tagData.sheetNames.length} sheet`
                      : 'Klik atau seret file ID Tag (.xlsx)'
                    : tallyData
                    ? `${tallyData.fileName} · ${tallyData.sheets.length} sheet`
                    : 'Klik atau seret file Tally Sheet (.xlsx)'}
                </p>
              </div>

              {/* Dropzone 2: TAB_IN (shared across IN & OUT) */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => tabInInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    tabInInputRef.current?.click()
                  }
                }}
                {...makeDropHandlers('tabin', (file) => void handleLoadTabInFile(file))}
                className={`cursor-pointer rounded-xl border-2 border-dashed p-3.5 transition-all ${
                  dragZone === 'tabin'
                    ? 'scale-[1.01] border-[#1E3A8A] bg-blue-50/60'
                    : tabInState.count > 0
                    ? mode === 'in'
                      ? 'border-solid border-teal-600 bg-teal-50/40'
                      : 'border-solid border-indigo-600 bg-indigo-50/40'
                    : 'border-slate-200 hover:border-slate-400 hover:bg-slate-50'
                }`}
              >
                <input
                  ref={tabInInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) void handleLoadTabInFile(f)
                    e.target.value = ''
                  }}
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900">TAB_IN</span>
                  {tabInState.count > 0 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        setTabInState({ name: '', set: new Set(), count: 0, err: '' })
                      }}
                      className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:border-red-300 hover:text-red-600"
                    >
                      Hapus
                    </button>
                  )}
                </div>
                <p className="mt-1 break-all text-xs text-slate-500">
                  {tabInState.count > 0
                    ? `${tabInState.name} · ${formatNumberId(tabInState.count)} part`
                    : 'Klik atau seret Data.xlsx / Tab In.xlsx'}
                </p>
              </div>

              {/* DB Log Source Card (Replaces Scan Transaksi Excel Upload) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className={`h-2 w-2 rounded-full ${accentBar}`} />
                    <span className="text-xs font-bold text-slate-900">
                      Log Transaksi (Database)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadTrxFromDb(opDate, activeShifts)}
                    disabled={trxLoading}
                    title="Muat ulang data log dari database"
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 transition hover:border-slate-300 hover:text-slate-900 disabled:opacity-50"
                  >
                    <span
                      className={`material-symbols-outlined text-sm ${
                        trxLoading ? 'animate-spin' : ''
                      }`}
                    >
                      refresh
                    </span>
                    <span>Muat</span>
                  </button>
                </div>

                <div className="mt-3 flex flex-col gap-2.5">
                  <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-600">
                    Tanggal Operasional (07:00 – 07:00 WIB)
                    <input
                      type="date"
                      value={opDate}
                      onChange={(e) => {
                        if (e.target.value) setOpDate(e.target.value)
                      }}
                      className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 focus:border-[#1E3A8A] focus:outline-none focus:ring-2 focus:ring-blue-100"
                    />
                  </label>

                  <div>
                    <p className="mb-1 text-[11px] font-semibold text-slate-600">
                      {mode === 'in' ? 'Pilih Shift (bisa multi-shift)' : 'Pilih Shift (1 atau 3)'}
                    </p>
                    {mode === 'in' ? (
                      <div className="grid grid-cols-3 gap-1.5">
                        {([1, 2, 3] as ValidationShiftNumber[]).map((s) => {
                          const active = inShifts.includes(s)
                          const meta = trxData?.shiftsMeta.find((m) => m.shift === s)
                          return (
                            <button
                              key={s}
                              type="button"
                              onClick={() => toggleInShift(s)}
                              className={`flex flex-col items-center rounded-lg border px-2 py-1.5 text-xs font-bold transition ${
                                active
                                  ? 'border-teal-600 bg-teal-600 text-white shadow-xs'
                                  : 'border-slate-200 bg-white text-slate-600 hover:border-teal-300'
                              }`}
                            >
                              <span>Shift {s}</span>
                              <span
                                className={`text-[10px] font-medium ${
                                  active ? 'text-teal-100' : 'text-slate-400'
                                }`}
                              >
                                {meta ? `${formatNumberId(meta.keptCount)} baris` : '-'}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-1.5">
                        {([1, 3] as Array<1 | 3>).map((s) => {
                          const active = outShift === s
                          const meta = trxData?.shiftsMeta.find((m) => m.shift === s)
                          return (
                            <button
                              key={s}
                              type="button"
                              onClick={() => setOutShift(s)}
                              className={`flex flex-col items-center rounded-lg border px-2 py-1.5 text-xs font-bold transition ${
                                active
                                  ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white shadow-xs'
                                  : 'border-slate-200 bg-white text-slate-600 hover:border-indigo-300'
                              }`}
                            >
                              <span>Shift {s} {s === 1 ? '(Pagi)' : '(Malam)'}</span>
                              <span
                                className={`text-[10px] font-medium ${
                                  active ? 'text-blue-100' : 'text-slate-400'
                                }`}
                              >
                                {meta ? `${formatNumberId(meta.keptCount)} baris` : '-'}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  {/* DB Stats Summary */}
                  <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
                    {trxLoading ? (
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-500">
                        <span className="material-symbols-outlined animate-spin text-sm">
                          progress_activity
                        </span>
                        Memuat log transaksi…
                      </span>
                    ) : trxData ? (
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-700">
                            {formatNumberId(dbTotals.kept)} log aktif
                          </span>
                          <span className="font-mono text-[10px] text-slate-400">
                            WE {formatDateIdShort(trxData.weekEnding)}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] text-slate-500">
                          <span>Moving: {formatNumberId(dbTotals.moving)}</span>
                          <span>RE (Print): {formatNumberId(dbTotals.re)}</span>
                        </div>
                        {mode === 'out' && (
                          <p className="text-[10px] font-medium text-indigo-700">
                            Target Tally H-1: {formatDateIdShort(shiftDateMinusOne(opDate))}
                          </p>
                        )}
                      </div>
                    ) : (
                      <span className="text-slate-400">Belum ada data log.</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Input Otomatis Button */}
              <button
                type="button"
                disabled={autoBusy}
                onClick={() => void handleAutoInput()}
                className={`mt-auto flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold shadow-sm transition active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 ${accentBtn}`}
              >
                <span
                  className={`material-symbols-outlined text-lg ${
                    autoBusy ? 'animate-spin' : ''
                  }`}
                >
                  {autoBusy ? 'progress_activity' : 'folder_open'}
                </span>
                <span>
                  {autoBusy
                    ? 'Membaca Folder…'
                    : `Input Otomatis (${mode === 'in' ? 'ID Tag' : 'Tally'})`}
                </span>
              </button>
              <p className="text-center text-[10px] text-slate-400">
                Otomatis membaca file master &amp; Tab In.xlsx dari folder share (Chrome/Edge)
              </p>
            </aside>
          </div>

          {/* ─── Bottom Collapsible Hasil Card ───────────────────────────── */}
          {hasResult && (
            <section className="animate-page-enter rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900">
                    {mode === 'in' && inResult
                      ? `Sheet ${inResult.sheet} · ${inResult.shifts.map((s) => `Shift ${s}`).join(', ')}`
                      : mode === 'out' && outResult
                      ? `Sheet ${outResult.sheets.join(', ')} · Shift ${outResult.shifts.join(', ')}`
                      : 'Hasil'}
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-expanded={foldOpen}
                    onClick={() => setFoldOpen((prev) => !prev)}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    <span>{foldOpen ? 'Tutup' : 'Buka'}</span>
                    <span
                      className={`material-symbols-outlined text-base transition-transform duration-300 ${
                        foldOpen ? 'rotate-180' : ''
                      }`}
                    >
                      expand_more
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownload}
                    className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 text-xs font-bold shadow-xs transition active:scale-[0.98] ${accentBtn}`}
                  >
                    <span className="material-symbols-outlined text-base">download</span>
                    <span>Unduh .xlsx</span>
                  </button>
                </div>
              </div>

              {/* Smooth Accordion Fold */}
              <div
                className={`grid transition-[grid-template-rows,opacity,margin] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  foldOpen ? 'mt-4 grid-rows-[1fr] opacity-100' : 'mt-0 grid-rows-[0fr] opacity-0'
                }`}
                aria-hidden={!foldOpen}
              >
                <div className="min-h-0 overflow-hidden">
                  {/* Toolbar: Tabs + Chips + Search */}
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {mode === 'in' && inResult
                        ? (
                            [
                              ['all', 'Semua', inStats.tag],
                              ['ok', 'Sudah masuk', inStats.masuk],
                              ['miss', 'Belum masuk', inStats.miss],
                              ['extra', 'Sisa Scan', inStats.extra],
                              ...(inStats.tin > 0
                                ? ([['tin', 'Dikecualikan', inStats.tin]] as Array<
                                    [InTab, string, number]
                                  >)
                                : []),
                            ] as Array<[InTab, string, number]>
                          ).map(([k, label, count]) => (
                            <button
                              key={k}
                              type="button"
                              onClick={() => {
                                setInTab(k)
                                setInFilterItem('')
                                setInFilterLoc('')
                                setPopover(null)
                              }}
                              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                                inTab === k
                                  ? 'bg-teal-700 text-white shadow-xs'
                                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                              }`}
                            >
                              {label} <span className="font-mono">{formatNumberId(count)}</span>
                            </button>
                          ))
                        : outResult
                        ? (
                            [
                              ['all', 'Semua', outResult.list.length],
                              ['out', 'Sudah Out', outStats.out],
                              ['belum', 'Belum Out', outStats.miss],
                              ['extra', 'Sisa OUT', outResult.extra.length],
                              ...(outResult.tabin.length > 0
                                ? ([['tin', 'Dikecualikan', outResult.tabin.length]] as Array<
                                    [OutTab, string, number]
                                  >)
                                : []),
                              ['shift_out', 'Shift OUT', outResult.outRows.length],
                            ] as Array<[OutTab, string, number]>
                          ).map(([k, label, count]) => (
                            <button
                              key={k}
                              type="button"
                              onClick={() => {
                                setOutTab(k)
                                setOutFilterPart('')
                                setOutFilterStatus('')
                                setPopover(null)
                              }}
                              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                                outTab === k
                                  ? 'bg-[#1E3A8A] text-white shadow-xs'
                                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                              }`}
                            >
                              {label} <span className="font-mono">{formatNumberId(count)}</span>
                            </button>
                          ))
                        : null}
                    </div>

                    <div className="ml-auto flex flex-wrap items-center gap-2">
                      {activeFilterChips.map((chip) => (
                        <span
                          key={chip.key}
                          className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-medium text-[#1E3A8A]"
                        >
                          <span>
                            {chip.label}: <b>{chip.value}</b>
                          </span>
                          <button
                            type="button"
                            onClick={chip.onClear}
                            className="ml-0.5 text-xs font-bold leading-none hover:text-red-600"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                      <input
                        type="search"
                        value={mode === 'in' ? inSearch : outSearch}
                        onChange={(e) =>
                          mode === 'in'
                            ? setInSearch(e.target.value)
                            : setOutSearch(e.target.value)
                        }
                        placeholder="Filter teks..."
                        className="min-h-[36px] w-[210px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#1E3A8A] focus:outline-none focus:ring-2 focus:ring-blue-100"
                      />
                    </div>
                  </div>

                  {/* Table */}
                  <div className="max-h-[60vh] overflow-auto rounded-xl border border-slate-200">
                    {mode === 'in' && inResult ? (
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr>
                            {inResult.shifts.length > 1 && (
                              <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 font-bold text-slate-700">
                                Shift
                              </th>
                            )}
                            {inTab === 'extra' ? (
                              <>
                                {renderFilterHeader('Part', 'part')}
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  Total Scan
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  Sisa Qty
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  Jumlah Scan
                                </th>
                                {renderFilterHeader('Locator', 'loc')}
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 font-bold text-slate-700">
                                  Status
                                </th>
                              </>
                            ) : inTab === 'tin' ? (
                              <>
                                {renderFilterHeader('Part', 'part')}
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  QTY Tag
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  Total Scan
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 font-bold text-slate-700">
                                  Status
                                </th>
                              </>
                            ) : (
                              <>
                                {renderFilterHeader('ITEM', 'part')}
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  QTY Tag
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  Terpenuhi
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  Kurang
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 font-bold text-slate-700">
                                  <button
                                    type="button"
                                    onClick={() => setKOpen((v) => !v)}
                                    className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:border-teal-500"
                                  >
                                    KET {kOpen ? '‹' : '›'}
                                  </button>
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 font-bold text-slate-700">
                                  Status
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 font-bold text-slate-700">
                                  <button
                                    type="button"
                                    onClick={() => setUOpen((v) => !v)}
                                    className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:border-teal-500"
                                  >
                                    Unique {uOpen ? '‹' : '›'}
                                  </button>
                                </th>
                                {renderFilterHeader('Locator', 'loc')}
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 font-bold text-slate-700">
                                  Waktu
                                </th>
                              </>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {inFilteredRows.length === 0 ? (
                            <tr>
                              <td
                                colSpan={11}
                                className="px-4 py-10 text-center text-xs font-medium text-slate-400"
                              >
                                Tidak ada data
                              </td>
                            </tr>
                          ) : inTab === 'extra' ? (
                            (inFilteredRows as InExtraRow[]).map((x, i) => {
                              const locs = [...new Set(x.scans.map((u) => u.loc).filter(Boolean))].join(', ')
                              return (
                                <tr key={`${x.shift}-${x.part}-${i}`} className="hover:bg-teal-50/40">
                                  {inResult.shifts.length > 1 && (
                                    <td className="px-3 py-2 font-mono text-slate-600">{x.shift}</td>
                                  )}
                                  <td className="px-3 py-2 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                    {x.part}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800">
                                    {formatNumberId(x.totalScanQty)}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-amber-800">
                                    {formatNumberId(x.leftQty)}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600">
                                    {formatNumberId(x.scans.length)}
                                  </td>
                                  <td className="px-3 py-2 font-mono text-slate-700 whitespace-nowrap">
                                    {locs}
                                  </td>
                                  <td className="px-3 py-2 whitespace-nowrap">
                                    <span className="inline-flex rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                                      Sisa Scan
                                    </span>
                                    <span className="ml-2 text-[11px] text-slate-500">{x.k}</span>
                                  </td>
                                </tr>
                              )
                            })
                          ) : inTab === 'tin' ? (
                            (inFilteredRows as InTabInRow[]).map((x, i) => (
                              <tr key={`${x.shift}-${x.item}-${i}`} className="hover:bg-teal-50/40">
                                {inResult.shifts.length > 1 && (
                                  <td className="px-3 py-2 font-mono text-slate-600">{x.shift}</td>
                                )}
                                <td className="px-3 py-2 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                  {x.item}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800">
                                  {x.qty == null ? '—' : formatNumberId(x.qty)}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800">
                                  {formatNumberId(x.scanQty)}
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap">
                                  <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                                    Dikecualikan (TAB_IN)
                                  </span>
                                </td>
                              </tr>
                            ))
                          ) : (
                            (inFilteredRows as InListItem[]).map((x, i) => {
                              const locs = [...new Set(x.us.map((u) => u.loc).filter(Boolean))].join(', ')
                              const uNames = x.us.map((u) => u.unique).filter(Boolean)
                              const uTxt = uNames.length
                                ? uNames[0] + (uNames.length > 1 ? ` +${uNames.length - 1}` : '')
                                : ''
                              const tTxt = x.us.length
                                ? formatWibTime(Math.max(...x.us.map((u) => u.t)))
                                : ''
                              return (
                                <tr
                                  key={`${x.shift}-${x.row}-${i}`}
                                  className={`hover:bg-teal-50/50 ${
                                    x.status === 'miss' ? 'bg-red-50/40' : ''
                                  }`}
                                >
                                  {inResult.shifts.length > 1 && (
                                    <td className="px-3 py-2 font-mono text-slate-600">
                                      {x.shift}
                                    </td>
                                  )}
                                  <td className="px-3 py-2 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                    {x.item}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800">
                                    {x.qty == null ? '' : formatNumberId(x.qty)}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800">
                                    {formatNumberId(x.take)}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-red-700">
                                    {x.short ? formatNumberId(x.short) : ''}
                                  </td>
                                  <td className="px-3 py-2 text-slate-600 whitespace-nowrap">
                                    {kOpen ? x.ket : ''}
                                  </td>
                                  <td className="px-3 py-2 whitespace-nowrap">
                                    {x.status === 'miss' ? (
                                      <span className="inline-flex rounded-md bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700">
                                        Belum masuk
                                      </span>
                                    ) : (
                                      <span className="inline-flex rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                                        OK
                                      </span>
                                    )}
                                    {x.k && (
                                      <span className="ml-2 text-[11px] text-slate-500">
                                        {x.k}
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">
                                    {uOpen ? uTxt : ''}
                                  </td>
                                  <td className="px-3 py-2 font-mono text-slate-700 whitespace-nowrap">
                                    {locs}
                                  </td>
                                  <td className="px-3 py-2 font-mono text-slate-500 whitespace-nowrap">
                                    {tTxt}
                                  </td>
                                </tr>
                              )
                            })
                          )}
                        </tbody>
                      </table>
                    ) : outResult ? (
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr>
                            {outTab === 'shift_out' ? (
                              <>
                                {renderFilterHeader('Part', 'part')}
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 font-bold text-slate-700">
                                  Unique
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  Qty
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 font-bold text-slate-700">
                                  Locator
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 font-bold text-slate-700">
                                  Waktu
                                </th>
                                {renderFilterHeader('Status', 'status')}
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 font-bold text-slate-700">
                                  Keterangan
                                </th>
                              </>
                            ) : outTab === 'extra' ? (
                              <>
                                {renderFilterHeader('Part', 'part')}
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  Qty OUT
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  RELABEL
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  Sisa OUT
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 font-bold text-slate-700">
                                  Status
                                </th>
                              </>
                            ) : outTab === 'tin' ? (
                              <>
                                {renderFilterHeader('Part', 'part')}
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 font-bold text-slate-700">
                                  Line
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  Qty Tally
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  Qty OUT
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  RELABEL
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  Sisa OUT
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 font-bold text-slate-700">
                                  Status
                                </th>
                              </>
                            ) : (
                              <>
                                {renderFilterHeader('Part', 'part')}
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 font-bold text-slate-700">
                                  Line
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  Qty Tally
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  Terpenuhi
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-bold text-slate-700">
                                  Kurang
                                </th>
                                <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-2.5 font-bold text-slate-700">
                                  Status
                                </th>
                              </>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {outFilteredRows.length === 0 ? (
                            <tr>
                              <td
                                colSpan={8}
                                className="px-4 py-10 text-center text-xs font-medium text-slate-400"
                              >
                                Tidak ada data
                              </td>
                            </tr>
                          ) : outTab === 'shift_out' ? (
                            (outFilteredRows as typeof outResult.outRows).map((r) => (
                              <tr key={r.id} className="hover:bg-indigo-50/40">
                                <td className="px-3 py-2 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                  {r.part}
                                </td>
                                <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">
                                  {r.unique}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800">
                                  {r.qty == null ? '' : formatNumberId(r.qty)}
                                </td>
                                <td className="px-3 py-2 font-mono text-slate-700 whitespace-nowrap">
                                  {r.sourceLocator || r.loc || '-'}
                                </td>
                                <td className="px-3 py-2 font-mono text-slate-500 whitespace-nowrap">
                                  {r.timeText}
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap">
                                  <span
                                    className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                                      OUT_STATUS_BADGE[r.status]
                                    }`}
                                  >
                                    {r.status}
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-slate-600 whitespace-nowrap">
                                  {r.ket || (r.source === 'labels' ? 'Print Log' : '-')}
                                </td>
                              </tr>
                            ))
                          ) : (
                            (outFilteredRows as OutComparisonRow[]).map((x, idx) => {
                              const rowKey = `${outTab}-${x.shift}-${x.part}-${idx}`
                              const isExp = expandedOutKeys.has(rowKey)
                              const colSpan = outTab === 'extra' ? 5 : outTab === 'tin' ? 7 : 6
                              const statusBadge =
                                x.status === 'out'
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : x.status === 'belum'
                                  ? 'bg-red-100 text-red-700'
                                  : 'bg-amber-100 text-amber-800'
                              const statusText =
                                x.status === 'out'
                                  ? 'Sudah Out'
                                  : x.status === 'belum'
                                  ? 'Belum Out'
                                  : x.status === 'extra'
                                  ? 'Sisa OUT'
                                  : 'Dikecualikan'
                              return (
                                <Fragment key={rowKey}>
                                  <tr
                                    onClick={() => toggleOutExpand(rowKey)}
                                    title="Klik untuk rincian Pool OUT"
                                    className={`cursor-pointer transition hover:bg-indigo-50/50 ${
                                      x.status === 'belum' ? 'bg-red-50/40' : ''
                                    }`}
                                  >
                                    <td className="px-3 py-2 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                      <span className="mr-1.5 inline-block w-3 text-slate-400">
                                        {isExp ? '▾' : '▸'}
                                      </span>
                                      {x.part}
                                    </td>
                                    {outTab === 'extra' ? (
                                      <>
                                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                                          {formatNumberId(x.out)}
                                        </td>
                                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                                          {x.relabel ? formatNumberId(x.relabel) : ''}
                                        </td>
                                        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                                          {formatNumberId(x.net)}
                                        </td>
                                      </>
                                    ) : outTab === 'tin' ? (
                                      <>
                                        <td className="px-3 py-2 text-slate-600 whitespace-nowrap">
                                          {x.po}
                                        </td>
                                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                                          {x.tally == null ? '' : formatNumberId(x.tally)}
                                        </td>
                                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                                          {formatNumberId(x.out)}
                                        </td>
                                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                                          {x.relabel ? formatNumberId(x.relabel) : ''}
                                        </td>
                                        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                                          {formatNumberId(x.net)}
                                        </td>
                                      </>
                                    ) : (
                                      <>
                                        <td className="px-3 py-2 text-slate-600 whitespace-nowrap">
                                          {x.po}
                                        </td>
                                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                                          {x.tally == null ? '' : formatNumberId(x.tally)}
                                        </td>
                                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                                          {formatNumberId(x.take ?? 0)}
                                        </td>
                                        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-red-700">
                                          {x.short ? formatNumberId(x.short) : ''}
                                        </td>
                                      </>
                                    )}
                                    <td className="px-3 py-2 whitespace-nowrap">
                                      <span
                                        className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-bold ${statusBadge}`}
                                      >
                                        {statusText}
                                      </span>
                                      {x.k && (
                                        <span className="ml-2 text-[11px] text-slate-500">
                                          {x.k}
                                        </span>
                                      )}
                                    </td>
                                  </tr>
                                  {isExp && (
                                    <tr className="animate-fade-in bg-slate-50/90">
                                      <td colSpan={colSpan} className="px-4 py-3">
                                        <div className="grid gap-1.5 text-[11px] text-slate-700">
                                          <div>
                                            <b className="inline-block w-28 text-slate-500">
                                              Tally
                                            </b>
                                            {x.tallyDet.length > 0
                                              ? x.tallyDet.map((d, j) => (
                                                  <span key={j} className="mr-3 inline-block">
                                                    {d.po ? `Line ${d.po} · ` : ''}
                                                    {d.blok} {formatNumberId(d.qty)}
                                                    {d.ket ? ` (${d.ket})` : ''}
                                                  </span>
                                                ))
                                              : '-'}
                                          </div>
                                          <div>
                                            <b className="inline-block w-28 text-slate-500">
                                              OUT
                                            </b>
                                            {x.outRows.length > 0
                                              ? x.outRows.map((r, j) => (
                                                  <span key={j} className="mr-3 inline-block font-mono">
                                                    {r.unique} {formatNumberId(r.qty ?? 0)}{' '}
                                                    <span className="text-slate-400">
                                                      {r.sourceLocator || r.loc}
                                                      {r.status === 'THROW' ? ' · THROW' : ''}
                                                    </span>
                                                  </span>
                                                ))
                                              : 'belum ada scan OUT'}
                                          </div>
                                          <div>
                                            <b className="inline-block w-28 text-slate-500">
                                              OUT PREPARE
                                            </b>
                                            {x.prepareRows.length > 0 ? (
                                              <>
                                                {x.prepareRows.map((r, j) => (
                                                  <span key={j} className="mr-3 inline-block font-mono">
                                                    {r.unique} {formatNumberId(r.qty ?? 0)}
                                                  </span>
                                                ))}
                                                <span className="text-slate-400">
                                                  (total {formatNumberId(x.prepare)}, tidak mengurangi Tally)
                                                </span>
                                              </>
                                            ) : (
                                              '-'
                                            )}
                                          </div>
                                          <div>
                                            <b className="inline-block w-28 text-slate-500">
                                              RE (Print Log)
                                            </b>
                                            {x.relabelRows.length > 0
                                              ? x.relabelRows.map((r, j) => (
                                                  <span key={j} className="mr-3 inline-block font-mono">
                                                    {r.unique} {formatNumberId(r.qty ?? 0)}
                                                  </span>
                                                ))
                                              : '-'}
                                          </div>
                                          <div>
                                            <b className="inline-block w-28 text-slate-500">
                                              THROW
                                            </b>
                                            {x.throwRows.length > 0 ? (
                                              <>
                                                {x.throwRows.map((r, j) => (
                                                  <span key={j} className="mr-3 inline-block font-mono">
                                                    {r.unique} {formatNumberId(r.qty ?? 0)}
                                                  </span>
                                                ))}
                                                <span className="text-slate-400">
                                                  (total {formatNumberId(x.throwQty)}, sudah termasuk OUT)
                                                </span>
                                              </>
                                            ) : (
                                              '-'
                                            )}
                                          </div>
                                          {x.take !== undefined && (
                                            <div className="pt-1 text-slate-600">
                                              <b className="inline-block w-28 text-slate-500">
                                                Pool OUT
                                              </b>
                                              <span className="mr-3">
                                                OUT {formatNumberId(x.out)} − RE{' '}
                                                {formatNumberId(x.relabel)} ={' '}
                                                <b>{formatNumberId(x.net)}</b>
                                              </span>
                                              <span className="mr-3">
                                                sebelum {formatNumberId(x.before ?? 0)}
                                              </span>
                                              <span className="mr-3">
                                                dipakai {formatNumberId(x.take)}
                                              </span>
                                              <span>sisa {formatNumberId(x.after ?? 0)}</span>
                                            </div>
                                          )}
                                        </div>
                                      </td>
                                    </tr>
                                  )}
                                </Fragment>
                              )
                            })
                          )}
                        </tbody>
                      </table>
                    ) : null}
                  </div>

                  {/* Table Footer Summary */}
                  <p className="mt-3 text-xs font-medium text-slate-500">
                    {mode === 'in' && inResult
                      ? `${formatNumberId(inStats.scans)} scan · ${formatNumberId(
                          inStats.mc
                        )} baris MC disembunyikan · ${formatNumberId(
                          inStats.tin
                        )} dikecualikan (TAB_IN) · dicocokkan berdasarkan akumulasi Part Number per shift (MD diabaikan)`
                      : mode === 'out' && outResult
                      ? `${formatNumberId(outResult.scans)} baris log · ${formatNumberId(
                          outResult.unique
                        )} Unique · ${formatNumberId(outResult.rawOut)} baris OUT${
                          outResult.rawOut !== outResult.finalOut
                            ? ` (${formatNumberId(outResult.finalOut)} final)`
                            : ''
                        }${
                          outResult.prepareQty
                            ? ` · ${formatNumberId(outResult.prepareQty)} qty OUT PREPARE`
                            : ''
                        }${
                          outResult.throwQty
                            ? ` · ${formatNumberId(outResult.throwQty)} qty THROW (termasuk OUT)`
                            : ''
                        }${
                          outResult.relabelQty
                            ? ` · ${formatNumberId(outResult.relabelQty)} qty RE (log print)`
                            : ''
                        }`
                      : ''}
                  </p>
                </div>
              </div>
            </section>
          )}
        </div>
      </main>

      {/* ─── Excel-Style Column Filter Popover ───────────────────────────── */}
      {popover && (
        <div
          data-filter-pop
          style={{ top: popover.top, left: popover.left }}
          className="animate-pop-in fixed z-[9999] w-[264px] rounded-xl border border-slate-200 bg-white p-2.5 shadow-xl"
        >
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Filter {popover.label}
          </p>
          <input
            type="text"
            autoFocus
            value={popover.search}
            onChange={(e) =>
              setPopover((prev) => (prev ? { ...prev, search: e.target.value } : null))
            }
            placeholder={`Cari ${popover.label}...`}
            className="mb-2 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#1E3A8A] focus:bg-white focus:outline-none"
          />
          <div className="max-h-[220px] overflow-y-auto">
            <button
              type="button"
              onClick={() => applyPopoverValue('')}
              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                !popoverData.current
                  ? 'bg-[#1E3A8A] font-semibold text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span>(Pilih Semua / Reset)</span>
              <span className="font-mono text-[11px] opacity-80">
                {popoverData.total}
              </span>
            </button>
            {popoverData.options.map((opt) => (
              <button
                key={opt.val}
                type="button"
                onClick={() => applyPopoverValue(opt.val)}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                  popoverData.current === opt.val
                    ? 'bg-[#1E3A8A] font-semibold text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="truncate pr-2 font-mono">{opt.val}</span>
                <span className="shrink-0 font-mono text-[11px] opacity-80">
                  {opt.count}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

