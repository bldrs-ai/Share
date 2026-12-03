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
 * survive a switch; the search index, one object cleared in place
 * (store/modelState.js); hidden elements, keyed per model already
 * (`claimHiddenElementsForModel`); and the selection, cleared through
 * CadView's selection funnel at a switch (its restore is #2019's, slice 3b).
 * #1704 is to fold `selectedAnchorIds` into `selectedElements`; neither is
 * migrated here (layering.md §7, "3a").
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
 * The NavTree's per-model fields: its expansion is a set of one model's
 * element ids and type names (open-205 #2019).
 *
 * @return {object} fresh defaults
 */
export function navTreeModelState() {
  return {
    defaultExpandedElements: [],
    defaultExpandedTypes: [],
    expandedElements: [],
    expandedTypes: [],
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
    isTempIsolationModeOn: false,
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
 * artifact and source file, the tree's expansion, the isolation. Not the
 * loading UI, which the run that put it up takes down (LoadJob#endLoading),
 * nor the edit log, which EditSlice keeps per backend; neither was reset by
 * a forget before slice 3a.
 *
 * @return {object} fresh defaults
 */
export function loadedModelState() {
  return {
    ...ifcModelState(),
    ...navTreeModelState(),
    ...browserModelState(),
    ...isolatorModelState(),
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
  }
}


/** @return {Set<string>} the per-model keys, for splitting a partial */
export function modelStateKeys() {
  return new Set(Object.keys(modelStateDefaults()))
}
