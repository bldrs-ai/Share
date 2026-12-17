import {EMPTY_EDIT_LOG, canRedo, canUndo, isDirty} from './edit/editLog'


/**
 * The per-model fields: what belongs to the one model a session holds, and
 * so goes with it when the user leaves it (open-205 #2019; open-t200 slice
 * 3a, design/tracks/open-t200/layering.md §4.5). A model session's state
 * (`modelState.js#ModelState`) starts from `modelStateDefaults()`, and the
 * store shows the bound session's through its projection
 * (`store/modelProjection.js`), which projects and resets ONLY the fields
 * declared here: the per-model guard is opt-in.
 *
 * Each group is declared beside the others, in the session layer, so that a
 * session holds them without importing the store; the slice that owns a
 * field in the store spreads its group into its initial state, so a field
 * starts and resets to the same value by construction. A new per-model field
 * belongs in one of these, not in a list somewhere else.
 *
 * Not per-model, on purpose: the workspace's projects, ungrouped models and
 * drawer (`WorkspaceSlice`, `workspaceCapture`), which are per workspace and
 * survive a switch; and the search index, one object cleared in place
 * (store/modelState.js). The selection, the hidden elements and the display
 * overrides joined in slice 3b, so a return to a model kept in the background
 * shows them again (#2019's restore; layering.md §7, "3b"). #1704 is to fold
 * `selectedAnchorIds` into `selectedElements`; neither is migrated here.
 */


/**
 * The IFC slice's per-model fields: the model, its tree and its load's
 * report and artifact. Every array is new on every call.
 *
 * @return {object} fresh defaults
 */
export function ifcModelState() {
  return {
    isFirstMeshShown: false,
    loadReportLines: [],
    // The JS Heap line's two samples in exact bytes, `{startBytes,
    // endBytes}`, beside the lines that print them in MiB, for the load
    // report card's bytes toggle (loadProgress.js#finishReport, #2550).
    loadReportHeap: null,
    currentLoadLine: null,
    loadResult: null,
    isModelReady: false,
    isCacheWriteInFlight: false,
    glbArtifact: null,
    elementTypesMap: [],
    loadedFileInfo: null,
    model: null,
    indexedModel: null,
    rootElement: null,
  }
}


/**
 * The model's loading UI: the overlay (`isModelLoading`, IFCSlice) and the
 * snackbar's line (`snackMessage`, UISlice). Per model since slice 3a, so a
 * load writes its own session's and the store shows the bound session's: a
 * load the user has left, unwinding after the next one began, writes its own
 * session and never takes the next model's overlay down. That replaced the
 * page-wide `loadingUiOwner` (layering.md §4.5, "The session host is the
 * page's").
 *
 * @return {object} fresh defaults
 */
export function loadingModelState() {
  return {
    isModelLoading: false,
    snackMessage: null,
  }
}


/**
 * The fields `setIsModelLoading` writes, and a load job's loading UI
 * (session/modelSession.js#LoadJob#showLoading). A load that ends also ends
 * its first mesh: `isFirstMeshShown` belongs to the load in flight, and the
 * next one starts without it.
 *
 * @param {boolean} isLoading
 * @return {object}
 */
export function modelLoadingState(isLoading) {
  return isLoading ?
    {isModelLoading: true} :
    {isModelLoading: false, isFirstMeshShown: false}
}


/**
 * The Properties slice's per-model field: whether the model has properties
 * to show at all (a volume, `loader/nrrd.js`, has none), which a load
 * derives from its model (CadView#loadModel). Per model since slice 3b
 * (codex on #2445, round 3): a return to a model kept in the background is no
 * load, so with it page-wide a return from a volume to an IFC model left the
 * IFC model's Properties panel off.
 *
 * @return {object} fresh defaults
 */
export function propertiesModelState() {
  return {isPropertiesEnabled: true}
}


