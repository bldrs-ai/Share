import {ToolError} from '../assist'
import {
  copyOffset,
  dropDeadSelection,
  editFailure,
  sceneBoxShape,
  sceneMoveMatrix,
} from '../Components/Edit/editActions'
import {appliedOps} from '../session/edit/editLog'
import {EditLayer, EditOpKind, makeEditOp} from '../session/edit/editOps'
import useStore from '../store/useStore'
import {assertResolved, resolveRefs} from './refs'
import {asViewTool} from './viewTools'


/**
 * The assistant's write tools (create-310, #1919; design/new/model-edit.md
 * §6g): delete, move, duplicate and add a box.
 *
 * **The agent writes ops, never scene code.** Each tool builds one
 * create-300 op and hands it to the store's `applyEdit`, the door the Edit
 * menu's actions take (Components/Edit/editActions.js). So an assistant's
 * edit is in the model's log like a user's: undoable from the Edit menu,
 * saved with the log (§6f), and refused by the same precondition table.
 *
 * - **Every tool is `mutatesDocument`**, so Assist's policy is `confirm`
 *   (assist/policy.ts): the loop asks the host before it runs one, and a
 *   host that cannot ask gets a denial.
 * - **Offered only under `?feature=edit`** (assistHost.js), and they refuse
 *   a model with no edit context: one the backend cannot edit, or while
 *   the Edit control is hidden by an isolation.
 * - **Coordinates are the scene's**, the ones `view.focus` and
 *   `model.measure` report. A matrix in an op is in the frame the model's
 *   instances are placed in; editActions.js converts.
 * - **Targets are `g` refs.** A tool takes any ref the read tools return
 *   and names the element by its GlobalId in the op, as the log requires
 *   (§5). A STEP occurrence has none yet and is refused.
 */


const MAX_EDIT_REFS = 200

const REFS_SCHEMA = {
  type: 'array',
  items: {type: 'string', minLength: 1, maxLength: 512},
  minItems: 1,
  maxItems: MAX_EDIT_REFS,
  description: 'Element refs, as model.query returns them: e<id> or g<GlobalId>.',
}

const VECTOR_SCHEMA = {
  type: 'array',
  items: {type: 'number'},
  minItems: 3,
  maxItems: 3,
}

const COORDINATES = 'Scene coordinates and units, as view.focus and model.measure report them; Y is up.'

const MAX_NAME_CHARS = 120


/**
 * @return {object} the `edit` ToolProvider
 */
export function createEditToolProvider() {
  const tools = [
    {
      name: 'edit.delete',
      description:
        'Delete elements from the model. The user is asked to approve first. They can undo it ' +
        'from the Edit menu. Returns how many were deleted.',
      inputSchema: {
        type: 'object',
        properties: {refs: REFS_SCHEMA},
        required: ['refs'],
        additionalProperties: false,
      },
      annotations: {mutatesDocument: true},
      run: asViewTool('edit.delete', deleteElements),
    },
    {
      name: 'edit.move',
      description:
        `Move elements by an [x, y, z] offset. ${COORDINATES} The user is asked to approve first.`,
      inputSchema: {
        type: 'object',
        properties: {refs: REFS_SCHEMA, by: VECTOR_SCHEMA},
        required: ['refs', 'by'],
        additionalProperties: false,
      },
      annotations: {mutatesDocument: true},
      run: asViewTool('edit.move', move),
    },
    {
      name: 'edit.duplicate',
      description:
        'Copy elements, each copy offset from its source by `by` ([x, y, z]; a small step along X ' +
        `when omitted). ${COORDINATES} Returns the copies' refs, in the order of the sources. ` +
        'The user is asked to approve first.',
      inputSchema: {
        type: 'object',
        properties: {refs: REFS_SCHEMA, by: VECTOR_SCHEMA},
        required: ['refs'],
        additionalProperties: false,
      },
      annotations: {mutatesDocument: true},
      run: asViewTool('edit.duplicate', duplicate),
    },
    {
      name: 'edit.createBox',
      description:
        'Add an axis-aligned box: `size` is its [x, y, z] extents (each above zero) and `center` ' +
        `its middle. ${COORDINATES} Returns the new element's ref. The user is asked to approve first.`,
      inputSchema: {
        type: 'object',
        properties: {
          size: VECTOR_SCHEMA,
          center: VECTOR_SCHEMA,
          name: {type: 'string', minLength: 1, maxLength: MAX_NAME_CHARS},
        },
        required: ['size', 'center'],
        additionalProperties: false,
      },
      annotations: {mutatesDocument: true},
      run: asViewTool('edit.createBox', createBox),
    },
  ]
  return {id: 'edit', tools: () => tools}
}


/**
 * @return {object} the store's state, for a model that can be edited now
 * @throws {ToolError} not_ready or rejected
 */
function editState() {
  const state = useStore.getState()
  if (!state.viewer || !state.model || !state.rootElement) {
    throw new ToolError('not_ready', 'No model is loaded yet.')
  }
  if (state.isEditInconsistent) {
    throw new ToolError('rejected',
      'An earlier edit failed and editing is off until the page is reloaded. Nothing was changed.')
  }
  if (!state.editContext) {
    throw new ToolError('rejected',
      'This model cannot be edited right now: its format is not editable, or elements are isolated. ' +
      'Nothing was changed.')
  }
  return state
}


