import {Box3, MathUtils, Matrix4, Vector3} from 'three'
import {ElementChange, ElementStatus} from '../../model/batchedEditBackend'
import {modelBatchesOf} from '../../model/batchedModel'
import {makeBatchedEditContext} from '../../session/edit/batchedEditContext'
import {EditInconsistentError, RefStatus} from '../../session/edit/editApply'
import {EditLayer, EditOpKind, makeEditOp} from '../../session/edit/editOps'
import {globalIdRef} from '../../session/edit/editRefs'
import {mintGlobalId} from '../../session/edit/globalId'
import useStore from '../../store/useStore'
import {getSelectionFunnel} from '../../tools/selectionFunnel'


/**
 * The edit actions behind EditControl's menu and the edit keys
 * (app/shortcutKeys.js): create-300 L2's minimal UI, behind `?feature=edit`
 * (#1917; design/new/model-edit.md §6d).
 *
 * Each action builds an op from the selection and hands it to the store's
 * EditSlice, which applies it through the model's `{backend, resolver}` and
 * records it in the op log. Nothing here touches a batch: the op is the only
 * way in, so everything a user does is undoable and is what L3 will save.
 *
 * They read the store directly instead of taking state as arguments because
 * the keyboard calls them from outside React.
 *
 * **What the user is told.** An action answers `{ok, reason?}` and has
 * already said so on the snackbar when it was refused. A backend throw
 * (EditSlice's fail-stop) is different: the scene is in an unknown state,
 * so the user gets an alert that says to reload, and every later action is
 * refused by the slice until the model is reloaded. The alert is an Error
 * with the backend's as its cause, and AlertDialog is what reports it
 * (alertTracking.js#trackAlert: Sentry once, GA's `alert` once). Nothing
 * here captures it as well: one failure, one event.
 */


/** Fraction of the model's largest dimension a new box's side is. */
const BOX_SIZE_RATIO = 0.1

/** Fraction of an element-or-model dimension a copy is moved by. */
const COPY_OFFSET_RATIO = 0.05

const HALF = 0.5

/** What the alert says when the backend throws. A constant: it is counted. */
export const EDIT_FAILED_MESSAGE =
  'An edit failed part way and the model may be in a wrong state. Reload the page to continue editing.'

// model root → its `{backend, resolver, refOf}`. One context per built scene
// for as long as the scene lives: EditSlice keeps a model's log only while
// it is handed the same backend (EditSlice.js, "Which backend the log
// belongs to"), so a return to a kept model must get the context it had.
// Weak, so a model the page has let go takes its backend with it.
const contexts = new WeakMap()

// Refs put aside by Copy, for Paste, with the backend of the scene they
// were copied in. Module state: it is the page's clipboard for elements,
// not part of any model's log. The backend is kept because a ref names an
// element by GlobalId, and another version of the same model can hold that
// GlobalId too: without it, Paste after a switch would duplicate the other
// model's element with no sign that it was not the one copied. Pasting
// across models is not built, so Paste is offered only in the scene the
// copy was made in.
let copied = {backend: null, refs: []}


/**
 * The edit context for a model, built on first ask.
 *
 * @param {object|null} model the store's model
 * @param {object|null} spatialTree the store's rootElement
 * @return {object|null} `{backend, resolver, refOf}`, or null for a model
 *   that cannot be edited here: not batched (a scene-graph format, a
 *   volume), or with a tree node that has no usable GlobalId
 */
export function editContextFor(model, spatialTree) {
  if (!model || !spatialTree) {
    return null
  }
  let context = contexts.get(model)
  if (context === undefined) {
    try {
      context = makeBatchedEditContext(model, {spatialTree})
    } catch (e) {
      // Not a decorated batched model. Remembered, so it is asked once.
      context = null
    }
    // A tree with a node that has no usable GlobalId (an artifact cached
    // before schema 0.27.0, model-edit.md §5.1; a malformed id) cannot say
    // whether any ref is taken, so every op on this model would be refused.
    // Asked with a ref nothing can hold: a covering index proves it absent.
    // Two elements sharing one GlobalId is not this case: the rest of the
    // model is editable, and `refOf` gives those two no ref.
    if (context && context.resolver.resolve(globalIdRef(mintGlobalId())).status === RefStatus.UNKNOWN) {
      context = null
    }
    contexts.set(model, context)
  }
  return context
}