/**
 * The NavTree's per-model fields: its expansion is a set of one model's
 * element ids and type names (open-205 #2019), and its transient rows
 * (`transientTreeNodes`, store/NavTreeSlice.js) are keyed by one model's
 * occurrence paths. The rows joined in slice 3b (codex on #2445, round 3):
 * a load clears the last model's (CadView#installModelTree), but a return to
 * a model kept in the background is no load, so page-wide the left model's
 * rows showed in the returned model's tree, and the returned model's own
 * were gone.
 *
 * `collapsedElements` and `collapsedTypes` are the new shell's (Follow-up
 * T, #2533): its tree opens expanded, so what it keeps is what the user
 * closed, beside the ids they opened, which keep their meaning for the old
 * shell's tree (store/NavTreeSlice.js says how the two combine).
 *
 * @return {object} fresh defaults
 */
export function navTreeModelState() {
  return {
    defaultExpandedElements: [],
    defaultExpandedTypes: [],
    expandedElements: [],
    expandedTypes: [],
    collapsedElements: [],
    collapsedTypes: [],
    transientTreeNodes: {},
  }
}


/**
 * The Browser slice's per-model field: the OPFS file the model shown was
 * read from (open-205 #2019). The slice's initial `opfsFile` differs on
 * purpose (a mock File for the test audiences), so this is the value a
 * model's state resets to, not the page's first one.
 *
 * @return {object}
 */
export function browserModelState() {
  return {opfsFile: null}
}


/**
 * The isolator slice's per-model fields: the model's isolation, which goes
 * with the model when the user leaves it. Hidden elements are keyed per
 * model already (`claimHiddenElementsForModel`). Left out of the reset until
 * one viewer outlived its models (open-t200 slice 2d): a viewer per open came
 * up with an isolator in no isolation, whatever the store said, and the next
 * model's UI followed the store.
 *
 * @return {object} fresh defaults
 */
export function isolatorModelState() {
  return {
    isolatedElements: {},
    // The STEP occurrences isolated, by `occurrenceKey` → true: what an
    // occurrence row's isolation glasses read (see `hiddenOccurrenceKeys`).
    isolatedOccurrenceKeys: {},
    // Whether an isolation is drawn; and whether one is held but switched off
    // (#2609), which keeps the Isolate tool chip in the bar.
    isTempIsolationModeOn: false,
    isIsolationOff: false,
  }
}


/**
 * The NavTree slice's selection: what is selected in the model, its rows,
 * anchors, instances and occurrence (store/NavTreeSlice.js has what each one
 * is). Per model since slice 3b (layering.md §7, "3b"): a return to a kept
 * session shows its own selection, and its `#sel:` term with it
 * (SelectionHashWriter.jsx), and the session the user left keeps it. Not in
 * `loadedModelState`: a forget at a switch does not reset it (the new
 * session starts from these defaults, its bind shows them), and a run of the
 * same model given up and replayed (a theme change mid-load) keeps the
 * selection, as it did when it was page-wide.
 *
 * @return {object} fresh defaults
 */
export function selectionModelState() {
  return {
    selectedElement: null,
    selectedElements: [],
    selectedAnchorIds: [],
    selectedInstanceIds: [],
    selectedInstancesExact: false,
    selectedRootGeometryId: null,
    selectedOccurrencePath: null,
    selectedSolidExpressId: null,
    selectedOccurrenceRows: null,
  }
}


/**
 * The isolator slice's hidden elements (store/IfcIsolatorSlice.js), and the
 * model path they belong to, which `claimHiddenElementsForModel` checks. Per
 * model since slice 3b, beside the selection and for the same reasons: the
 * claim's path check still keeps a theme change's replay from dropping them.
 *
 * @return {object} fresh defaults
 */
export function hiddenModelState() {
  return {
    hiddenElements: {},
    hiddenOccurrenceKeys: {},
    // The user's hides held but switched off (#2609): `hiddenElements` then
    // says what is drawn, nothing hidden by them, and this keeps the Hidden
    // tool chip in the bar.
    isHidingOff: false,
    hiddenElementsModelPath: null,
    sceneGraphDefaultsSeeded: false,
  }
}


