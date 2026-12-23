import fs from 'node:fs'
import path from 'node:path'

const DEFAULT_INPUT = path.resolve('database', 'importData', 'Last_Trx_Current_2026_01-03.xml')
const DEFAULT_OUT_DIR = path.resolve('database', 'queryData')
const BATCH_SIZE = 500
const SPECIAL_LOCATORS = new Set(['OUT', 'THROW', 'RE', 'RETURN'])

const inputPath = path.resolve(process.argv[2] ?? DEFAULT_INPUT)
const outputDir = path.resolve(process.argv[3] ?? DEFAULT_OUT_DIR)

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

function sqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL'
  return `'${String(value).replace(/'/g, "''")}'`
}

function main() {
  if (!fs.existsSync(inputPath)) {
    throw new Error(`Input XML file not found: ${inputPath}`)
  }

  console.log(`Reading ${inputPath} ...`)
  const xmlText = fs.readFileSync(inputPath, 'utf8')
  const blocks = xmlText.match(/<Trx_Current>[\s\S]*?<\/Trx_Current>/g) ?? []
  console.log(`Parsed ${blocks.length} raw <Trx_Current> records.`)

  const groups = new Map()
  const standalone = []

  for (let idx = 0; idx < blocks.length; idx += 1) {
    const block = blocks[idx]
    const part = extractTag(block, 'Part').toUpperCase()
    const rawQty = extractTag(block, 'Qty')
    const parsedQty = Number.parseInt(rawQty, 10)
    const qty = Number.isNaN(parsedQty) || parsedQty < 0 ? 0 : parsedQty
    const rawUniq = extractTag(block, 'Unique').toUpperCase()
    const uniq = rawUniq.length > 0 ? rawUniq : null
    const loc = extractTag(block, 'Locator').toUpperCase()
    const time = extractTag(block, 'Time')

    if (!time) continue

    const record = { idx, part, qty, uniq, loc, time }
    if (uniq === null) {
      standalone.push([record])
    } else {
      let bucket = groups.get(uniq)
      if (!bucket) {
        bucket = []
        groups.set(uniq, bucket)
      }
      bucket.push(record)
    }
  }

  const allGroups = [...groups.values(), ...standalone]
  const finalRows = []

  let recoveredBlankParts = 0
  let fallbackBlankParts = 0

  for (const evs of allGroups) {
    evs.sort((a, b) => a.time.localeCompare(b.time) || a.idx - b.idx)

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
    if (!last.part) {
      if (part) recoveredBlankParts += 1
      else fallbackBlankParts += 1
    }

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

    finalRows.push({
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
    })
  }

  const byMonth = new Map()
  for (const row of finalRows) {
    let bucket = byMonth.get(row.monthKey)
    if (!bucket) {
      bucket = []
      byMonth.set(row.monthKey, bucket)
    }
    bucket.push(row)
  }

  fs.mkdirSync(outputDir, { recursive: true })

  const sourceBasename = path.basename(inputPath)
  const monthKeys = [...byMonth.keys()].sort()
  const generatedFiles = []

  for (const monthKey of monthKeys) {
    const rows = byMonth.get(monthKey)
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

    const fileSuffix = monthKey.replace('-', '_')
    const outFileName = `import_log_${fileSuffix}.sql`
    const outFilePath = path.join(outputDir, outFileName)

    const lines = []
    lines.push('-- ============================================================')
    lines.push(`-- ${outFileName}`)
    lines.push(`-- Source XML : ${sourceBasename}`)
    lines.push(`-- Month      : ${monthKey}`)
    lines.push(`-- Total rows : ${rows.length} (1 final-state row per Unique)`)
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
    lines.push('--              public.profiles contains NIK = \'USER\'.')
    lines.push('-- Idempotent : Safe to re-run; already imported Unique codes are skipped.')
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

    lines.push('-- Remove rows already imported in public.items (idempotency guard)')
    lines.push('DELETE FROM _tmp_import_log s')
    lines.push('WHERE (')
    lines.push('  s.unique_id IS NOT NULL')
    lines.push('  AND EXISTS (')
    lines.push('    SELECT 1 FROM public.items i')
    lines.push('    WHERE i.deleted_at IS NULL')
    lines.push('      AND i.unique_id IS NOT NULL')
    lines.push('      AND upper(trim(i.unique_id)) = upper(trim(s.unique_id))')
    lines.push('  )')
    lines.push(') OR (')
    lines.push('  s.unique_id IS NULL')
    lines.push('  AND EXISTS (')
    lines.push('    SELECT 1 FROM public.items i')
    lines.push('    WHERE i.deleted_at IS NULL')
    lines.push('      AND i.unique_id IS NULL')
    lines.push('      AND i.item_name = s.part')
    lines.push('      AND i.qty = s.qty')
    lines.push('      AND i.created_at = s.created_at')
    lines.push("      AND coalesce(i.keterangan, '') = coalesce(s.keterangan, '')")
    lines.push('  )')
    lines.push(');')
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
  console.log(`Total final-state rows: ${finalRows.length}`)
  console.log(`Blank parts recovered from earlier events: ${recoveredBlankParts}`)
  console.log(`Blank parts defaulted to '-': ${fallbackBlankParts}`)
  console.log('Generated files:')
  for (const info of generatedFiles) {
    const mb = (info.bytes / (1024 * 1024)).toFixed(2)
    console.log(`  - ${info.file}: ${info.rows} rows (${mb} MB) |`, JSON.stringify(info.counts))
  }
}

main()

