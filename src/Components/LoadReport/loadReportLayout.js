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
 *   Earth, or why it doesn't say).
 * - `stages`: completed stage lines, `Label: 1.234s, +N MB heap`, and a
 *   stage frozen before 100%, `Label [0%..56%] 1.234s, …` (line 4). The
 *   time is the line's own text, at the report's precision.
 * - `total`: the Total line (line 5): its time, its `start → end MB heap`,
 *   and the loader's model summary after ` | ` (`vertices=… triangles=…
 *   units=…`), from which `geometry` and `units` are read.
 * - `notes`: every other line but the host and engine lines (1 and 2), in
 *   order: warnings & errors, health, engine source, preview, renderer.
 *   The host and engine lines are in the full report only, as the mocks
 *   leave them out of the card.
 */


// load-log-format.md line 1: `Share v1.0.1132, 214 MB heap before load`.
const HOST_LINE = /^Share v/
// Line 2: `Conway v1.379.1190`.
const ENGINE_LINE = /^Conway v/
const MODEL_LINE = /^Model: (.*)$/
const LOCATION_LINE = /^Location: (.*)$/
// `Total: 46.310s, 214.000000 → 852.000000 MB heap | vertices=3 units=m`;
// the heap is absent where the browser has no performance.memory, and the
// summary where the loader set none.
const TOTAL_LINE = /^Total: ([^,|\s]+)(?:, ([^|]*?))?(?: \| (.*))?$/
// A stage: a label without a colon or bracket (so `Preview: first mesh
// 0.275s` and `Engine source I/O: …` are notes), an optional frozen bar,
// then the time as a number of seconds.
const STAGE_LINE = /^([^:[]+?)(?: \[[^\]]*\])?:? (\d+(?:\.\d+)?s)(?:, (.*))?$/


/** The units the loader names (ShareIfcLoader's `units=`), in words */
const UNIT_WORDS = {m: 'meters', mm: 'millimeters'}


/**
 * @param {Array<string>} lines The report, one line per load-log line
 * @return {object} `{model, location, stages, total, geometry, units, notes}`:
 *   `model`, `location`, `geometry` and `units` strings or null; `stages` a list of
 *   `{label, time, rest, line}`; `total` `{time, memory, line}` or null;
 *   `notes` a list of lines
 */
export function loadReportLayout(lines) {
  const layout = {model: null, location: null, stages: [], total: null, geometry: null, units: null, notes: []}
  for (const line of (lines ?? [])) {
    if (typeof line !== 'string' || line.trim() === '') {
      continue
    }
    if (HOST_LINE.test(line) || ENGINE_LINE.test(line)) {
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
      layout.total = {time: total[1], memory: total[2] ? total[2].trim() : null, line}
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
