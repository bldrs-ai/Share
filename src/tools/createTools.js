import {ToolError} from '../assist'
import {stepSchemaName} from '../Filetype'
import {hasUploadOpener, markGenerated, openFileAsUpload} from '../app/uploadOpener'
import useStore from '../store/useStore'


/**
 * The `create` tool provider: `create.fromText`, which opens IFC or STEP text
 * the assistant wrote as a model, so a user can describe a part or a building
 * and have the agent try to write it.
 *
 * The text becomes a `File` and is opened exactly as a dropped file is
 * (`app/dragAndDrop.js#openUploadedModel`): stored in OPFS (or held in
 * memory), recorded by the quota as a local file (unmetered), navigated to,
 * and added to local recents. Nothing about it is new to the loader or to
 * conway: it is an upload whose bytes came from the model.
 *
 * The tool waits for the load to settle and returns what the loader
 * reported, so the agent can read a parse failure and try again
 * (`load_failed`), or go on to inspect what it made with the `model.*` tools.
 *
 * Not Create's own tool provider (ai-workspace.md D11, `create.design` → a
 * long-running job): this is the Share-side, text-in seam that needs no
 * service. The namespace is shared on purpose; Create's provider adds its
 * own names beside it.
 */


/** Most characters of text accepted. Far past what one reply can write (ai-chat.js MAX_OUTPUT_TOKENS). */
const KIB = 1024
const MAX_TEXT_KIB = 512
export const MAX_TEXT_CHARS = MAX_TEXT_KIB * KIB
/** How long to wait for the load to settle before returning `status: 'loading'`. */
export const LOAD_WAIT_MS = 120_000
/** Report lines returned, the last ones (Total and the console diagnostics after it). */
const MAX_REPORT_LINES = 30
const MAX_REPORT_LINE_CHARS = 300
const MAX_NAME_CHARS = 64
const DEFAULT_NAME = 'generated'
// The storage extension each format is opened under: what Loader#findLoader
// resolves the upload by, as for a dropped file.
const EXTENSION = Object.freeze({ifc: 'ifc', step: 'step'})


/**
 * @return {object} the `create` ToolProvider
 */
export function createCreateToolProvider() {
  const tools = [{
    name: 'create.fromText',
    description:
      'Create a new model from the full text of an IFC or STEP file (ISO-10303-21) and open it in the viewer, ' +
      'in place of the model open now, as if the user had uploaded that file. Write the whole file: ' +
      '"ISO-10303-21;", a HEADER with FILE_DESCRIPTION, FILE_NAME and FILE_SCHEMA, the DATA section, and ' +
      '"END-ISO-10303-21;". format must match FILE_SCHEMA: "ifc" for an IFC schema (use IFC4, for buildings ' +
      'and their elements), "step" for any other (AUTOMOTIVE_DESIGN or AP242, for parts and assemblies). ' +
      'Keep it small: the file must fit in one reply. Waits for the model to load and returns the load ' +
      'report; on load_failed, read the report, fix the text and call again.',
    inputSchema: {
      type: 'object',
      properties: {
        format: {type: 'string', enum: Object.keys(EXTENSION)},
        text: {type: 'string', minLength: 1, maxLength: MAX_TEXT_CHARS},
        name: {
          type: 'string', minLength: 1, maxLength: 128,
          description: 'A short file name for the model, without extension, e.g. "bracket".',
        },
      },
      required: ['format', 'text'],
      additionalProperties: false,
    },
    // It changes what the user sees, not a document: the model open before
    // is kept (recents, the browser's Back, a workspace's model list), and
    // the user asked for this one. 'confirm' would also refuse it outright
    // today, since Share's assistant passes no approval policy
    // (assistHost.js#createShareAssist). No undo: going back reloads the
    // previous model, which is navigation, not a reversal of state.
    annotations: {viewState: true},
    run: fromText,
  }]
  return {id: 'create', tools: () => tools}
}


/**
 * @param {object} input
 * @param {string} input.format 'ifc' or 'step'
 * @param {string} input.text the whole file
 * @param {string} [input.name] a file stem
 * @param {object} [ctx] the registry's ToolContext: `signal`, `shouldCommit`
 * @return {Promise<object>} a ToolResult
 */
async function fromText(input, ctx = {}) {
  const {format, text, name} = input
  const schema = checkPart21(text, format)
  if (!hasUploadOpener()) {
    throw new ToolError('not_ready', 'The viewer is not ready to open a model. Try again in a moment.')
  }
  if (ctx.shouldCommit && !ctx.shouldCommit()) {
    throw new ToolError('rolled_back', 'Stopped before the model was opened; nothing changed.')
  }
  const fileName = `${fileStem(name)}.${EXTENSION[format]}`
  const file = new File([text], fileName, {type: 'text/plain', lastModified: Date.now()})
  // Read before the open, so the wait below can tell the new load's result
  // from the one the previous model left in the store.
  const before = useStore.getState().loadResult
  const opened = await openFileAsUpload(file, EXTENSION[format])
  if (opened.refused) {
    throw new ToolError('rejected',
      'The user\'s plan refused opening another model; a dialog tells them why. Do not retry.')
  }
  markGenerated(opened.storageId)
  const facts = {file: fileName, format, schema, bytes: file.size}
  const outcome = await settledLoad(opened.storageId, before, ctx.signal)
  if (outcome.status === 'error') {
    throw new ToolError('load_failed',
      `The ${format.toUpperCase()} text did not load: ${outcome.summary}. Read the report, fix the text and ` +
      'call again.',
      {...facts, report: outcome.report})
  }
  if (outcome.status === 'loading') {
    return {
      content: {...facts, status: 'loading',
        note: 'Still loading. Wait, then use the model tools to check it; don\'t open it again.'},
      echo: `Opening ${fileName}`,
    }
  }
  if (outcome.status === 'left') {
    return {
      content: {...facts, status: 'left',
        note: 'The user opened another model before this one finished loading.'},
      echo: `Opened ${fileName}`,
    }
  }
  return {content: {...facts, status: 'loaded', report: outcome.report}, echo: `Created ${fileName}`}
}