/**
 * Keep the isolator's product list in step with the elements the log adds
 * and removes. The isolator reads the list from the batches once, when it
 * is given the model (IfcIsolator#setModel), and Hide and Isolate ignore an
 * id that is not on it: so without this a created element could be selected
 * but never hidden. The batch-level half (masks, highlight, residency)
 * follows by itself through `batchedEdit#onBatchEdit`.
 *
 * @param {object} backend the model's edit backend
 * @param {object|null} viewer the store's viewer
 * @return {function(): void} stop following
 */
export function followElementChanges(backend, viewer) {
  return backend.onElementChange(({kind, elementId}) => {
    const isolator = viewer?.isolator
    // A STEP occurrence's id is minted for the op log and is no row's
    // parent: the isolator's list is of parents, and the occurrence's
    // product stays on it while any occurrence of it does.
    if (!isolator || !Array.isArray(isolator.visualElementsIds) || backend.occurrenceOf(elementId)) {
      return
    }
    const at = isolator.visualElementsIds.indexOf(elementId)
    if (kind === ElementChange.ADDED && at < 0) {
      isolator.visualElementsIds.push(elementId)
    } else if (kind === ElementChange.REMOVED && at >= 0) {
      isolator.visualElementsIds.splice(at, 1)
    }
  })
}


/**
 * What the edit menu and keys may offer now.
 *
 * @param {object} state the store's
 * @return {object} `{isEditable, hasSelection, canPaste, canUndo, canRedo}`
 */
export function editToolsState(state) {
  const isEditable = Boolean(state.editContext) && !state.isEditInconsistent
  return {
    isEditable,
    hasSelection: isEditable && selectedRefs(state).length > 0,
    canPaste: isEditable && copiedHere(state).length > 0,
    canUndo: isEditable && state.canUndoEdit,
    canRedo: isEditable && state.canRedoEdit,
  }
}


/**
 * The refs an action over the selection names: of the selected elements
 * that are in the scene and have a ref.
 *
 * In the scene, because a NavTree click on a storey or a building selects
 * the container with everything under it (Containers/selection.js
 * #elementSelection). The container has a GlobalId and no geometry, which
 * the resolver answers unknown for, and one unknown target refuses the
 * whole op: so "delete this storey" would delete nothing. Its elements are
 * what the user means, and they are in the selection beside it.
 *
 * A STEP selection is named by its occurrences, never by its ids: a row's
 * id is its product's, which every occurrence of a reused part shares, so
 * an op on it would act on all the nuts when one was picked. The
 * occurrences are where the selection keeps them (store
 * `selectedOccurrencePath` for one, `selectedOccurrenceRows` for a
 * multi-selection, #2531), as tools/viewTools.js#selectionRefs reads them
 * for the assistant. A row of a multi-selection that holds none of its
 * occurrences (a product at the file's top, outside any assembly) has no
 * ref yet.
 *
 * @param {object} state
 * @return {Array<string>}
 */
function selectedRefs(state) {
  const {backend, refOf, occurrenceRefOf, isOccurrenceModel} = state.editContext ?? {}
  if (!refOf) {
    return []
  }
  if (isOccurrenceModel) {
    return occurrenceSelectionRefs(state, occurrenceRefOf, backend, refOf)
  }
  const refs = (state.selectedElements ?? [])
    .map(Number)
    .filter((id) => backend.elementStatus(id) === ElementStatus.LIVE)
    .map((id) => refOf(id))
    .filter((ref) => ref !== null)
  return [...new Set(refs)]
}


/**
 * @param {object} outer a selected row, `{occurrencePath, solidExpressId}`
 * @param {object} inner another
 * @return {boolean} whether every row `inner` names is also under `outer`:
 *   `outer` names a whole occurrence (no body) at or above `inner`'s path,
 *   and is not `inner` itself
 */
function occurrenceCovers(outer, inner) {
  const outerSolid = outer.solidExpressId ?? null
  const innerSolid = inner.solidExpressId ?? null
  if (outerSolid !== null || outer.occurrencePath.length > inner.occurrencePath.length) {
    return false
  }
  if (!outer.occurrencePath.every((id, i) => inner.occurrencePath[i] === id)) {
    return false
  }
  return outer.occurrencePath.length < inner.occurrencePath.length || innerSolid !== null
}


/**
 * @param {object} state the store's
 * @param {Function} occurrenceRefOf the context's
 * @param {object} backend the context's
 * @param {Function} refOf the context's
 * @return {Array<string>} the refs of a STEP model's selection: its
 *   occurrences, and the elements the log created (which have no path)
 */
