import fs from 'node:fs'
import path from 'node:path'

const DEFAULT_INPUT = path.resolve('database', 'importData', 'Last_Trx_Current_2026_01-03.xml')
const DEFAULT_OUT_DIR = path.resolve('database', 'queryData')
const BATCH_SIZE = 500
const SPECIAL_LOCATORS = new Set(['OUT', 'THROW', 'RE', 'RETURN'])

function parseCliArgs(argv) {
  let outDir = DEFAULT_OUT_DIR
  let monthsFilter = null
  let activeOnly = false
  let singleFile = null
  let fromDate = null
  let toDate = null
  const positional = []

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--out') {
      if (i + 1 >= argv.length) throw new Error('--out requires a directory path')
      outDir = path.resolve(argv[++i])
    } else if (arg.startsWith('--out=')) {
      outDir = path.resolve(arg.slice('--out='.length))
    } else if (arg === '--months') {
      if (i + 1 >= argv.length) throw new Error('--months requires a value like 2026-04..2026-12')
      monthsFilter = parseMonthsFilter(argv[++i])
    } else if (arg.startsWith('--months=')) {
      monthsFilter = parseMonthsFilter(arg.slice('--months='.length))
    } else if (arg === '--active-only') {
      activeOnly = true
    } else if (arg === '--single-file') {
      if (i + 1 >= argv.length) throw new Error('--single-file requires a filename')
      singleFile = path.basename(argv[++i])
    } else if (arg.startsWith('--single-file=')) {
      singleFile = path.basename(arg.slice('--single-file='.length))
    } else if (arg === '--from') {
      if (i + 1 >= argv.length) throw new Error('--from requires a date (YYYY-MM-DD)')
      fromDate = argv[++i].trim()
    } else if (arg.startsWith('--from=')) {
      fromDate = arg.slice('--from='.length).trim()
    } else if (arg === '--to') {
      if (i + 1 >= argv.length) throw new Error('--to requires a date (YYYY-MM-DD)')
      toDate = argv[++i].trim()
    } else if (arg.startsWith('--to=')) {
      toDate = arg.slice('--to='.length).trim()
    } else {
      positional.push(arg)
    }
  }

  if (fromDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) {
    throw new Error(`Invalid --from date: "${fromDate}" (expected YYYY-MM-DD)`)
  }
  if (toDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
    throw new Error(`Invalid --to date: "${toDate}" (expected YYYY-MM-DD)`)
  }
  if (fromDate !== null && toDate !== null && fromDate > toDate) {
    throw new Error(`Invalid date range: --from (${fromDate}) is after --to (${toDate})`)
  }

  let inputPaths
  // Keep legacy compatibility: node script.mjs <input.xml> <outputDir>
  if (
    positional.length === 2 &&
    !positional[1].toLowerCase().endsWith('.xml') &&
    outDir === DEFAULT_OUT_DIR
  ) {
    inputPaths = [path.resolve(positional[0])]
    outDir = path.resolve(positional[1])
  } else if (positional.length === 0) {
    inputPaths = [DEFAULT_INPUT]
  } else {
    inputPaths = positional.map((p) => path.resolve(p))
  }

  return { inputPaths, outDir, monthsFilter, activeOnly, singleFile, fromDate, toDate }
}

function parseMonthsFilter(spec) {
  const trimmed = spec.trim()
  const rangeMatch = /^(\d{4}-\d{2})\.\.(\d{4}-\d{2})$/.exec(trimmed)
  if (rangeMatch) {
    const [, from, to] = rangeMatch
    if (from > to) throw new Error(`Invalid --months range: ${trimmed}`)
    return {
      label: `${from}..${to}`,
      matches: (monthKey) => monthKey >= from && monthKey <= to,
    }
  }

  const parts = trimmed
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean)
  for (const p of parts) {
    if (!/^\d{4}-\d{2}$/.test(p)) {
      throw new Error(`Invalid month key in --months: "${p}" (expected YYYY-MM)`)
    }
  }
  const set = new Set(parts)
  return {
    label: [...set].sort().join(', '),
    matches: (monthKey) => set.has(monthKey),
  }
}