/**
 * Check `text` is a whole ISO-10303-21 file whose schema matches `format`.
 * These are what an agent gets wrong in ways the loader reports poorly: a
 * reply cut off by its output cap (no END-ISO-10303-21), a missing header,
 * or IFC text sent as STEP. Caught here, the agent gets an exact reason and
 * the user no failed-load dialog.
 *
 * @param {string} text
 * @param {string} format 'ifc' or 'step'
 * @return {string} the FILE_SCHEMA name
 * @throws {ToolError} invalid_input, saying what to fix
 */
export function checkPart21(text, format) {
  const trimmed = text.replace(/^\uFEFF/, '').trim()
  if (!/^ISO-10303-21\s*;/.test(trimmed)) {
    throw new ToolError('invalid_input', 'The text must start with "ISO-10303-21;".')
  }
  if (!/END-ISO-10303-21\s*;$/.test(trimmed)) {
    throw new ToolError('invalid_input',
      'The text must end with "END-ISO-10303-21;". If it was cut off, the file is too long for one reply: ' +
      'write a simpler model.')
  }
  // Read the way Filetype's sniffer reads it (the HEADER section only, the
  // last FILE_SCHEMA), so what is checked here is what decides the format.
  const schema = stepSchemaName(trimmed)
  if (schema === null) {
    throw new ToolError('invalid_input',
      'The HEADER section needs FILE_SCHEMA((\'<schema>\')); e.g. \'IFC4\' or \'AUTOMOTIVE_DESIGN\'.')
  }
  const schemaFormat = /^IFC/i.test(schema) ? 'ifc' : 'step'
  if (schemaFormat !== format) {
    throw new ToolError('invalid_input',
      `FILE_SCHEMA is '${schema}', which is ${schemaFormat.toUpperCase()}, but format is "${format}". ` +
      'Make them agree.', {schema, expectedFormat: schemaFormat})
  }
  return schema
}


/**
 * @param {string} [name] the agent's
 * @return {string} a safe file stem: no path, no extension, a default when empty
 */
export function fileStem(name) {
  const stem = String(name ?? '')
    .split(/[\\/]/).pop()
    .replace(/\.(ifc|step|stp)$/i, '')
    .replace(/[^A-Za-z0-9 _.-]/g, '')
    .trim()
    .slice(0, MAX_NAME_CHARS)
  return stem === '' || /^\.+$/.test(stem) ? DEFAULT_NAME : stem
}


/**
 * Wait for the load of `storageId` to settle.
 *
 * The signal is the store's `loadResult`, which each load's reporter clears
 * as it begins and sets as it ends (`loader/loadProgress.js#LoadReporter#end`).
 * A result counts only when it is not the one held before the open and the
 * route shown is this upload's; a success then waits for `isModelReady`, so
 * the `model.*` tools the agent calls next see the tree. Resolves; never
 * rejects, except for an abort.
 *
 * @param {string} storageId
 * @param {object|null} before `loadResult` before the open
 * @param {AbortSignal} [signal]
 * @return {Promise<object>} `{status: 'loaded'|'error'|'loading'|'left', summary, report}`
 */
export function settledLoad(storageId, before, signal) {
  return new Promise((resolve, reject) => {
    let unsubscribe = null
    let timer = null
    const finish = (value, error) => {
      unsubscribe?.()
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      if (error) {
        reject(error)
      } else {
        resolve(value)
      }
    }
    const onAbort = () => finish(null,
      new ToolError('aborted', 'Stopped while the model loaded. It stays open.'))
    const check = (state) => {
      const result = state.loadResult
      if (!result || result === before) {
        return
      }
      const filepath = String(state.modelPath?.filepath ?? '')
      if (!filepath.endsWith(storageId)) {
        finish({status: 'left'})
        return
      }
      if (result.status === 'error') {
        finish({status: 'error', summary: String(result.summaryLine ?? 'the load failed'), report: reportOf(state)})
      } else if (state.isModelReady) {
        finish({status: 'loaded', report: reportOf(state)})
      }
    }
    if (signal?.aborted) {
      onAbort()
      return
    }
    signal?.addEventListener('abort', onAbort)
    timer = setTimeout(() => finish({status: 'loading'}), LOAD_WAIT_MS)
    unsubscribe = useStore.subscribe(check)
    check(useStore.getState())
  })
}


/**
 * @param {object} state the store's
 * @return {Array<string>} the load report's last lines, each cut short
 */
function reportOf(state) {
  const lines = Array.isArray(state.loadReportLines) ? state.loadReportLines : []
  return lines.slice(-MAX_REPORT_LINES).map((line) => String(line).slice(0, MAX_REPORT_LINE_CHARS))
}
