/**
 * The isolator slice's per-model state (store/modelState.js): the model's
 * isolation, which goes with the model when the user leaves it. Hidden
 * elements are keyed per model already (`claimHiddenElementsForModel`). Left
 * out of the reset until one viewer outlived its models (open-t200 slice 2d):
 * a viewer per open came up with an isolator in no isolation, whatever the
 * store said, and the next model's UI followed the store.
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
 * Data stored in Zustand for Isolator state.
 *
 * @param {Function} set
 * @param {Function} get
 * @return {object} Zustand slice.
 */
export default function createIsolatorSlice(set, get) {
  return {
    hiddenElements: {},
    // The STEP occurrences hidden, by `occurrenceKey` (path + solid) → true:
    // what an occurrence row's eye reads. `hiddenElements` has their row ids,
    // which the copies of a reused sub-assembly share.
    hiddenOccurrenceKeys: {},
    // The model path `hiddenElements` belongs to. `CadView#onViewer` clears
    // the hidden state when a different path loads, and keeps it across a
    // viewer re-init of the same path (a theme change reloads the model).
    hiddenElementsModelPath: null,
    // Whether IfcIsolator#setModel has seeded the current path's scene-graph
    // loader defaults (overlays the loader hid) into `hiddenElements`. Reset
    // with the path, so a re-init doesn't seed over the user's own state.
    sceneGraphDefaultsSeeded: false,
    ...isolatorModelState(),

    updateHiddenStatus: (elementId, isHidden) =>
      set((state) => ({
        hiddenElements: {
          ...state.hiddenElements, [elementId]: isHidden,
        },
      })),

    updateIsolatedStatus: (elementId, isIsolated) =>
      set((state) => ({
        isolatedElements: {
          ...state.isolatedElements, [elementId]: isIsolated,
        },
      })),


    setHiddenElements: (elements) => set(() => ({hiddenElements: elements})),

    /**
     * Make `hiddenElements` belong to the model at `modelPath`. Element ids are
     * per file (serials on scene-graph formats), so hidden state left by a
     * different model is dropped, along with its scene-graph seeding flag. The
     * same path again (a viewer re-init: a theme change reloads the model)
     * keeps it, for `CadView#onViewer` to reapply.
     *
     * @param {string} modelPath
     * @return {void}
     */
    claimHiddenElementsForModel: (modelPath) => set((state) => (
      state.hiddenElementsModelPath === modelPath ? {} :
        {hiddenElements: {}, hiddenOccurrenceKeys: {}, hiddenElementsModelPath: modelPath,
          sceneGraphDefaultsSeeded: false})),
    setIsolatedElements: (elements) => set(() => ({isolatedElements: elements})),
    setIsTempIsolationModeOn: (isOn) => set(() => ({isTempIsolationModeOn: isOn})),
  }
}