function decodeXmlEntities(value) {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (match, entity) => {
    switch (entity) {
      case 'amp':
        return '&'
      case 'lt':
        return '<'
      case 'gt':
        return '>'
      case 'quot':
        return '"'
      case 'apos':
        return "'"
      default: {
        if (entity.startsWith('#x')) {
          const code = Number.parseInt(entity.slice(2), 16)
          return Number.isNaN(code) ? match : String.fromCodePoint(code)
        }
        if (entity.startsWith('#')) {
          const code = Number.parseInt(entity.slice(1), 10)
          return Number.isNaN(code) ? match : String.fromCodePoint(code)
        }
        return match
      }
    }
  })
}

function extractTag(block, tag) {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`)
  const match = re.exec(block)
  if (!match) return ''
  return decodeXmlEntities(match[1]).trim()
}

function toPgTimestamp(isoLocal) {
  const trimmed = isoLocal.trim()
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    return `${trimmed.replace('T', ' ')}+07`
  }
  return trimmed
}

function toEpochSeconds(isoLocal) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(isoLocal.trim())
  if (!match) return Number.NaN
  return (
    Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6])
    ) / 1000
  )
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL'
  return `'${String(value).replace(/'/g, "''")}'`
}

function collapseOneSecondBursts(sortedEvents, matchSameKey) {
  if (sortedEvents.length <= 1) return { deduped: sortedEvents, collapsed: 0 }

  const deduped = []
  let collapsed = 0

  for (const event of sortedEvents) {
    if (deduped.length === 0) {
      deduped.push(event)
      continue
    }
    const prev = deduped[deduped.length - 1]
    const delta = event.epochSec - prev.epochSec
    if (
      matchSameKey(prev, event) &&
      !Number.isNaN(delta) &&
      delta >= 0 &&
      delta <= 1
    ) {
      // Keep the LAST event in a <= 1s duplicate burst
      deduped[deduped.length - 1] = event
      collapsed += 1
    } else {
      deduped.push(event)
    }
  }

  return { deduped, collapsed }
}

function buildFinalRow(evs) {
  let part = ''
  let firstInTime = null
  let lastRack = null
  let prevRack = null

  for (const e of evs) {
    if (e.part) part = e.part
    if (e.loc && !SPECIAL_LOCATORS.has(e.loc)) {
      if (!firstInTime) firstInTime = e.time
      if (lastRack && lastRack !== e.loc) {
        prevRack = lastRack
      }
      lastRack = e.loc
    }
  }

  const last = evs[evs.length - 1]
  const recoveredBlankPart = !last.part && Boolean(part)
  const fallbackBlankPart = !last.part && !part

  const finalPart = last.part || part || '-'
  const finalQty = last.qty
  const uniq = last.uniq
  const eventTime = last.time
  const resolvedFirstIn = firstInTime || evs[0].time
  const monthKey = eventTime.slice(0, 7)
  const locatorCode = lastRack || '-'

  let eventKind
  let itemStatus
  let keterangan = null
  let throwReason = null
  let dispatchedAt = null
  let dispatchedBy = null
  let dispatchNote = null
  let createdAt = eventTime
  const updatedAt = eventTime
  let summaryCategory

  if (last.loc === 'OUT') {
    eventKind = 'OUT'
    summaryCategory = 'OUT'
    itemStatus = 'dispatched'
    keterangan = 'OUT'
    dispatchedAt = eventTime
    dispatchedBy = 'USER'
    dispatchNote = 'OUT'
    createdAt = eventTime
  } else if (last.loc === 'THROW') {
    eventKind = 'THROW'
    summaryCategory = 'THROW'
    itemStatus = 'dispatched'
    keterangan = 'THROW'
    createdAt = resolvedFirstIn
  } else if (last.loc === 'RE' || last.loc === 'RETURN') {
    eventKind = 'THROW'
    summaryCategory = `THROW: ${last.loc}`
    itemStatus = 'dispatched'
    keterangan = 'THROW'
    throwReason = last.loc
    createdAt = resolvedFirstIn
  } else if (prevRack) {
    eventKind = 'MOVE'
    summaryCategory = 'MOVE'
    itemStatus = 'in_storage'
    keterangan = `Moved from ${prevRack} to ${lastRack}`
    createdAt = eventTime
  } else {
    eventKind = 'IN'
    summaryCategory = 'IN'
    itemStatus = 'in_storage'
    keterangan = null
    createdAt = eventTime
  }

  return {
    recoveredBlankPart,
    fallbackBlankPart,
    row: {
      monthKey,
      summaryCategory,
      part: finalPart,
      qty: finalQty,
      uniq,
      locatorCode,
      prevLocator: eventKind === 'MOVE' ? prevRack : null,
      eventKind,
      itemStatus,
      keterangan,
      throwReason,
      dispatchedAt: dispatchedAt ? toPgTimestamp(dispatchedAt) : null,
      dispatchedBy,
      dispatchNote,
      firstInAt: toPgTimestamp(resolvedFirstIn),
      createdAt: toPgTimestamp(createdAt),
      updatedAt: toPgTimestamp(updatedAt),
      sortTime: eventTime,
    },
  }
}

