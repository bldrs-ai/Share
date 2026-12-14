import {captureException} from '@sentry/react'
import {ToolError} from '../assist'
import {carryAssistTurnToNextModel} from '../Components/Bot/assistForward'
import {readUploadStartFromOPFS} from '../OPFS/utils'
import {canOpenGeneratedModel, openGeneratedModel} from '../app/openGeneratedModel'
import {getInMemoryUpload} from '../loader/inMemoryUploads'
import {BUILD_TIMEOUT_MS, CadBuildError, LOAD_TIMEOUT_MS, cadService} from '../model/cad/cadService'
import {PART_HEADER_READ_BYTES, embedPartInStep, readPartFromStep} from '../model/cad/partStepHeader'
import {FACE_SELECTORS, MAX_PART_NODES, PartSelector, partTreeError} from '../model/cad/partTree'
import useStore from '../store/useStore'


/** What a built part's STEP gets to open as a model, within cad.buildPart's limit. */
const PART_OPEN_ALLOWANCE_MS = 60000


/**
 * cad.buildPart's call limit (assist `Tool.timeoutMs`): the kernel's load and
 * build limits, and a minute for the built part to open as a model.
 */
export const CAD_BUILD_CALL_LIMIT_MS = LOAD_TIMEOUT_MS + BUILD_TIMEOUT_MS + PART_OPEN_ALLOWANCE_MS


/**
 * The assistant's part-authoring tool (create-320 Tier 2, #2576;
 * design/new/create-engine.md §"Tier 2: SMLib").
 *
 * `cad.buildPart` takes a part tree (model/cad/partTree.js), builds it on
 * SMLib in a worker (model/cad/cadService.js), and opens the STEP file the
 * kernel writes as a new model, the way a dropped file opens
 * (app/openGeneratedModel.js). So the part reaches the screen through
 * conway's STEP pipeline like any other STEP file, which is also the check
 * that conway reads what SMLib writes.
 *
 * - **A new model, not an edit.** The part is its own STEP file, not an
 *   element added to the open model: STEP authoring starts with parts, and
 *   adding one to an existing assembly needs the splice writer
 *   (create-engine.md §B2), which does not exist yet.
 * - **`mutatesDocument`**, so the loop asks the user first: it stores a file
 *   on the device and replaces the model on screen.
 * - **Offered only under `?feature=cad`** (assistHost.js).
 * - **The result reports the solid** (exact volume, bounding box, whether
 *   the kernel calls it valid) so the assistant can check its own work, and
 *   a kernel refusal comes back as `rejected` with SMLib's message.
 * - **The part keeps its source.** Its name and tree go in the STEP file's
 *   own header (model/cad/partStepHeader.js), and `cad.part` reads them
 *   back from the model on screen, so the assistant changes a part it built
 *   by editing that tree and building again, after a reload or in another
 *   chat. Each build is a new file, so the versions stay in Recents.
 */


const MAX_NAME_CHARS = 120