function occurrenceSelectionRefs(state, occurrenceRefOf, backend, refOf) {
  const {selectedOccurrencePath, selectedSolidExpressId, selectedOccurrenceRows, selectedElements} = state
  const refs = []
  if (Array.isArray(selectedOccurrencePath) && selectedOccurrencePath.length > 0) {
    refs.push(occurrenceRefOf(selectedOccurrencePath, selectedSolidExpressId ?? null))
  } else {
    const rows = (Array.isArray(selectedOccurrenceRows) ? selectedOccurrenceRows : [])
      .filter((row) => Array.isArray(row.occurrencePath) && row.occurrencePath.length > 0)
    // An assembly and one of its parts both selected (a shift-click in the
    // NavTree) is the assembly: the backend refuses targets that overlap,
    // since an op would reach the part twice (batchedEditBackend#unsupported).
    for (const row of rows.filter((one) => !rows.some((other) => other !== one && occurrenceCovers(other, one)))) {
      refs.push(occurrenceRefOf(row.occurrencePath, row.solidExpressId ?? null))
    }
  }
  for (const id of (selectedElements ?? []).map(Number)) {
    if (backend.createdElement(id) && backend.elementStatus(id) === ElementStatus.LIVE) {
      refs.push(refOf(id))
    }
  }
  return [...new Set(refs.filter((ref) => ref !== null))]
}


/**
 * The alert for a backend throw. One constant message, with the backend's
 * own error as the cause, so Sentry groups them and still has the stack.
 *
 * @param {Error} error what the slice threw
 * @return {Error} the Error to hand `setAlert`
 */
export function editFailure(error) {
  const failure = new Error(EDIT_FAILED_MESSAGE, {
    cause: error instanceof EditInconsistentError ? (error.cause ?? error) : error,
  })
  failure.name = 'EditFailedError'
  return failure
}


/**
 * Run one edit and report how it went.
 *
 * @param {Function} edit `() => {ok, reason?}`, an EditSlice action
 * @return {object} `{ok, reason?}`
 */
function run(edit) {
  const {setSnackMessage, setAlert} = useStore.getState()
  let result
  try {
    result = edit()
  } catch (error) {
    // The backend threw: the scene may be half changed (model-edit.md §6b,
    // "When the backend throws"). Nothing here can put it right.
    setAlert(editFailure(error))
    return {ok: false, reason: 'the edit failed'}
  }
  if (!result.ok) {
    setSnackMessage({text: `Can't do that: ${result.reason}`, autoDismiss: true})
  }
  return result
}


/**
 * @param {Array<number>} ids element ids to select; empty clears
 */
function select(ids) {
  getSelectionFunnel()?.(ids)
}


/**
 * Delete the selected elements.
 *
 * @return {object} `{ok, reason?}`
 */
export function deleteSelected() {
  const state = useStore.getState()
  const targets = selectedRefs(state)
  if (targets.length === 0) {
    return {ok: false, reason: 'nothing is selected'}
  }
  const result = run(() => state.applyEdit(makeEditOp({
    kind: EditOpKind.DELETE, layer: EditLayer.DOCUMENT, targets,
  })))
  if (result.ok) {
    // What was selected is gone; a selection that names it would light
    // nothing and offer Properties for nothing.
    select([])
  }
  return result
}


/**
 * Copy the given elements beside themselves and select the copies.
 *
 * @param {Array<string>} targets refs
 * @return {object} `{ok, reason?}`
 */
function duplicate(targets) {
  const state = useStore.getState()
  if (targets.length === 0) {
    return {ok: false, reason: 'nothing to copy'}
  }
  const op = makeEditOp({
    kind: EditOpKind.DUPLICATE,
    layer: EditLayer.DOCUMENT,
    targets,
    payload: {matrix: copyOffset(state.model)},
  })
  const result = run(() => state.applyEdit(op))
  if (result.ok) {
    selectRefs(op.payload.copies)
  }
  return result
}


/** @return {object} `{ok, reason?}` of duplicating the selection */
export function duplicateSelected() {
  return duplicate(selectedRefs(useStore.getState()))
}


/** Put the selection aside for {@link pasteCopied}. */
export function copySelected() {
  const state = useStore.getState()
  copied = {backend: state.editContext?.backend ?? null, refs: selectedRefs(state)}
}


/**
 * @param {object} state the store's
 * @return {Array<string>} the copied refs, if they were copied in this scene
 */
function copiedHere(state) {
  const backend = state.editContext?.backend ?? null
  return backend !== null && copied.backend === backend ? copied.refs : []
}


/**
 * Duplicate what Copy put aside. A ref that no longer resolves (its element
 * was deleted since) makes the whole op a refusal, as any op naming it would
 * be. So does a copy made in another model's scene: there is nothing to
 * paste here, the same as with nothing copied.
 *
 * @return {object} `{ok, reason?}`
 */
