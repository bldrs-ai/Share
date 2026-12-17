import {cutPlaneModelState} from '../session/modelStateFields'


/**
 * Data stored in Zustand for CutPlanes state: the projection of the bound
 * model session's cut planes (session/modelStateFields.js#cutPlaneModelState),
 * written by Components/CutPlane/cutPlaneActions.js.
 *
 * @param {Function} set
 * @param {Function} get
 * @return {object} Zustand slice.
 */
export default function createCutPlanesSlide(set, get) {
  return {
    ...cutPlaneModelState(),
    // A new array, never a push in place: the session's state tells its
    // subscribers only about a value that changed (modelState.js).
    addCutPlaneDirection: ({direction, offset}) => set((state) => {
      if (state.cutPlanes.findIndex((cutPlane) => cutPlane.direction === direction) === -1) {
        return {cutPlanes: [...state.cutPlanes, {direction, offset}]}
      }
      return {}
    }),
    removeCutPlaneDirection: (direction) => set((state) => {
      const filterPlanes = state.cutPlanes.filter((cutPlane) => cutPlane.direction !== direction)
      return {cutPlanes: filterPlanes}
    }),
    setCutPlaneDirections: (directions) => set(() => ({cutPlanes: directions})),
    setIsCutPlaneActive: (is) => set(() => ({isCutPlaneActive: is})),
  }
}
