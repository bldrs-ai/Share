/**
 * A state writer for a test's load (`ctx.state`, loadContext.js): it holds
 * what the load writes, as a current run's would, and hands `opfsFile` to
 * `onOpfsFile` too, which is how the tests written before `ctx.state` watch
 * it. Set `isCurrent` false and it is the writer of a run that is no longer
 * current (session/modelSession.js#LoadJob#set): it writes nothing and every
 * `set` returns false.
 *
 * Its own module, without `Loader.js`, so a test that mocks the loader's
 * collaborators can use it without loading the whole loader.
 *
 * @param {object} [options]
 * @param {Function} [options.onOpfsFile]
 * @return {object} `{set, get, values, isCurrent}`
 */
export function makeTestState({onOpfsFile = null} = {}) {
  const values = {}
  const state = {
    values,
    isCurrent: true,
    set(partial) {
      if (!state.isCurrent) {
        return false
      }
      Object.assign(values, partial)
      if (onOpfsFile !== null && 'opfsFile' in partial) {
        onOpfsFile(partial.opfsFile)
      }
      return true
    },
    get: (key) => values[key],
  }
  return state
}