export function pasteCopied() {
  return duplicate(copiedHere(useStore.getState()))
}


/**
 * Add a box on top of the model, a tenth of its size, and select it.
 *
 * @return {object} `{ok, reason?}`
 */
export function addBox() {
  const state = useStore.getState()
  if (!state.editContext) {
    return {ok: false, reason: 'this model cannot be edited'}
  }
  const {size, matrix} = boxPlacement(state.model)
  const op = makeEditOp({
    kind: EditOpKind.CREATE,
    layer: EditLayer.DOCUMENT,
    payload: {
      generator: 'extrusion',
      profile: {type: 'rectangle', xDim: size, yDim: size},
      depth: size,
      matrix,
      name: 'Box',
    },
  })
  const result = run(() => state.applyEdit(op))
  if (result.ok) {
    selectRefs(op.targets)
  }
  return result
}


/** @return {object} `{ok, reason?}` */
export function undoEdit() {
  const result = run(() => useStore.getState().undoEdit())
  if (result.ok) {
    dropDeadSelection()
  }
  return result
}


/** @return {object} `{ok, reason?}` */
export function redoEdit() {
  const result = run(() => useStore.getState().redoEdit())
  if (result.ok) {
    dropDeadSelection()
  }
  return result
}


/**
 * @param {Array<string>} refs
 */
function selectRefs(refs) {
  const {resolver} = useStore.getState().editContext
  select(refs.map((ref) => resolver.resolve(ref).target).filter((id) => id !== undefined))
}


/**
 * Clear the selection if an edit, an undo or a redo took one of its
 * elements away.
 */
export function dropDeadSelection() {
  const state = useStore.getState()
  const backend = state.editContext?.backend
  const selected = (state.selectedElements ?? []).map(Number)
  if (backend && (selected.some((id) => backend.elementStatus(id) === ElementStatus.DELETED) ||
      isOccurrenceSelectionDead(state, backend))) {
    select([])
  }
}


/**
 * @param {object} state the store's
 * @param {object} backend
 * @return {boolean} whether a STEP selection holds an occurrence an edit
 *   took away. Its ids cannot say: they are its product's, which the other
 *   occurrences keep alive.
 */
function isOccurrenceSelectionDead(state, backend) {
  const {selectedOccurrencePath, selectedSolidExpressId, selectedOccurrenceRows} = state
  const isDead = (path, solid) => Array.isArray(path) && path.length > 0 &&
    backend.occurrenceStatus(path, solid ?? null) === ElementStatus.DELETED
  return isDead(selectedOccurrencePath, selectedSolidExpressId) ||
    (Array.isArray(selectedOccurrenceRows) &&
      selectedOccurrenceRows.some((row) => isDead(row.occurrencePath, row.solidExpressId)))
}


/**
 * The scene-space box of a model and the matrix from scene space into the
 * frame its instances are placed in. Every batch of a model sits under one
 * root with the same placement, so the first stands for all.
 *
 * @param {object} model
 * @return {object} `{box, toLocal}`; `box` is never empty
 */
function modelFrame(model) {
  model.updateMatrixWorld(true)
  const box = new Box3().setFromObject(model)
  if (box.isEmpty()) {
    // Every element deleted: nothing to measure. A unit box at the origin
    // keeps a placement finite, so a box can still be added to start again.
    box.set(new Vector3(-HALF, -HALF, -HALF), new Vector3(HALF, HALF, HALF))
  }
  const [batch] = modelBatchesOf(model).meshes
  return {box, toLocal: new Matrix4().copy(batch.matrixWorld).invert()}
}


/**
 * @param {object} model
 * @return {object} `{size, matrix}` for a box centred on the model's top
 */
function boxPlacement(model) {
  const {box, toLocal} = modelFrame(model)
  const extent = box.getSize(new Vector3())
  const size = Math.max(extent.x, extent.y, extent.z) * BOX_SIZE_RATIO || 1
  const center = box.getCenter(new Vector3())
  // The profile is centred on its origin in XY and swept along +Z, which in
  // the scene is horizontal: so the placement is half a side above the top
  // (the profile's centre) and half a side back along Z (the sweep's start).
  const scenePlacement = new Matrix4().makeTranslation(center.x, box.max.y + (size * HALF), center.z - (size * HALF))
  return {size, matrix: toLocal.multiply(scenePlacement).toArray()}
}


/**
 * @param {object} model
 * @return {Array<number>} the move a copy gets, in the instances' frame
 */
