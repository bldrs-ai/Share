import {ToolError} from '../assist'
import {
  copyOffset,
  dropDeadSelection,
  sceneBoxShape,
  sceneExtrusionMatrix,
  sceneMoveMatrix,
} from '../Components/Edit/editActions'
import {appliedOps} from '../session/edit/editLog'
import {editFailure} from '../session/edit/editLogActions'
import {MAX_POLYGON_POINTS, extrusionError} from '../model/extrusionGeometry'
import {EditLayer, EditOpKind, makeEditOp} from '../session/edit/editOps'
import {editContextFor} from '../session/edit/editContext'
import useStore from '../store/useStore'
import {assertResolved, resolveRefs} from './refs'
import {asViewTool} from './viewTools'


/**
 * The assistant's write tools (create-310, #1919; design/new/model-edit.md
 * §6g): delete, move, duplicate and add a box; and create-320's first
 * generator (#2574, design/new/create-engine.md Tier 1): add an extruded
 * solid.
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
 * - **Targets are `g` and `o` refs.** A tool takes any ref the read tools
 *   return and names the element by its GlobalId in the op, as the log
 *   requires (§5), or, in a STEP model, by its occurrence (§5.2). A STEP
 *   row named by its id, and a part placed at the file's top level outside
 *   any assembly, have neither and are refused.
 */


const MAX_EDIT_REFS = 200

const REFS_SCHEMA = {
  type: 'array',
  items: {type: 'string', minLength: 1, maxLength: 512},
  minItems: 1,
  maxItems: MAX_EDIT_REFS,
  description: 'Element refs, as model.query returns them: e<id> or g<GlobalId>; in a STEP model, o<path> ' +
    '(one occurrence of a reused part).',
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
 * A length. The validator (assist/schema.ts) has no exclusive minimum, so
 * zero passes here and the generator's own check refuses it.
 */
const LENGTH = {type: 'number', minimum: 0}

/**
 * The extrusion generator's three profiles (model/extrusionGeometry.js) as
 * one flat object, because the validator has no `oneOf`: `type` picks which
 * of the other fields are read, and {@link profileOf} drops the rest.
 */
const PROFILE_SCHEMA = {
  type: 'object',
  properties: {
    type: {type: 'string', enum: ['rectangle', 'circle', 'polygon']},
    xDim: LENGTH,
    yDim: LENGTH,
    radius: LENGTH,
    points: {
      type: 'array',
      items: {type: 'array', items: {type: 'number'}, minItems: 2, maxItems: 2},
      minItems: 3,
      maxItems: MAX_POLYGON_POINTS,
    },
  },
  required: ['type'],
  additionalProperties: false,
}

/** An IFC entity name, as the Properties panel shows it for the element. */
const IFC_CLASS = /^Ifc[A-Za-z0-9]{1,60}$/

const MAX_IFC_CLASS_CHARS = 64

const UP = Object.freeze([0, 1, 0])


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
    {
      name: 'edit.createExtrusion',
      description:
        'Add a solid: a flat `profile` swept `height` along `direction`. Use it for slabs, walls, ' +
        'columns, beams and any prism. The profile is a rectangle ({type, xDim, yDim}, centred on ' +
        '`base`), a circle ({type, radius}, centred on `base`) or a polygon ({type, points: [[x, y], ' +
        '...]}, one closed outline without holes, relative to `base`). `base` is where the profile\'s ' +
        'origin sits and the sweep starts. `direction` defaults to up, [0, 1, 0]; then profile x runs ' +
        'along scene X and profile y along scene -Z. For another direction, profile x is scene X made ' +
        'perpendicular to it and profile y is direction × x. `rotation` turns the profile about the ' +
        'direction, in degrees. `ifcClass` is the IFC entity it is (IfcWall, IfcSlab, IfcColumn, ' +
        '...; IfcBuildingElementProxy when omitted). `color` is [r, g, b, a], each 0 to 1. ' +
        `${COORDINATES} Returns the new element's ref. The user is asked to approve first.`,
      inputSchema: {
        type: 'object',
        properties: {
          profile: PROFILE_SCHEMA,
          height: LENGTH,
          base: VECTOR_SCHEMA,
          direction: VECTOR_SCHEMA,
          rotation: {type: 'number'},
          name: {type: 'string', minLength: 1, maxLength: MAX_NAME_CHARS},
          ifcClass: {type: 'string', minLength: 1, maxLength: MAX_IFC_CLASS_CHARS},
          color: {type: 'array', items: {type: 'number', minimum: 0, maximum: 1}, minItems: 4, maxItems: 4},
        },
        required: ['profile', 'height', 'base'],
        additionalProperties: false,
      },
      annotations: {mutatesDocument: true},
      run: asViewTool('edit.createExtrusion', createExtrusion),
    },
  ]
  return {id: 'edit', tools: () => tools}
}


