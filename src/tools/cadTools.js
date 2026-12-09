import {captureException} from '@sentry/react'
import {ToolError} from '../assist'
import {carryAssistTurnToNextModel} from '../Components/Bot/assistForward'
import {canOpenGeneratedModel, openGeneratedModel} from '../app/openGeneratedModel'
import {CadBuildError, cadService} from '../model/cad/cadService'
import {FACE_SELECTORS, MAX_PART_NODES, PartSelector, partTreeError} from '../model/cad/partTree'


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
        'The user is asked to approve first.',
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
      run: (input, ctx) => buildPart(input, ctx),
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
  const file = new File([built.step], fileName, {type: 'model/step', lastModified: Date.now()})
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
      stepBytes: built.step.length,
      buildMs: built.buildMs,
    },
    echo: `Built ${stem} and opened it as a STEP model`,
  }
}