/** What a part's name may hold: it becomes a file name and the STEP product's name. */
const UNSAFE_NAME_CHARS = /[\\/:*?"<>|']/g

/** The C0 controls, which have no place in a file name or a STEP string. */
const FIRST_PRINTABLE = 0x20

const MM3_DIGITS = 3


const TREE_DESCRIPTION =
  'The part, as a tree of nodes. Every node is {op, ...fields, translate?: [x, y, z], rotate?: ' +
  '[rx, ry, rz] degrees about X then Y then Z}; rotate applies before translate. Millimetres, Z up. ' +
  'Leaves (centred on the origin unless said): ' +
  '{op: "box", size: [x, y, z]}; {op: "cylinder", radius, height} (along Z); ' +
  '{op: "cone", bottomRadius, topRadius, height} (one radius may be 0); {op: "sphere", radius}; ' +
  '{op: "torus", majorRadius, minorRadius}; ' +
  '{op: "extrude", profile, depth} (profile on XY, swept from z = 0 to depth; profile is ' +
  '{type: "rectangle", xDim, yDim} or {type: "circle", radius}, both centred, or ' +
  '{type: "polygon", points: [[x, y], ...]}); ' +
  '{op: "revolve", points: [[radius, z], ...], angle?} (an outline revolved about the Z axis, ' +
  'default 360 degrees; every radius >= 0). ' +
  'Booleans: {op: "union" | "subtract" | "intersect", children: [node, node, ...]}; subtract cuts ' +
  'every later child from the first. Features, on one child: ' +
  '{op: "fillet", child, radius, edges?}, {op: "chamfer", child, length, edges?} where edges is ' +
  `one of ${Object.values(PartSelector).join(', ')} (default all; top means the edges at the ` +
  'highest Z, parallelZ the vertical edges, circles the round edges such as hole rims); ' +
  `{op: "shell", child, thickness, open?} hollows the part inward, open (one of ${FACE_SELECTORS.join(', ')}) ` +
  'removes that face. Apply fillets before shell, and put holes in with subtract (a cylinder taller ' +
  `than the part). At most ${MAX_PART_NODES} nodes.`


/**
 * @return {object} the `cad` ToolProvider
 */
export function createCadToolProvider() {
  const tools = [
    {
      name: 'cad.buildPart',
      description:
        'Design a mechanical part as an exact solid (B-rep) and open it as a new STEP model in place of ' +
        'the one on screen. Use it to create brackets, plates, enclosures, shafts, spacers, knobs and ' +
        'other parts from primitives, extrusions and revolutions combined with booleans, fillets, ' +
        'chamfers and shell. Returns the part\'s exact volume (mm³), its bounding box and whether the ' +
        'solid is valid; check them against what was asked. If the kernel refuses a step (a fillet too ' +
        'large for its edges, say) the error says why: change the tree and call again. ' +
        'To change a part built earlier, read its tree with cad.part, edit it, and call this with the ' +
        'whole revised tree: a new version opens. The user is asked to approve first.',
      inputSchema: {
        type: 'object',
        properties: {
          name: {type: 'string', minLength: 1, maxLength: MAX_NAME_CHARS,
            description: 'The part\'s name; its file is named after it.'},
          tree: {type: 'object', description: TREE_DESCRIPTION},
        },
        required: ['name', 'tree'],
        additionalProperties: false,
      },
      annotations: {mutatesDocument: true},
      // The kernel's own limits are a load and a build (cadService.js
      // LOAD_TIMEOUT_MS, BUILD_TIMEOUT_MS); the built STEP then opens as a
      // model. Past all three, the call is the turn's to give up on.
      timeoutMs: CAD_BUILD_CALL_LIMIT_MS,
      run: (input, ctx) => buildPart(input, ctx),
    },
    {
      name: 'cad.part',
      description:
        'Read the part tree and name that the model on screen was built from by cad.buildPart, to change ' +
        'it: edit the tree and build it again. Returns {part: null} with the reason when the model on ' +
        'screen was not built that way (any other model, or a part opened from somewhere other than ' +
        'this device).',
      inputSchema: {type: 'object', properties: {}, additionalProperties: false},
      annotations: {readOnly: true},
      run: () => readCurrentPart(),
    },
  ]
  return {id: 'cad', tools: () => tools}
}


/**
 * @param {string} name as the tool was given it
 * @return {string} safe as a file name and inside a STEP string
 */
export function partFileStem(name) {
  const printable = [...name].filter((c) => c.codePointAt(0) >= FIRST_PRINTABLE).join('')
  const stem = printable.replace(UNSAFE_NAME_CHARS, '').trim().slice(0, MAX_NAME_CHARS)
  return stem.length > 0 ? stem : 'Part'
}


/**
 * @param {Array<number>} min
 * @param {Array<number>} max
 * @return {Array<number>} the extents, rounded to the micron
 */
function sizeOf(min, max) {
  return max.map((v, i) => Number((v - min[i]).toFixed(MM3_DIGITS)))
}


/**
 * @param {object} input `{name, tree}`
 * @param {object} [ctx] the call's ToolContext
 * @return {Promise<object>} ToolResult
 */
async function buildPart({name, tree}, ctx = {}) {
  const treeError = partTreeError(tree)
  if (treeError) {
    throw new ToolError('invalid_input', `The part tree is not valid: ${treeError}. Nothing was built.`)
  }
  if (!canOpenGeneratedModel()) {
    throw new ToolError('not_ready', 'The viewer is not ready to open a new model. Nothing was built.')
  }
  const stem = partFileStem(name)
  let built
  try {
    built = await cadService().build(tree, stem)
  } catch (e) {
    if (e instanceof CadBuildError && e.kind !== 'load' && e.kind !== 'timeout' && e.kind !== 'disposed') {
      throw new ToolError('rejected', `The kernel could not build the part: ${e.message}. Nothing was opened.`)
    }
    if (e instanceof CadBuildError && e.kind === 'load') {
      // The one failure someone should go fix: the kernel's wasm did not
      // load (missing beside the worker bundle on a deploy, or refused by
      // the browser). A kernel refusal or a timeout is about the tree, and
      // goes back to the assistant only. The message is the worker's error
      // event's, which names no model.
      captureException(e, {level: 'warning', fingerprint: ['cad-kernel-load'], tags: {cad: 'kernel_load'}})
    }
    throw new ToolError('not_ready', `${e.message} Nothing was opened.`)
  }
  const shouldCommit = typeof ctx.shouldCommit === 'function' ? ctx.shouldCommit : () => true
  const stopped = () => new ToolError('rolled_back',
    'cad.buildPart was not applied: the user stopped the reply. Nothing was opened.')
  if (!shouldCommit()) {
    throw stopped()
  }
  const fileName = `${stem}.step`
  const {step, isEmbedded} = embedPartInStep(built.step, {name: stem, tree})
  const file = new File([step], fileName, {type: 'model/step', lastModified: Date.now()})
  // Asked again after the file is stored, before it opens: the store is a
  // worker round trip the user can stop the turn during.
  // From the chat (the loop passes the turn's signal), the switch to the
  // new model keeps the conversation and lets this turn run on to read the
  // result back, where any other switch stops the turn (assistForward.js
  // attachAssistSession; codex on #2577). From the dev hook there is no
  // turn to carry.
  const beforeOpen = ctx.signal ? carryAssistTurnToNextModel : () => undefined
  if (await openGeneratedModel(file, 'step', {shouldCommit, beforeOpen}) === null) {
    throw stopped()
  }
  return {
    content: {
      file: fileName,
      volumeMm3: Number(built.volume.toFixed(MM3_DIGITS)),
      bboxMin: built.bboxMin.map((v) => Number(v.toFixed(MM3_DIGITS))),
      bboxMax: built.bboxMax.map((v) => Number(v.toFixed(MM3_DIGITS))),
      sizeMm: sizeOf(built.bboxMin, built.bboxMax),
      valid: built.valid,
      // Whether cad.part can read the tree back from the file (a tree near
      // its caps is opened without it).
      editable: isEmbedded,
      stepBytes: step.length,
      buildMs: built.buildMs,
    },
    echo: `Built ${stem} and opened it as a STEP model`,
  }
}


const NOT_A_PART = 'The model on screen was not built by cad.buildPart on this device, so it has no part tree to edit.'


/**
 * The part the model on screen was built from, read from its own file's
 * header. Only a model opened from this device's storage (a build opens as
 * one) is looked at: a file in memory (no OPFS, or a failed store) or in
 * OPFS, never a download. A tree in a file is untrusted: the header reader
 * checks it as a tree from the assistant is checked.
 *
 * @return {Promise<object>} ToolResult
 */
async function readCurrentPart() {
  const {modelPath} = useStore.getState()
  const storageId = modelPath?.isUploadedFile && typeof modelPath.filepath === 'string' ? modelPath.filepath : null
  if (storageId === null || !/\.(step|stp)$/i.test(storageId)) {
    return {content: {part: null, reason: NOT_A_PART}}
  }
  const held = getInMemoryUpload(storageId)
  let text
  try {
    text = held ? await held.slice(0, PART_HEADER_READ_BYTES).text() :
      await readUploadStartFromOPFS(storageId, PART_HEADER_READ_BYTES)
  } catch (e) {
    throw new ToolError('not_ready', `The model's file could not be read from this device's storage: ${e?.message ?? e}`)
  }
  const part = text ? readPartFromStep(text) : null
  if (part === null) {
    return {content: {part: null, reason: NOT_A_PART}}
  }
  return {content: {part}, echo: `Read the part tree of ${part.name}`}
}
