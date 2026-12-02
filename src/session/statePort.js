/**
 * A state port (design/tracks/open-t200/layering.md §4.6): what the viewer
 * reads and writes a model's per-model state through, handed in at attach
 * (`ShareViewer#attach(root, {statePort})`), so the viewer reads the attached
 * model's state by construction and imports no store.
 *
 * The shape is zustand's own, so the store answers it as it is (3a puts the
 * session's state behind it, with the store as its projection):
 *
 *   get() → the state object, read-only by convention
 *   set(partial) → shallow-merges `partial` into it
 *   subscribe(listener) → calls `listener(state, previous)` after each set;
 *     answers the function that stops it
 *
 * @typedef {object} StatePort
 * @property {Function} get answers the state
 * @property {Function} set merges a partial state in
 * @property {Function} subscribe listens for sets
 */


/**
 * A state port over its own object, held nowhere else: for a viewer with no
 * root attached (its writes are kept from every model's state), and for tests
 * and a headless caller.
 *
 * @param {object} [initial] the starting state, copied
 * @return {StatePort}
 */
export function createMemoryStatePort(initial = {}) {
  let state = {...initial}
  const listeners = new Set()
  return {
    get: () => state,
    set: (partial) => {
      const previous = state
      state = {...state, ...partial}
      for (const listener of [...listeners]) {
        listener(state, previous)
      }
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
