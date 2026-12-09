/**
 * What the task chip says while a tool call is running. The finished line is
 * the tool's own `echo` (assist/types.ts `ToolResult`); a call that has not
 * returned has none, so the panel names it here, in the present progressive,
 * to match the echoes' past tense ("Read the spatial structure"). The
 * registry carries only model-facing descriptions, not UI wording.
 */
const RUNNING_LABELS = {
  'model.query': 'Finding elements…',
  'model.properties': 'Reading properties…',
  'model.spatial': 'Reading the spatial structure…',
  'model.quantities': 'Reading quantities…',
  'model.measure': 'Measuring…',
  'share.permalink': 'Making a link…',
  'view.select': 'Selecting…',
  'view.isolate': 'Isolating…',
  'view.hide': 'Hiding…',
  'view.showAll': 'Showing everything…',
  'view.focus': 'Framing the view…',
  'edit.delete': 'Deleting…',
  'edit.move': 'Moving…',
  'edit.duplicate': 'Copying…',
  'edit.createBox': 'Adding a box…',
  'edit.createExtrusion': 'Adding a solid…',
  'cad.buildPart': 'Building the part…',
  'cad.part': 'Reading the part…',
}

/** The most of a model's name for a new element that a question shows. */
const MAX_NAME_CHARS = 40


/**
 * @param {string} name a registry tool name, e.g. 'model.spatial'
 * @return {string} the running task's label; a tool with no entry gets a generic one
 */
export function runningLabel(name) {
  return RUNNING_LABELS[name] ?? `Running ${name}…`
}


/**
 * What an approval card asks (#2570): the change a write tool would make,
 * in the user's words, from the call's name and input. The input is the
 * model's and has not been validated yet (the registry validates when the
 * call runs, after approval), so every field is read defensively and a
 * shape this doesn't know falls back to the tool's name.
 *
 * @param {string} name a registry tool name
 * @param {unknown} input the call's arguments, as the model sent them
 * @return {string} a question, e.g. "Delete 2 elements?"
 */
export function approvalQuestion(name, input) {
  const args = input && typeof input === 'object' ? input : {}
  const count = Array.isArray(args.refs) ? args.refs.length : 0
  const what = count === 1 ? '1 element' : `${count} elements`
  switch (name) {
    case 'edit.delete':
      return `Delete ${what}?`
    case 'edit.move':
      return isTriple(args.by) ? `Move ${what} by ${triple(args.by)}?` : `Move ${what}?`
    case 'edit.duplicate':
      return isTriple(args.by) ? `Copy ${what}, offset by ${triple(args.by)}?` : `Copy ${what}?`
    case 'edit.createBox': {
      const size = isTriple(args.size) ? ` ${args.size.map(round).join(' × ')}` : ''
      const at = isTriple(args.center) ? ` at ${triple(args.center)}` : ''
      return `Add a${size} box${at}?`
    }
    case 'edit.createExtrusion': {
      // The name is the model's text: shown as it is, React escapes it, and
      // the schema caps its length once the call runs.
      const named = typeof args.name === 'string' && args.name ? ` "${args.name.slice(0, MAX_NAME_CHARS)}"` : ''
      // "high" only for the default, up. Another direction changes what
      // the user is approving, so it is said (codex on #2575).
      const isUp = args.direction === undefined ||
        (isTriple(args.direction) && args.direction[0] === 0 && args.direction[1] > 0 && args.direction[2] === 0)
      const along = isTriple(args.direction) ? ` along ${triple(args.direction)}` : ''
      const length = Number.isFinite(args.height) ? round(args.height) : null
      let tall = ''
      if (isUp) {
        tall = length === null ? '' : `, ${length} high`
      } else {
        tall = length === null ? `, swept${along}` : `, ${length} long${along}`
      }
      const at = isTriple(args.base) ? ` at ${triple(args.base)}` : ''
      return `Add ${profileWords(args.profile)}${named}${tall}${at}?`
    }
    case 'cad.buildPart': {
      // It replaces the model on screen with a new one (cadTools.js), which
      // is what the user is saying yes to; the old model is still in Recents.
      const named = typeof args.name === 'string' && args.name ? ` "${args.name.slice(0, MAX_NAME_CHARS)}"` : ''
      return `Build the part${named} and open it in place of this model?`
    }
    default:
      return `Run ${name}?`
  }
}


/**
 * @param {unknown} profile an `edit.createExtrusion` profile, unvalidated
 * @return {string} the solid it makes, with an article
 */
function profileWords(profile) {
  const shape = profile && typeof profile === 'object' ? profile : {}
  const sized = (n) => (Number.isFinite(n) ? round(n) : '?')
  switch (shape.type) {
    case 'rectangle':
      return `a ${sized(shape.xDim)} × ${sized(shape.yDim)} rectangular solid`
    case 'circle':
      return `a cylinder of radius ${sized(shape.radius)}`
    case 'polygon':
      return Array.isArray(shape.points) ? `a ${shape.points.length}-sided solid` : 'a solid'
    default:
      return 'a solid'
  }
}


/**
 * @param {unknown} value
 * @return {boolean} whether it is three finite numbers
 */
function isTriple(value) {
  const length = 3
  return Array.isArray(value) && value.length === length && value.every((n) => Number.isFinite(n))
}


/**
 * @param {number} n
 * @return {number} `n` to at most three decimals, for a label
 */
function round(n) {
  const scale = 1000
  return Math.round(n * scale) / scale
}


/**
 * @param {Array<number>} value
 * @return {string} "(x, y, z)"
 */
function triple(value) {
  return `(${value.map(round).join(', ')})`
}