function main() {
  const { inputPaths, outDir, monthsFilter, activeOnly, singleFile, fromDate, toDate } =
    parseCliArgs(process.argv.slice(2))

  const dateRangeLabel =
    fromDate && toDate
      ? `${fromDate}..${toDate}`
      : fromDate
        ? `>= ${fromDate}`
        : toDate
          ? `<= ${toDate}`
          : null

  for (const p of inputPaths) {
    if (!fs.existsSync(p)) {
      throw new Error(`Input XML file not found: ${p}`)
    }
  }

  const groups = new Map()
  const blankUniqGroups = new Map()
  let totalRawRecords = 0
  let globalIdx = 0

  for (const inputPath of inputPaths) {
    console.log(`Reading ${inputPath} ...`)
    const xmlText = fs.readFileSync(inputPath, 'utf8')
    const blocks = xmlText.match(/<Trx_Current>[\s\S]*?<\/Trx_Current>/g) ?? []
    totalRawRecords += blocks.length
    console.log(`  Parsed ${blocks.length} raw <Trx_Current> records.`)

    for (let i = 0; i < blocks.length; i += 1) {
      const block = blocks[i]
      const part = extractTag(block, 'Part').toUpperCase()
      const rawQty = extractTag(block, 'Qty')
      const parsedQty = Number.parseInt(rawQty, 10)
      const qty = Number.isNaN(parsedQty) || parsedQty < 0 ? 0 : parsedQty
      const rawUniq = extractTag(block, 'Unique').toUpperCase()
      const uniq = rawUniq.length > 0 ? rawUniq : null
      const loc = extractTag(block, 'Locator').toUpperCase()
      const time = extractTag(block, 'Time')

      if (!time) continue

      const record = {
        idx: globalIdx++,
        part,
        qty,
        uniq,
        loc,
        time,
        epochSec: toEpochSeconds(time),
      }

      if (uniq === null) {
        const key = `${part}|${qty}|${loc}`
        let bucket = blankUniqGroups.get(key)
        if (!bucket) {
          bucket = []
          blankUniqGroups.set(key, bucket)
        }
        bucket.push(record)
      } else {
        let bucket = groups.get(uniq)
        if (!bucket) {
          bucket = []
          groups.set(uniq, bucket)
        }
        bucket.push(record)
      }
    }
  }

  const finalRows = []
  let recoveredBlankParts = 0
  let fallbackBlankParts = 0
  let collapsedUniqueBursts = 0
  let collapsedBlankBursts = 0

  // 1. Non-null Unique groups: sort -> collapse <= 1s same-locator bursts (keep last) -> 1 final row
  for (const evs of groups.values()) {
    evs.sort((a, b) => a.time.localeCompare(b.time) || a.idx - b.idx)
    const { deduped, collapsed } = collapseOneSecondBursts(
      evs,
      (prev, curr) => prev.loc === curr.loc
    )
    collapsedUniqueBursts += collapsed

    const built = buildFinalRow(deduped)
    if (built.recoveredBlankPart) recoveredBlankParts += 1
    if (built.fallbackBlankPart) fallbackBlankParts += 1
    finalRows.push(built.row)
  }

  // 2. Blank-Unique records: grouped by part|qty|loc -> collapse <= 1s bursts (keep last) -> 1 row per surviving event
  for (const evs of blankUniqGroups.values()) {
    evs.sort((a, b) => a.time.localeCompare(b.time) || a.idx - b.idx)
    const { deduped, collapsed } = collapseOneSecondBursts(evs, () => true)
    collapsedBlankBursts += collapsed

    for (const ev of deduped) {
      const built = buildFinalRow([ev])
      if (built.recoveredBlankPart) recoveredBlankParts += 1
      if (built.fallbackBlankPart) fallbackBlankParts += 1
      finalRows.push(built.row)
    }
  }

  const byBucket = new Map()
  for (const row of finalRows) {
    if (monthsFilter && !monthsFilter.matches(row.monthKey)) continue
    const rowDate = row.sortTime.slice(0, 10)
    if (fromDate && rowDate < fromDate) continue
    if (toDate && rowDate > toDate) continue
    if (activeOnly && row.eventKind !== 'IN' && row.eventKind !== 'MOVE') continue
    const key = singleFile ?? row.monthKey
    let bucket = byBucket.get(key)
    if (!bucket) {
      bucket = []
      byBucket.set(key, bucket)
    }
    bucket.push(row)
  }

  fs.mkdirSync(outDir, { recursive: true })

  const sourceLabel =
    inputPaths.length === 1
      ? path.basename(inputPaths[0])
      : inputPaths.map((p) => path.basename(p)).join(', ')
  const bucketKeys = [...byBucket.keys()].sort()
  const generatedFiles = []

  for (const bucketKey of bucketKeys) {
    const rows = byBucket.get(bucketKey)
    rows.sort(
      (a, b) =>
        a.sortTime.localeCompare(b.sortTime) ||
        (a.uniq ?? '').localeCompare(b.uniq ?? '')
    )

    const counts = {
      IN: 0,
      MOVE: 0,
      OUT: 0,
      THROW: 0,
      'THROW: RE': 0,
      'THROW: RETURN': 0,
    }
    let zeroQtyCount = 0
    for (const r of rows) {
      counts[r.summaryCategory] = (counts[r.summaryCategory] ?? 0) + 1
      if (r.qty === 0) zeroQtyCount += 1
    }

    const outFileName = singleFile
      ? singleFile
      : `import_log_${bucketKey.replace('-', '_')}.sql`
    const outFilePath = path.join(outDir, outFileName)
    const rangeLabel = singleFile
      ? monthsFilter
        ? monthsFilter.label
        : 'all months'
      : bucketKey

    const lines = []
    lines.push('-- ============================================================')
    lines.push(`-- ${outFileName}`)
    lines.push(`-- Source XML : ${sourceLabel}`)
    lines.push(`-- Month      : ${rangeLabel}`)
    if (dateRangeLabel) {
      lines.push(`-- Date range : ${dateRangeLabel}`)
    }
    if (activeOnly) {
      lines.push('-- Active only: YES (only IN & MOVE in_storage rows; OUT/THROW excluded)')
    }
    lines.push(`-- Total rows : ${rows.length} (1 final-state row per Unique, <=1s bursts collapsed to last)`)
    lines.push('-- Breakdown  :')
    lines.push(`--   IN            : ${counts.IN}`)
    lines.push(`--   MOVE          : ${counts.MOVE}`)
    lines.push(`--   OUT           : ${counts.OUT}`)
    lines.push(`--   THROW         : ${counts.THROW}`)
    lines.push(`--   THROW: RE     : ${counts['THROW: RE']}`)
    lines.push(`--   THROW: RETURN : ${counts['THROW: RETURN']}`)
    lines.push(`--   (qty = 0 rows : ${zeroQtyCount} — inserted into items & log_entry, skipped in trx_current)`)
    lines.push('-- Attribution: Default USER account (NIK: USER, Name: User)')
    lines.push('-- Prereq     : Run database/migrations/000_main_query.sql first so')
    lines.push("--              public.profiles contains NIK = 'USER' and items has no is_manual column.")
    lines.push('-- Idempotent : Safe to re-run; skips same/newer rows and replaces older prior-month rows.')
    lines.push('-- ============================================================')
    lines.push('')
    lines.push('BEGIN;')
    lines.push('')
    lines.push('DO $$')
    lines.push('DECLARE')
    lines.push('  v_user_id uuid;')
    lines.push('BEGIN')
    lines.push('  SELECT id INTO v_user_id')
    lines.push('  FROM public.profiles')
    lines.push("  WHERE upper(nik) = 'USER'")
    lines.push('  LIMIT 1;')
    lines.push('')
    lines.push('  IF v_user_id IS NULL THEN')
    lines.push("    RAISE EXCEPTION 'Default USER account (NIK: USER) not found in public.profiles. Run 000_main_query.sql first.';")
    lines.push('  END IF;')
    lines.push('')
    lines.push("  PERFORM set_config('app.current_user_id', v_user_id::text, true);")
    lines.push('END')
    lines.push('$$;')
    lines.push('')
    lines.push('CREATE TEMP TABLE _tmp_import_log (')
    lines.push('  trx_id        uuid        NOT NULL DEFAULT gen_random_uuid(),')
    lines.push('  part          text        NOT NULL,')
    lines.push('  qty           integer     NOT NULL,')
    lines.push('  unique_id     text,')
    lines.push('  locator_code  text        NOT NULL,')
    lines.push('  prev_locator  text,')
    lines.push('  event_kind    text        NOT NULL,')
    lines.push('  item_status   text        NOT NULL,')
    lines.push('  keterangan    text,')
    lines.push('  throw_reason  text,')
    lines.push('  dispatched_at timestamptz,')
    lines.push('  dispatched_by text,')
    lines.push('  dispatch_note text,')
    lines.push('  first_in_at   timestamptz NOT NULL,')
    lines.push('  created_at    timestamptz NOT NULL,')
    lines.push('  updated_at    timestamptz NOT NULL')
    lines.push(') ON COMMIT DROP;')
    lines.push('')

    const insertHeader =
      'INSERT INTO _tmp_import_log (part, qty, unique_id, locator_code, prev_locator, event_kind, item_status, keterangan, throw_reason, dispatched_at, dispatched_by, dispatch_note, first_in_at, created_at, updated_at) VALUES'

    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      const batch = rows.slice(i, i + BATCH_SIZE)
      lines.push(insertHeader)
      for (let j = 0; j < batch.length; j += 1) {
        const r = batch[j]
        const tuple = `(${[
          sqlLiteral(r.part),
          String(r.qty),
          sqlLiteral(r.uniq),
          sqlLiteral(r.locatorCode),
          sqlLiteral(r.prevLocator),
          sqlLiteral(r.eventKind),
          sqlLiteral(r.itemStatus),
          sqlLiteral(r.keterangan),
          sqlLiteral(r.throwReason),
          sqlLiteral(r.dispatchedAt),
          sqlLiteral(r.dispatchedBy),
          sqlLiteral(r.dispatchNote),
          sqlLiteral(r.firstInAt),
          sqlLiteral(r.createdAt),
          sqlLiteral(r.updatedAt),
        ].join(', ')})`
        lines.push(j === batch.length - 1 ? `${tuple};` : `${tuple},`)
      }
      lines.push('')
    }

    lines.push('-- 1. Skip rows already present in public.items with the same or newer event timestamp (idempotency guard)')
    lines.push('DELETE FROM _tmp_import_log s')
    lines.push('WHERE (')
    lines.push('  s.unique_id IS NOT NULL')
    lines.push('  AND EXISTS (')
    lines.push('    SELECT 1 FROM public.items i')
    lines.push('    WHERE i.deleted_at IS NULL')
    lines.push('      AND i.unique_id IS NOT NULL')
    lines.push('      AND upper(trim(i.unique_id)) = upper(trim(s.unique_id))')
    lines.push("      AND (CASE WHEN upper(trim(coalesce(i.keterangan, ''))) = 'THROW' THEN i.updated_at ELSE i.created_at END) >= s.updated_at")
    lines.push('  )')
    lines.push(') OR (')
    lines.push('  s.unique_id IS NULL')
    lines.push('  AND EXISTS (')
    lines.push('    SELECT 1 FROM public.items i')
    lines.push('    WHERE i.deleted_at IS NULL')
    lines.push('      AND i.unique_id IS NULL')
    lines.push('      AND i.item_name = s.part')
    lines.push('      AND i.qty = s.qty')
    lines.push("      AND (CASE WHEN upper(trim(coalesce(i.keterangan, ''))) = 'THROW' THEN i.updated_at ELSE i.created_at END) = s.updated_at")
    lines.push("      AND coalesce(i.keterangan, '') = coalesce(s.keterangan, '')")
    lines.push('  )')
    lines.push(');')
    lines.push('')

    lines.push('-- 2. Replace older prior-month rows for the same Unique (e.g. IN in Mar -> OUT/THROW/MOVE in Apr)')
    lines.push('--    Using DELETE + INSERT avoids firing the BEFORE UPDATE items_updated_at trigger.')
    lines.push('DELETE FROM public.items i')
    lines.push('WHERE i.deleted_at IS NULL')
    lines.push('  AND i.unique_id IS NOT NULL')
    lines.push('  AND EXISTS (')
    lines.push('    SELECT 1 FROM _tmp_import_log s')
    lines.push('    WHERE s.unique_id IS NOT NULL')
    lines.push('      AND upper(trim(s.unique_id)) = upper(trim(i.unique_id))')
    lines.push("      AND (CASE WHEN upper(trim(coalesce(i.keterangan, ''))) = 'THROW' THEN i.updated_at ELSE i.created_at END) < s.updated_at")
    lines.push('  );')
    lines.push('')

    lines.push('-- Ensure all parts exist in public.parts_master (FK from trx_current)')
    lines.push('INSERT INTO public.parts_master (part, description)')
    lines.push("SELECT DISTINCT s.part, 'na'")
    lines.push('FROM _tmp_import_log s')
    lines.push("WHERE s.part <> ''")
    lines.push('ON CONFLICT (part) DO NOTHING;')
    lines.push('')

    lines.push("-- Ensure placeholder '-' locator exists (soft-deleted so it stays hidden from active lists)")
    lines.push('INSERT INTO public.locators (code, description, max_capacity, deleted_at)')
    lines.push("SELECT '-', 'Unknown previous locator (historical import)', 10000, now()")
    lines.push("WHERE EXISTS (SELECT 1 FROM _tmp_import_log WHERE locator_code = '-')")
    lines.push("  AND NOT EXISTS (SELECT 1 FROM public.locators WHERE code = '-');")
    lines.push('')

    lines.push('-- Ensure all referenced real rack locators exist in public.locators')
    lines.push('INSERT INTO public.locators (code, description, max_capacity)')
    lines.push('SELECT DISTINCT s.locator_code, NULL, 50000')
    lines.push('FROM _tmp_import_log s')
    lines.push("WHERE s.locator_code <> '-'")
    lines.push('  AND NOT EXISTS (')
    lines.push('    SELECT 1 FROM public.locators l')
    lines.push('    WHERE l.code = s.locator_code AND l.deleted_at IS NULL')
    lines.push('  );')
    lines.push('')

    lines.push('-- Bump max_capacity so items_capacity trigger never rejects historical in_storage stock')
    lines.push('UPDATE public.locators l')
    lines.push('SET max_capacity = GREATEST(l.max_capacity, public.locator_occupancy(l.id) + req.incoming_qty)')
    lines.push('FROM (')
    lines.push('  SELECT locator_code, SUM(qty)::integer AS incoming_qty')
    lines.push('  FROM _tmp_import_log')
    lines.push("  WHERE item_status = 'in_storage' AND qty > 0 AND locator_code <> '-'")
    lines.push('  GROUP BY locator_code')
    lines.push(') req')
    lines.push('WHERE l.code = req.locator_code')
    lines.push('  AND l.deleted_at IS NULL')
    lines.push('  AND public.locator_occupancy(l.id) + req.incoming_qty > l.max_capacity;')
    lines.push('')

    lines.push('-- Insert final-state rows into public.items (user_nik & user_name stamped by items_attribution trigger)')
    lines.push('WITH resolved_locators AS (')
    lines.push('  SELECT DISTINCT ON (l.code) l.code, l.id')
    lines.push('  FROM public.locators l')
    lines.push('  ORDER BY l.code, (l.deleted_at IS NULL) DESC, l.created_at ASC')
    lines.push(')')
    lines.push('INSERT INTO public.items (')
    lines.push('  locator_id, item_name, qty, unique_id, md_date,')
    lines.push('  status, dispatched_at, dispatched_by, dispatch_note,')
    lines.push('  keterangan, throw_reason, created_at, updated_at')
    lines.push(')')
    lines.push('SELECT')
    lines.push('  rl.id,')
    lines.push('  s.part,')
    lines.push('  s.qty,')
    lines.push('  s.unique_id,')
    lines.push('  NULL,')
    lines.push('  s.item_status,')
    lines.push('  s.dispatched_at,')
    lines.push('  s.dispatched_by,')
    lines.push('  s.dispatch_note,')
    lines.push('  s.keterangan,')
    lines.push('  s.throw_reason,')
    lines.push('  s.created_at,')
    lines.push('  s.updated_at')
    lines.push('FROM _tmp_import_log s')
    lines.push('JOIN resolved_locators rl ON rl.code = s.locator_code;')
    lines.push('')

    lines.push('-- Insert positive-qty ledger rows into public.trx_current (CHECK qty > 0)')
    lines.push('INSERT INTO public.trx_current (')
    lines.push('  id, part, qty, unique_code, locator, mode, occurred_at, created_by, created_at')
    lines.push(')')
    lines.push('SELECT')
    lines.push('  s.trx_id,')
    lines.push('  s.part,')
    lines.push('  s.qty,')
    lines.push('  s.unique_id,')
    lines.push("  CASE WHEN s.event_kind = 'THROW' THEN 'THROW' ELSE s.locator_code END,")
    lines.push("  CASE WHEN s.event_kind = 'MOVE' THEN 'IN' ELSE s.event_kind END,")
    lines.push('  s.updated_at,')
    lines.push('  public.current_user_id(),')
    lines.push('  s.updated_at')
    lines.push('FROM _tmp_import_log s')
    lines.push('WHERE s.qty > 0;')
    lines.push('')

    lines.push('-- Insert event rows into public.log_entry: OUT')
    lines.push('INSERT INTO public.log_entry (')
    lines.push('  event_type, ref_trx_id, week_ending, payload, occurred_at, created_by')
    lines.push(')')
    lines.push('SELECT')
    lines.push("  'OUT',")
    lines.push('  CASE WHEN s.qty > 0 THEN s.trx_id ELSE NULL END,')
    lines.push("  (date_trunc('week', (s.updated_at AT TIME ZONE 'Asia/Jakarta')::date)::date + 5),")
    lines.push('  jsonb_build_object(')
    lines.push("    'part', s.part,")
    lines.push("    'qty', s.qty,")
    lines.push("    'unique_code', s.unique_id,")
    lines.push("    'locator', s.locator_code")
    lines.push('  ),')
    lines.push('  s.updated_at,')
    lines.push('  public.current_user_id()')
    lines.push('FROM _tmp_import_log s')
    lines.push("WHERE s.event_kind = 'OUT';")
    lines.push('')

    lines.push('-- Insert event rows into public.log_entry: THROW (including RE and RETURN)')
    lines.push('INSERT INTO public.log_entry (')
    lines.push('  event_type, ref_trx_id, week_ending, payload, occurred_at, created_by')
    lines.push(')')
    lines.push('SELECT')
    lines.push("  'THROW',")
    lines.push('  CASE WHEN s.qty > 0 THEN s.trx_id ELSE NULL END,')
    lines.push("  (date_trunc('week', (s.updated_at AT TIME ZONE 'Asia/Jakarta')::date)::date + 5),")
    lines.push('  jsonb_build_object(')
    lines.push("    'part', s.part,")
    lines.push("    'qty', s.qty,")
    lines.push("    'unique_code', s.unique_id,")
    lines.push("    'locator', 'THROW',")
    lines.push("    'note', s.throw_reason,")
    lines.push("    'user_nik', 'USER',")
    lines.push("    'user_name', 'User'")
    lines.push('  ),')
    lines.push('  s.updated_at,')
    lines.push('  public.current_user_id()')
    lines.push('FROM _tmp_import_log s')
    lines.push("WHERE s.event_kind = 'THROW';")
    lines.push('')

    lines.push('-- Insert event rows into public.log_entry: IN')
    lines.push('INSERT INTO public.log_entry (')
    lines.push('  event_type, ref_trx_id, week_ending, payload, occurred_at, created_by')
    lines.push(')')
    lines.push('SELECT')
    lines.push("  'IN',")
    lines.push('  CASE WHEN s.qty > 0 THEN s.trx_id ELSE NULL END,')
    lines.push("  (date_trunc('week', (s.first_in_at AT TIME ZONE 'Asia/Jakarta')::date)::date + 5),")
    lines.push('  jsonb_build_object(')
    lines.push("    'part', s.part,")
    lines.push("    'qty', s.qty,")
    lines.push("    'unique_code', s.unique_id,")
    lines.push("    'locator', s.locator_code")
    lines.push('  ),')
    lines.push('  s.first_in_at,')
    lines.push('  public.current_user_id()')
    lines.push('FROM _tmp_import_log s')
    lines.push("WHERE s.event_kind = 'IN';")
    lines.push('')

    lines.push('-- Insert event rows into public.log_entry: MOVE (first IN + final MOVE)')
    lines.push('INSERT INTO public.log_entry (')
    lines.push('  event_type, ref_trx_id, week_ending, payload, occurred_at, created_by')
    lines.push(')')
    lines.push('SELECT')
    lines.push("  'IN',")
    lines.push('  NULL,')
    lines.push("  (date_trunc('week', (s.first_in_at AT TIME ZONE 'Asia/Jakarta')::date)::date + 5),")
    lines.push('  jsonb_build_object(')
    lines.push("    'part', s.part,")
    lines.push("    'qty', s.qty,")
    lines.push("    'unique_code', s.unique_id,")
    lines.push("    'locator', coalesce(s.prev_locator, s.locator_code)")
    lines.push('  ),')
    lines.push('  s.first_in_at,')
    lines.push('  public.current_user_id()')
    lines.push('FROM _tmp_import_log s')
    lines.push("WHERE s.event_kind = 'MOVE';")
    lines.push('')

    lines.push('INSERT INTO public.log_entry (')
    lines.push('  event_type, ref_trx_id, week_ending, payload, occurred_at, created_by')
    lines.push(')')
    lines.push('SELECT')
    lines.push("  'MOVE',")
    lines.push('  CASE WHEN s.qty > 0 THEN s.trx_id ELSE NULL END,')
    lines.push("  (date_trunc('week', (s.updated_at AT TIME ZONE 'Asia/Jakarta')::date)::date + 5),")
    lines.push('  jsonb_build_object(')
    lines.push("    'part', s.part,")
    lines.push("    'qty', s.qty,")
    lines.push("    'unique_code', s.unique_id,")
    lines.push("    'locator', s.prev_locator,")
    lines.push("    'to_locator', s.locator_code")
    lines.push('  ),')
    lines.push('  s.updated_at,')
    lines.push('  public.current_user_id()')
    lines.push('FROM _tmp_import_log s')
    lines.push("WHERE s.event_kind = 'MOVE';")
    lines.push('')

    lines.push('COMMIT;')
    lines.push('')

    fs.writeFileSync(outFilePath, lines.join('\n'), 'utf8')
    const stat = fs.statSync(outFilePath)
    generatedFiles.push({
      file: outFileName,
      rows: rows.length,
      bytes: stat.size,
      counts,
      zeroQtyCount,
    })
  }

  console.log('')
  console.log(`Total raw records parsed: ${totalRawRecords}`)
  console.log(`Total final-state rows (all inputs): ${finalRows.length}`)
  console.log(`Collapsed <=1s duplicate bursts (Unique): ${collapsedUniqueBursts}`)
  console.log(`Collapsed <=1s duplicate bursts (blank Unique): ${collapsedBlankBursts}`)
  console.log(`Blank parts recovered from earlier events: ${recoveredBlankParts}`)
  console.log(`Blank parts defaulted to '-': ${fallbackBlankParts}`)
  if (monthsFilter) console.log(`Output month filter: ${monthsFilter.label}`)
  if (dateRangeLabel) console.log(`Output date filter: ${dateRangeLabel}`)
  if (activeOnly) console.log('Active only filter: YES (IN & MOVE only)')
  if (singleFile) console.log(`Single output file: ${singleFile}`)
  console.log('Generated files:')
  for (const info of generatedFiles) {
    const mb = (info.bytes / (1024 * 1024)).toFixed(2)
    console.log(
      `  - ${info.file}: ${info.rows} rows (${mb} MB, qty=0: ${info.zeroQtyCount}) |`,
      JSON.stringify(info.counts)
    )
  }
}

main()
