import {
  APPLIED_COORDINATION_KEY,
  COORDINATION_OFFSET_KEY,
  validAppliedCoordination,
  validCoordinationOffset,
} from '../../model/appliedCoordination'
import {validSourceHash} from '../../model/sourceHash'
import {EditLayer, EditOpKind, canonicalEditOp} from './editOps'
import {isPortableEditRef} from './editRefs'


/**
 * The saved form of an edit log, and its replay (create-300 L3, #1918;
 * design/new/model-edit.md §6f).
 *
 * The text is JSONL: a header line, then one op per line, oldest first.
 *
 *   {"format":"bldrs-edit-log","version":1,"frame":{"applied":[…16],"offset":null},"source":"…"}
 *   {"id":"…","kind":"delete","targets":["g2O2Fr$t4X7Zf8NOew3FLOH"],"payload":{},"layer":"document"}
 *
 * It holds `editLog.js#appliedOps` and nothing else: no undo records (they
 * hold per-load ids and a replay captures them afresh), no redo tail.
 *
 * **Every saved log is read as untrusted**, the device's own included: the
 * text is capped before it is parsed, the op count is capped, and each op
 * goes through `canonicalEditOp`, the same check an op made in this page
 * gets. A file that fails any of that is refused whole. One op is not
 * dropped from the middle of a file, because later ops may build on it.
 *
 * **Replay is op by op, and says what did not apply.** An op the model
 * refuses (its target is gone because the source changed, say) is skipped
 * and reported with the reason, and the ops after it are still tried: one
 * that built on the skipped op is refused in turn and reported too.
 *
 * **The frame.** A matrix in an op is in the batch's own frame (§6c), which
 * is the authored one moved by the engine's coordination and Share's
 * recentre. The header records both. A replay over a model whose frame is
 * not the recorded one skips every op that carries a matrix, and says so,
 * rather than place an element somewhere else. Converting between two
 * recorded frames is possible later without a format change, since the file
 * says which frame its matrices are in.
 *
 * **The source, for STEP occurrences.** An `o` ref is source-pinned
 * (editRefs.js#isPortableEditRef, model-edit.md §5.2): a NAUO path, whose
 * ids a re-export of the STEP file renumbers, so over other bytes it can
 * name another part. The header's `source` is the hash of the bytes the
 * log was recorded over (model/sourceHash.js), and a replay over any other
 * bytes, or over a model whose bytes are not known, skips every op that
 * names an `o` ref, and says so. A log with such an op is not saved at all
 * for a model whose bytes are not known: it could never be replayed. `g`
 * and `n` refs are what the file carries, so their ops replay over a
 * re-export as before. The field is optional, so version 1 still reads a
 * log saved before it; a build from before it reads `o` refs as unknown
 * and skips their ops anyway.
 */


/** The header's `format`. */
export const EDIT_LOG_FORMAT = 'bldrs-edit-log'

/** The header's `version`. A file with another is refused, not migrated. */
export const EDIT_LOG_VERSION = 1

/**
 * The longest text read or written, in UTF-16 code units. localStorage
 * (workspace/persistence.ts) gives an origin about 5 MiB for everything, so
 * one model's log gets a fraction of it.
 */
// eslint-disable-next-line no-magic-numbers
export const MAX_EDIT_LOG_CHARS = 512 * 1024

/** The most ops a file may hold. */
export const MAX_EDIT_LOG_OPS = 5000

/** Why replay skipped an op naming a STEP occurrence over other source bytes. */
export const SOURCE_CHANGED_REASON =
  'the model\'s file is not the one this edit was saved over, and it names a part by its place in that file'

/** Why a log naming STEP occurrences was not saved. */
export const SOURCE_UNKNOWN_REASON =
  'the edits name parts by their place in the file, and this model\'s file could not be identified'

/** Why replay skipped a matrix op over a model in another frame. */
export const FRAME_CHANGED_REASON =
  'the model\'s coordinate frame is not the one this edit was saved in'


/**
 * The frame a model's instance matrices are in, as the two values that fix
 * it (model/appliedCoordination.js): the engine's applied coordination and
 * Share's own recentre offset.
 *
 * @param {object|null} model the loaded model
 * @return {object} `{applied, offset}`, each null when the model carries none
 */
export function editFrameOf(model) {
  const userData = model?.userData ?? {}
  return {
    applied: validAppliedCoordination(userData[APPLIED_COORDINATION_KEY]) ?? null,
    offset: validCoordinationOffset(userData[COORDINATION_OFFSET_KEY]) ?? null,
  }
}


/**
 * @param {object|null|undefined} a `{applied, offset}`
 * @param {object|null|undefined} b
 * @return {boolean} whether both are the same frame, number for number
 */
export function isSameEditFrame(a, b) {
  return JSON.stringify(normalFrame(a)) === JSON.stringify(normalFrame(b))
}


/**
 * @param {object|null|undefined} frame
 * @return {object} `{applied, offset}` with a missing half as null
 */
function normalFrame(frame) {
  return {applied: frame?.applied ?? null, offset: frame?.offset ?? null}
}


/**
 * @param {object} op
 * @return {boolean} whether the op places something by a matrix
 */
function isFrameBound(op) {
  if (op.kind === EditOpKind.DUPLICATE) {
    return op.payload.matrix !== undefined
  }
  // A create's payload is the generator's, and every generator places what
  // it builds.
  return op.kind === EditOpKind.TRANSFORM || op.kind === EditOpKind.CREATE
}


/**
 * @param {object} op
 * @return {boolean} whether the op names a ref that is only valid over the
 *   bytes it was recorded against (an `o` ref)
 */
export function isSourceBound(op) {
  return (op.targets ?? []).some((ref) => !isPortableEditRef(ref))
}