export function copyOffset(model) {
  const {box, toLocal} = modelFrame(model)
  const extent = box.getSize(new Vector3())
  const step = Math.max(extent.x, extent.y, extent.z) * COPY_OFFSET_RATIO || 1
  return moveMatrix(toLocal, [step, 0, 0])
}


/**
 * @param {object} toLocal scene space → the instances' frame
 * @param {Array<number>} by a scene-space `[x, y, z]` move
 * @return {Array<number>} the move as a transform op's matrix
 */
function moveMatrix(toLocal, [x, y, z]) {
  // The difference of two transformed points, so a scaled or rotated root
  // is accounted for.
  const from = new Vector3(0, 0, 0).applyMatrix4(toLocal)
  const move = new Vector3(x, y, z).applyMatrix4(toLocal).sub(from)
  return new Matrix4().makeTranslation(move.x, move.y, move.z).toArray()
}


/**
 * A move given in scene coordinates (what `view.focus` and `model.measure`
 * report, and what the user sees) as the matrix a `transform` or
 * `duplicate` op takes, which is in the frame the model's instances are
 * placed in.
 *
 * @param {object} model the loaded model
 * @param {Array<number>} by `[x, y, z]`, scene units
 * @return {Array<number>} 16 numbers, column-major
 */
export function sceneMoveMatrix(model, by) {
  return moveMatrix(modelFrame(model).toLocal, by)
}


/**
 * The `create` payload's shape for an axis-aligned box given in scene
 * coordinates.
 *
 * @param {object} model the loaded model
 * @param {Array<number>} size `[x, y, z]` extents, scene units, each above zero
 * @param {Array<number>} center `[x, y, z]`, scene coordinates
 * @return {object} `{profile, depth, matrix}` for the extrusion generator
 */
export function sceneBoxShape(model, [sx, sy, sz], [cx, cy, cz]) {
  const {toLocal} = modelFrame(model)
  // The profile is centred on its origin in XY and swept along +Z, so the
  // placement is the box's centre moved back half its depth.
  const scenePlacement = new Matrix4().makeTranslation(cx, cy, cz - (sz * HALF))
  return {
    profile: {type: 'rectangle', xDim: sx, yDim: sy},
    depth: sz,
    matrix: toLocal.multiply(scenePlacement).toArray(),
  }
}


/**
 * Below this, a direction's part across the scene's X axis is too small to
 * take the profile's X from, and the scene's Z is used instead.
 */
const PARALLEL_EPSILON = 1e-6


/**
 * Where an extrusion given in scene coordinates is placed: the `create`
 * payload's `matrix`.
 *
 * The generator sweeps a profile in its local XY along local +Z
 * (model/extrusionGeometry.js). So local Z is the asked direction, and the
 * profile's X has to be picked: it is the scene's X axis with its part
 * along the direction taken out (the scene's Z when the direction IS the
 * scene's X), then turned `rotation` degrees about the direction. The
 * profile's Y is direction × X, which keeps the frame right-handed. For the
 * default, up, that reads on a plan: profile X is scene X and profile Y is
 * scene −Z.
 *
 * @param {object} model the loaded model
 * @param {Array<number>} base `[x, y, z]`, scene coordinates: where the
 *   profile's own origin lands
 * @param {Array<number>} direction a scene vector, not zero; its length is
 *   ignored
 * @param {number} [rotation] degrees about the direction, counter-clockwise
 *   seen from its tip
 * @return {Array<number>} 16 numbers, column-major
 */
export function sceneExtrusionMatrix(model, base, direction, rotation = 0) {
  // Scaled by its largest part first: the length of a huge or tiny finite
  // vector overflows or underflows when squared, and normalize() would
  // hand back a collapsed axis (codex on #2575).
  const largest = Math.max(...direction.map(Math.abs))
  const zAxis = new Vector3(...direction).divideScalar(largest).normalize()
  const xAxis = new Vector3(1, 0, 0)
  xAxis.addScaledVector(zAxis, -xAxis.dot(zAxis))
  if (xAxis.lengthSq() < PARALLEL_EPSILON) {
    xAxis.set(0, 0, 1).addScaledVector(zAxis, -zAxis.z)
  }
  xAxis.normalize().applyAxisAngle(zAxis, MathUtils.degToRad(rotation))
  const yAxis = new Vector3().crossVectors(zAxis, xAxis)
  const scenePlacement = new Matrix4().makeBasis(xAxis, yAxis, zAxis).setPosition(...base)
  return modelFrame(model).toLocal.multiply(scenePlacement).toArray()
}


/** Forget what Copy put aside. For tests. */
export function resetCopiedForTests() {
  copied = {backend: null, refs: []}
}