/**
 * @param {object} state
 * @param {Array<string>} refs as the tool was given them
 * @return {Array<string>} the `g` refs an op names them by, in order
 * @throws {ToolError} unresolved_refs, or unsupported_ref for an element
 *   with no GlobalId of its own
 */
function editTargets(state, refs) {
  const targets = assertResolved(resolveRefs(refs, state))
  const unsupported = []
  const editRefs = []
  for (const target of targets) {
    const editRef = target.kind === 'id' ? state.editContext.refOf(target.id) : null
    if (editRef === null) {
      unsupported.push(target.ref)
    } else {
      editRefs.push(editRef)
    }
  }
  if (unsupported.length > 0) {
    throw new ToolError('unsupported_ref',
      `${unsupported.length} ref(s) name something that cannot be edited: ${unsupported.join(', ')}. ` +
      'Only elements with their own GlobalId can be. Nothing was changed.',
      {unsupported})
  }
  return [...new Set(editRefs)]
}


/**
 * Apply one op through the store.
 *
 * @param {object} state
 * @param {object} op
 * @return {Function} the call's undo: takes the op back if it is still the
 *   last applied one
 * @throws {ToolError} rejected when the model refuses the op
 */
function apply(state, op) {
  let result
  try {
    result = state.applyEdit(op)
  } catch (error) {
    // The backend threw: the scene may be half changed and editing is now
    // off (model-edit.md §6b). The alert is the one report of it.
    state.setAlert(editFailure(error))
    throw new ToolError('rejected', 'The edit failed and editing is off until the page is reloaded.')
  }
  if (!result.ok) {
    throw new ToolError('rejected', `The model refused the edit: ${result.reason}. Nothing was changed.`)
  }
  dropDeadSelection()
  const {editContext} = state
  return () => Promise.resolve().then(() => {
    const now = useStore.getState()
    const applied = now.editContext === editContext ? appliedOps(now.editLog) : []
    if (applied[applied.length - 1]?.id !== op.id) {
      // Edits made since sit on top of this one in the log, or the model
      // has gone. The Edit menu's Undo still walks the log in order.
      throw new ToolError('expired', 'This edit is no longer the last one; use Undo in the Edit menu.')
    }
    let undone
    try {
      undone = now.undoEdit()
    } catch (error) {
      now.setAlert(editFailure(error))
      throw new ToolError('rejected', 'The undo failed and editing is off until the page is reloaded.')
    }
    if (!undone.ok) {
      // Refused, not thrown: a later edit's failure turned editing off
      // without moving the log, so this op is still its last. The edit is
      // still in the scene, and the caller must not hear otherwise.
      throw new ToolError('rejected', `The edit was not undone: ${undone.reason}.`)
    }
    dropDeadSelection()
  })
}


/**
 * @param {number} count
 * @return {string} "1 element" / "3 elements"
 */
function elements(count) {
  return `${count} element${count === 1 ? '' : 's'}`
}


/**
 * @param {object} input `{refs}`
 * @return {object} ToolResult
 */
function deleteElements({refs}) {
  const state = editState()
  const targets = editTargets(state, refs)
  const undo = apply(state, makeEditOp({kind: EditOpKind.DELETE, layer: EditLayer.DOCUMENT, targets}))
  return {content: {deleted: targets.length}, echo: `Deleted ${elements(targets.length)}`, undo}
}


/**
 * @param {object} input `{refs, by}`
 * @return {object} ToolResult
 */
function move({refs, by}) {
  const state = editState()
  const targets = editTargets(state, refs)
  const undo = apply(state, makeEditOp({
    kind: EditOpKind.TRANSFORM,
    layer: EditLayer.DOCUMENT,
    targets,
    payload: {matrix: sceneMoveMatrix(state.model, by)},
  }))
  return {content: {moved: targets.length, by}, echo: `Moved ${elements(targets.length)}`, refs: targets, undo}
}


/**
 * @param {object} input `{refs, by?}`
 * @return {object} ToolResult
 */
function duplicate({refs, by}) {
  const state = editState()
  const targets = editTargets(state, refs)
  const op = makeEditOp({
    kind: EditOpKind.DUPLICATE,
    layer: EditLayer.DOCUMENT,
    targets,
    payload: {matrix: by ? sceneMoveMatrix(state.model, by) : copyOffset(state.model)},
  })
  const undo = apply(state, op)
  const {copies} = op.payload
  return {content: {copies}, echo: `Copied ${elements(copies.length)}`, refs: copies, undo}
}


/**
 * @param {object} input `{size, center, name?}`
 * @return {object} ToolResult
 */
function createBox({size, center, name}) {
  const state = editState()
  if (!size.every((extent) => extent > 0)) {
    throw new ToolError('rejected', 'Each of size\'s three extents must be above zero. Nothing was changed.')
  }
  const op = makeEditOp({
    kind: EditOpKind.CREATE,
    layer: EditLayer.DOCUMENT,
    payload: {generator: 'extrusion', ...sceneBoxShape(state.model, size, center), name: name ?? 'Box'},
  })
  const undo = apply(state, op)
  const [ref] = op.targets
  return {content: {ref}, echo: `Added ${name ?? 'a box'}`, refs: [ref], undo}
}