/**
 * @param {Array<object>} ops the applied document ops (editLog.js#appliedOps)
 * @param {object} frame the model's frame ({@link editFrameOf})
 * @param {?string} [source] the hash of the model's source bytes
 *   (model/sourceHash.js#sourceHashOf), null when not known
 * @return {object} `{ok: true, text}`, or `{ok: false, reason}` for a log
 *   past a cap, or one naming STEP occurrences of a model whose bytes are
 *   not known
 */
export function serializeEditLog(ops, frame, source = null) {
  if (ops.length > MAX_EDIT_LOG_OPS) {
    return {ok: false, reason: `the log has more than ${MAX_EDIT_LOG_OPS} edits`}
  }
  const sourceHash = validSourceHash(source)
  if (sourceHash === null && ops.some(isSourceBound)) {
    return {ok: false, reason: SOURCE_UNKNOWN_REASON}
  }
  const header = {format: EDIT_LOG_FORMAT, version: EDIT_LOG_VERSION, frame: normalFrame(frame)}
  if (sourceHash !== null) {
    header.source = sourceHash
  }
  const text = [header, ...ops].map((line) => JSON.stringify(line)).join('\n')
  if (text.length > MAX_EDIT_LOG_CHARS) {
    return {ok: false, reason: 'the log is too large to save'}
  }
  return {ok: true, text}
}


/**
 * @param {*} frame a parsed header's `frame`
 * @return {object|null} the frame with each half validated, or null when it
 *   is not a frame
 */
function parsedFrame(frame) {
  if (frame === null || typeof frame !== 'object' || Array.isArray(frame)) {
    return null
  }
  const applied = frame.applied === null ? null : validAppliedCoordination(frame.applied)
  const offset = frame.offset === null ? null : validCoordinationOffset(frame.offset)
  // A half that was given but did not validate is not "no frame".
  if ((frame.applied !== null && applied === null) || (frame.offset !== null && offset === null)) {
    return null
  }
  return {applied, offset}
}


/**
 * Read a saved log. Never throws.
 *
 * @param {*} text
 * @return {object} `{ok: true, frame, source, ops}` with canonical ops and
 *   `source` null when the header has none, or `{ok: false, reason}`
 */
export function parseEditLog(text) {
  if (typeof text !== 'string') {
    return {ok: false, reason: 'not text'}
  }
  if (text.length > MAX_EDIT_LOG_CHARS) {
    return {ok: false, reason: 'too large'}
  }
  const lines = text.split('\n')
  // The header is one of the lines.
  if (lines.length - 1 > MAX_EDIT_LOG_OPS) {
    return {ok: false, reason: 'too many edits'}
  }
  const parsed = []
  for (let i = 0; i < lines.length; i++) {
    try {
      parsed.push(JSON.parse(lines[i]))
    } catch {
      return {ok: false, reason: `line ${i + 1} is not JSON`}
    }
  }
  const [header, ...rawOps] = parsed
  if (header?.format !== EDIT_LOG_FORMAT) {
    return {ok: false, reason: 'not an edit log'}
  }
  if (header.version !== EDIT_LOG_VERSION) {
    return {ok: false, reason: `unknown version ${JSON.stringify(header.version)}`}
  }
  const frame = parsedFrame(header.frame)
  if (frame === null) {
    return {ok: false, reason: 'the header has no valid frame'}
  }
  const source = header.source === undefined ? null : validSourceHash(header.source)
  if (header.source !== undefined && source === null) {
    return {ok: false, reason: 'the header\'s source is not a hash'}
  }
  const ops = []
  for (let i = 0; i < rawOps.length; i++) {
    const {op, reason} = canonicalEditOp(rawOps[i])
    // Line numbers are 1-based and the header is line 1.
    const line = i + 2
    if (reason) {
      return {ok: false, reason: `line ${line}: ${reason}`}
    }
    if (op.layer !== EditLayer.DOCUMENT) {
      return {ok: false, reason: `line ${line}: only document edits are saved`}
    }
    ops.push(op)
  }
  return {ok: true, frame, source, ops}
}


/**
 * Apply a saved log's ops, in order, over a freshly loaded model.
 *
 * @param {object} saved `{frame, source, ops}` from {@link parseEditLog}
 * @param {object} onto
 * @param {function(object): object} onto.apply applies one op and answers
 *   `{ok, reason?}` (the store's `applyEdit`)
 * @param {object} onto.frame the loaded model's frame ({@link editFrameOf})
 * @param {?string} [onto.source] the hash of the loaded model's source
 *   bytes, null when not known
 * @return {object} `{applied, skipped}`: how many ops applied, and each op
 *   that did not with its `reason`
 * @throws {Error} whatever `apply` throws (editApply.js#EditInconsistentError
 *   when the backend threw): the scene's state is then unknown, and the
 *   replay stops there
 */
export function replayEditLog({frame, source = null, ops}, {apply, frame: modelFrame, source: modelSource = null}) {
  const isFrameKept = isSameEditFrame(frame, modelFrame)
  // Unknown on either side is not the same source: an `o` ref cannot be
  // checked against bytes nobody identified.
  const isSourceKept = source !== null && source === validSourceHash(modelSource)
  const skipped = []
  let applied = 0
  for (const op of ops) {
    if (!isSourceKept && isSourceBound(op)) {
      skipped.push({op, reason: SOURCE_CHANGED_REASON})
      continue
    }
    if (!isFrameKept && isFrameBound(op)) {
      skipped.push({op, reason: FRAME_CHANGED_REASON})
      continue
    }
    const result = apply(op)
    if (result.ok) {
      applied++
    } else {
      skipped.push({op, reason: result.reason ?? 'refused'})
    }
  }
  return {applied, skipped}
}
