/**
 * Where each line of a load report goes in the new shell's load report card
 * (LoadReportCard.jsx; design/new/interface-shell.md §2.1, Follow-up C).
 *
 * The report's lines are fixed by design/new/load-log-format.md and this
 * module changes none of them: it only says which part of the card shows
 * which line, and splits a line into the pieces the card lays out in
 * columns (a stage's label and its time). The card's "Full report" shows
 * every line verbatim, and Copy copies them, so a line this module doesn't
 * place, or places only in part (a stage's heap delta, the Total line's
 * model summary), is still one expand away, as in the old dialog.
 *
 * - `model`: the Model line's text after `Model: ` (load-log-format.md
 *   line 3). A load can write it twice, the format's subset first and the
 *   header's fields once the header parses; the last is the fuller one.
 * - `location`: the Location line's text after `Location: `
 *   (model/earthFrame.js#earthFrameReportLines: where the model sits on
 *   Earth, or why it doesn't say). IFC only: a STEP report has none.
 * - `bounds`: the Bounds line's text after `Bounds: ` (the model's size,
 *   loadProgress.js#boundsLines), which the card shows under Units though
 *   the report writes it after Total, once the model is framed.
 * - `stages`: completed stage lines, `Label: 1.234s, +N MB heap`, and a
 *   stage frozen before 100%, `Label [0%..56%] 1.234s, …` (line 4). The
 *   time is the line's own text, at the report's precision.
 * - `total`: the Total line (line 5): its time, and the loader's model
 *   summary after ` | ` (`vertices=… triangles=… units=…`), from which
 *   `geometry` and `units` are read.
 * - `heap`: the JS Heap line, `{start, end, unit, line}` from
 *   `JS Heap: 74.132 → 277.202 MiB` (loadProgress.js#heapLine).
 * - `diagnostics`: the warnings line, `{summary, details}`: its text
 *   (`Warnings: 2 · Errors: 0`) and the messages listed under it, each
 *   without its indent (`2× warning: …`, and a `+N more …` line).
 * - `notes`: every other line but the host and engine lines (1 and 2), in
 *   order: health, source, engine source, preview, renderer. The host and
 *   engine lines are in the full report only, as the mocks leave them out
 *   of the card.
 */


// load-log-format.md line 1: `Share v1.0.1132, 214 MB heap before load`.
const HOST_LINE = /^Share v/
// Line 2: `Conway v1.379.1190`.
const ENGINE_LINE = /^Conway v/
const MODEL_LINE = /^Model: (.*)$/
const LOCATION_LINE = /^Location: (.*)$/
const BOUNDS_LINE = /^Bounds: (.*)$/
const HEAP_LINE = /^JS Heap: (\S+) → (\S+) (\S+)$/
const DIAGNOSTICS_LINE = /^Warnings: \d+ · Errors: \d+$/
// A message listed under the warnings line: indented, which no other line is.
const DIAGNOSTIC_DETAIL_LINE = /^ {2}(\S.*)$/
// `Total: 46.310s | vertices=3 units=m`; the summary is absent where the
// loader set none. The middle group is what follows the time before ` | `:
// nothing since #2550 moved the heap to its own line.
const TOTAL_LINE = /^Total: ([^,|\s]+)(?:, ([^|]*?))?(?: \| (.*))?$/
// A stage: a label without a colon or bracket (so `Preview: first mesh
// 0.275s` and `Engine source I/O: …` are notes), an optional frozen bar,
// then the time as a number of seconds.
const STAGE_LINE = /^([^:[]+?)(?: \[[^\]]*\])?:? (\d+(?:\.\d+)?s)(?:, (.*))?$/


/** The units the loader names (ShareIfcLoader's `units=`), in words */
const UNIT_WORDS = {m: 'meters', mm: 'millimeters'}


/**
 * @param {Array<string>} lines The report, one line per load-log line
 * @return {object} `{model, location, bounds, stages, total, heap,
 *   diagnostics, geometry, units, notes}`: `model`, `location`, `bounds`,
 *   `geometry` and `units` strings or null; `stages` a list of `{label,
 *   time, rest, line}`; `total` `{time, line}` or null; `heap` `{start, end,
 *   unit, line}` or null; `diagnostics` `{summary, details}` or null; `notes`
 *   a list of lines
 */
export function loadReportLayout(lines) {
  const layout = {
    model: null, location: null, bounds: null, stages: [], total: null, heap: null,
    diagnostics: null, geometry: null, units: null, notes: [],
  }
  for (const line of (lines ?? [])) {
    if (typeof line !== 'string' || line.trim() === '') {
      continue
    }
    if (HOST_LINE.test(line) || ENGINE_LINE.test(line)) {
      continue
    }
    if (DIAGNOSTICS_LINE.test(line) && layout.diagnostics === null) {
      layout.diagnostics = {summary: line, details: []}
      continue
    }
    const detail = DIAGNOSTIC_DETAIL_LINE.exec(line)
    if (detail && layout.diagnostics !== null) {
      layout.diagnostics.details.push(detail[1])
      continue
    }
    const bounds = BOUNDS_LINE.exec(line)
    if (bounds) {
      layout.bounds = bounds[1]
      continue
    }
    const heap = HEAP_LINE.exec(line)
    if (heap && layout.heap === null) {
      layout.heap = {start: heap[1], end: heap[2], unit: heap[3], line}
      continue
    }
    const model = MODEL_LINE.exec(line)
    if (model) {
      layout.model = model[1]
      continue
    }
    const location = LOCATION_LINE.exec(line)
    if (location && layout.location === null) {
      layout.location = location[1]
      continue
    }
    const total = TOTAL_LINE.exec(line)
    if (total && layout.total === null) {
      layout.total = {time: total[1], line}
      const summary = summaryFields(total[3])
      layout.geometry = geometryText(summary)
      layout.units = summary.units ? (UNIT_WORDS[summary.units] ?? summary.units) : null
      continue
    }
    const stage = STAGE_LINE.exec(line)
    if (stage && layout.total === null) {
      layout.stages.push({label: stage[1], time: stage[2], rest: stage[3] ?? '', line})
      continue
    }
    layout.notes.push(line)
  }
  return layout
}


/**
 * A summary field: a key, `=`, then its value up to the next ` key=` or the
 * end, so a value with a space in it is kept whole (ShareIfcLoader's
 * `units=0.3048 m` for a model in neither metres nor millimetres).
 */
const SUMMARY_FIELD = /([^\s=]+)=(.*?)(?=\s+[^\s=]+=|\s*$)/g


/**
 * @param {string|undefined} summary The Total line's text after ` | `
 * @return {object} its `key=value` fields
 */
function summaryFields(summary) {
  const fields = {}
  for (const [, key, value] of (summary ?? '').matchAll(SUMMARY_FIELD)) {
    fields[key] = value
  }
  return fields
}


/**
 * @param {object} summary The Total line's summary fields
 * @return {string|null} e.g. `1,234 triangles, 5,678 vertices`, the numbers
 *   grouped in the reader's locale; a count the loader couldn't read (`?`)
 *   is shown as it is
 */
function geometryText(summary) {
  const parts = []
  if (summary.triangles !== undefined) {
    parts.push(`${groupDigits(summary.triangles)} triangles`)
  }
  if (summary.vertices !== undefined) {
    parts.push(`${groupDigits(summary.vertices)} vertices`)
  }
  return parts.length > 0 ? parts.join(', ') : null
}


/**
 * @param {string} text
 * @return {string}
 */
function groupDigits(text) {
  return /^\d+$/.test(text) ? Number(text).toLocaleString() : text
}
