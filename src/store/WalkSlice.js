/**
 * Street View mode's UI state (view-250, #2433). The walk itself lives in
 * viewer/walk/WalkController.js; this is what the toolbar button, the walk
 * hint and the on-screen controls render from.
 *
 * @param {Function} set
 * @return {object} Zustand slice.
 */
export default function createWalkSlice(set) {
  return {
    // 'off' (orbit), 'placing' (the person is on the cursor) or 'walking'.
    walkMode: 'off',
    // Facing a door within reach: 'open' or 'close' says what E does; null otherwise.
    walkDoorHint: null,
    // The viewer's WalkController, for the on-screen controls and tests.
    walkController: null,
    setWalkState: ({mode, doorHint}) => set(() => ({walkMode: mode, walkDoorHint: doorHint})),
    setWalkController: (walkController) => set(() => ({walkController})),
  }
}