/** The refusal for a model whose format the edit backend can't edit */
export const NOT_EDITABLE_MESSAGE =
  'This model\'s format cannot be edited: IFC and STEP models can, while scene-graph formats ' +
  '(glTF, OBJ, STL and the like) and scans are view-only. Nothing was changed.'


/**
 * Why there is no edit context, as a tool error.
 *
 * @param {object} state the store's
 * @return {ToolError}
 */
function noContextError(state) {
  if (state.isTempIsolationModeOn) {
    return new ToolError('rejected',
      'Editing is off while elements are isolated. Ask the user to leave the isolation, then try again. ' +
      'Nothing was changed.')
  }
  if (!state.isModelReady) {
    return new ToolError('not_ready', 'The model is still loading. Try again once it has loaded.')
  }
  if (editContextFor(state.model, state.rootElement) === null) {
    return new ToolError('rejected', NOT_EDITABLE_MESSAGE)
  }
  // An editable model whose context isn't in yet: its saved edits wait for
  // the source's cache write (session/edit/editPersistence.js#isRestoreWaiting).
  return new ToolError('not_ready',
    'Editing is still starting for this model: its saved edits are being restored. Try again in a moment.')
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
    // Each cause named, so the assistant tells the user the real one: a
    // message that offered "not editable" as a guess was read back as
    // "STEP is read-only" in prod, when the cause was the new shell never
    // installing a context (since #2624 the model session installs it,
    // session/edit/modelEditing.js).
    throw noContextError(state)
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
    // A STEP occurrence is named by its `o` ref in canonical form, which
    // the context answers only while it is live (model-edit.md §5.2).
    const editRef = target.kind === 'id' ?
      state.editContext.refOf(target.id) :
      state.editContext.occurrenceRefOf?.(target.occurrence.occurrencePath, target.occurrence.solidExpressId ?? null) ?? null
    if (editRef === null) {
      unsupported.push(target.ref)
    } else {
      editRefs.push(editRef)
    }
  }
  if (unsupported.length > 0) {
    throw new ToolError('unsupported_ref',
      `${unsupported.length} ref(s) name something that cannot be edited: ${unsupported.join(', ')}. ` +
      'Only elements with their own GlobalId (IFC) and STEP occurrences inside an assembly (o refs) can be. ' +
      'Nothing was changed.',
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


/**
 * @param {object} profile the tool's flat profile object
 * @return {object} the generator's profile: only the fields its `type` reads,
 *   so what the op records is the shape and nothing the model sent beside it
 */
function profileOf(profile) {
  switch (profile.type) {
    case 'rectangle':
      return {type: profile.type, xDim: profile.xDim, yDim: profile.yDim}
    case 'circle':
      return {type: profile.type, radius: profile.radius}
    default:
      return {type: profile.type, points: profile.points}
  }
}


/**
 * @param {object} input `{profile, height, base, direction?, rotation?,
 *   name?, ifcClass?, color?}`
 * @return {object} ToolResult
 */
function createExtrusion({profile: asked, height, base, direction = UP, rotation = 0, name, ifcClass, color}) {
  const state = editState()
  const profile = profileOf(asked)
  // The generator's own check, so a shape it would refuse (a polygon with
  // no area) is told to the model in its words before an op is made.
  const shapeError = extrusionError({profile, depth: height})
  if (shapeError) {
    throw new ToolError('rejected', `${shapeError}. Nothing was changed.`)
  }
  if (direction.every((part) => part === 0)) {
    throw new ToolError('rejected', 'direction cannot be [0, 0, 0]. Nothing was changed.')
  }
  if (ifcClass !== undefined && !IFC_CLASS.test(ifcClass)) {
    throw new ToolError('rejected', 'ifcClass is an IFC entity name, like IfcWall. Nothing was changed.')
  }
  const payload = {
    generator: 'extrusion',
    profile,
    depth: height,
    matrix: sceneExtrusionMatrix(state.model, base, direction, rotation),
    name: name ?? 'Extrusion',
  }
  if (ifcClass !== undefined) {
    payload.ifcClass = ifcClass
  }
  if (color !== undefined) {
    payload.color = color
  }
  const op = makeEditOp({kind: EditOpKind.CREATE, layer: EditLayer.DOCUMENT, payload})
  const undo = apply(state, op)
  const [ref] = op.targets
  return {content: {ref}, echo: `Added ${name ?? 'an extrusion'}`, refs: [ref], undo}
}