/**
 * The display overrides (view-140, store/DisplaySlice.js), whose `#d:` term
 * is the model's. Per model since slice 3b, beside the selection.
 *
 * @return {object} fresh defaults
 */
export function displayModelState() {
  return {displayOverrides: {}}
}


/**
 * What the model's display upkeep built over the model it holds now
 * (session/display/modelDisplay.js, #2613), for the Display menu to show:
 * the residency controller (null for a model with nothing to evict), the
 * camera-motion driver and what its Auto last settled on, and the model's
 * grid records (null until read). The session's `ModelDisplay` is their only
 * writer. In `loadedModelState`, so forgetting the model resets them; the
 * upkeep writes them again while it still holds them.
 *
 * @return {object} fresh defaults
 */
export function displayUpkeepModelState() {
  return {
    residencyController: null,
    motionResidencyDriver: null,
    motionAutoPercent: null,
    gridAxes: null,
  }
}


/**
 * The model's cut planes (view-210, store/CutPlanesSlice.js): the menu's axis
 * planes with their offsets from the model's centre, whose `#cp:` term is the
 * model's, and whether any is up. Per model since #2612, beside the
 * selection and the display: a return to a model kept in the background
 * shows its own planes (the scene's come back through `viewState.planes`),
 * and the clipper (layer 5) only draws them. The actions are
 * Components/CutPlane/cutPlaneActions.js.
 *
 * @return {object} fresh defaults
 */
export function cutPlaneModelState() {
  return {
    cutPlanes: [],
    isCutPlaneActive: false,
  }
}


/**
 * The log's fields as EditSlice shows them: the log and the booleans derived
 * from it, kept in step on every change so a component can select one
 * without re-deriving it.
 *
 * @param {object} log session/edit/editLog.js's
 * @return {object}
 */
export function editLogFields(log) {
  return {
    editLog: log,
    editCursor: log.cursor,
    isEditDirty: isDirty(log),
    canUndoEdit: canUndo(log),
    canRedoEdit: canRedo(log),
  }
}


/**
 * The model's edit log (create-300 L1; design/new/model-edit.md §6b): its
 * applied ops and cursor, the fail-stop's inconsistent flag, and the edit
 * context installed for the model with the backend the log's undo records
 * were captured against. One log per model session (layering.md §4.5, "One
 * op log per `ModelSession`"): the session holds it (`ModelSession#edits`)
 * and `store/EditSlice.js` is its projection, so a background session keeps
 * its log and a return shows it again.
 *
 * @return {object} fresh defaults
 */
export function editModelState() {
  return {
    ...editLogFields(EMPTY_EDIT_LOG),
    isEditInconsistent: false,
    editInconsistency: null,
    editContext: null,
    editLogBackend: null,
  }
}


/**
 * The per-model fields a load brings up, and what forgetting a model resets
 * (store/modelState.js#resetModelState): the model, its tree and report, its
 * artifact and source file, whether it has properties, the tree's
 * expansion, the isolation, the display upkeep's. Not the loading UI, which the run that put it up
 * takes down (LoadJob#endLoading), nor the edit log, which EditSlice keeps
 * per backend; neither was reset by a forget before slice 3a.
 *
 * @return {object} fresh defaults
 */
export function loadedModelState() {
  return {
    ...ifcModelState(),
    ...propertiesModelState(),
    ...navTreeModelState(),
    ...browserModelState(),
    ...isolatorModelState(),
    ...displayUpkeepModelState(),
  }
}


/**
 * Every per-model field, as one object of fresh defaults: what a new model
 * session starts from, and what the store shows with no session bound.
 *
 * @return {object}
 */
export function modelStateDefaults() {
  return {
    ...loadedModelState(),
    ...loadingModelState(),
    ...editModelState(),
    ...selectionModelState(),
    ...hiddenModelState(),
    ...displayModelState(),
    ...cutPlaneModelState(),
  }
}


/** @return {Set<string>} the per-model keys, for splitting a partial */
export function modelStateKeys() {
  return new Set(Object.keys(modelStateDefaults()))
}
