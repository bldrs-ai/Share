import {hiddenModelState, isolatorModelState} from '../session/modelStateFields'


/**
 * Data stored in Zustand for Isolator state.
 *
 * @param {Function} set
 * @param {Function} get
 * @return {object} Zustand slice.
 */
export default function createIsolatorSlice(set, get) {
  return {
    // Per model since slice 3b (session/modelStateFields.js#hiddenModelState):
    // `hiddenElements`; `hiddenOccurrenceKeys`, the STEP occurrences hidden by
    // `occurrenceKey` (path + solid) → true, what an occurrence row's eye
    // reads (`hiddenElements` has their row ids, which the copies of a reused
    // sub-assembly share); `hiddenElementsModelPath`, the model path
    // `hiddenElements` belongs to (`CadView#onViewer` clears the hidden state
    // when a different path loads, and keeps it across a viewer re-init of the
    // same path, a theme change reloading the model); and
    // `sceneGraphDefaultsSeeded`, whether IfcIsolator#setModel has seeded the
    // path's scene-graph loader defaults (overlays the loader hid) into
    // `hiddenElements`, reset with the path so a re-init doesn't seed over the
    // user's own state.
    ...hiddenModelState(),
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
        {hiddenElements: {}, hiddenOccurrenceKeys: {}, isHidingOff: false, hiddenElementsModelPath: modelPath,
          sceneGraphDefaultsSeeded: false})),
    setIsolatedElements: (elements) => set(() => ({isolatedElements: elements})),
    setIsTempIsolationModeOn: (isOn) => set(() => ({isTempIsolationModeOn: isOn})),
  }
}
