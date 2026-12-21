import useStore from '../../store/useStore'


// A generated model is small text (OPEN_MODEL_MAX_MIB in
// AppsMessagesHandler.js), so its load is seconds. Past this the app is told
// the open did not finish, rather than left waiting with no reply.
const SETTLE_TIMEOUT_MS = 60000


/**
 * How the load of a model opened by `openGeneratedModel` ended, so a caller
 * can tell an app the truth about it (codex on #2656: `openGeneratedModel`
 * resolves once the file is stored and the route changed, before the loader
 * has parsed anything).
 *
 * Read from the store, the session's projection: the model is on screen when
 * `isModelReady` is up for a model other than the one shown when the wait
 * began, while the route names its storage id. The route alone is not
 * enough: it changes at once, while the store still shows the model being
 * left as ready until the new session is bound. Every load failure ends in
 * an alert (CadView's `reportLoadFailure` and its
 * "Failed to parse model"). A model the user leaves before either never
 * settles here, so the wait also ends at a timeout.
 *
 * @param {string} storageId the id `openGeneratedModel` returned
 * @param {object} [options]
 * @param {number} [options.timeoutMs]
 * @param {Function} [options.getPathname] the current route's path
 * @return {Promise<'opened'|'failed'|'timeout'>}
 */
export function whenOpenedModelSettles(storageId, {
  timeoutMs = SETTLE_TIMEOUT_MS,
  getPathname = () => window.location.pathname,
} = {}) {
  return new Promise((resolve) => {
    const {alert: alertAtStart, model: modelAtStart} = useStore.getState()
    let timer = null
    let unsubscribe = () => undefined
    const settle = (outcome) => {
      clearTimeout(timer)
      unsubscribe()
      resolve(outcome)
    }
    const check = (state) => {
      // An alert that was already up belongs to something earlier.
      if (state.alert && state.alert !== alertAtStart) {
        settle('failed')
      } else if (state.isModelReady && state.model && state.model !== modelAtStart && getPathname().includes(storageId)) {
        settle('opened')
      }
    }
    timer = setTimeout(() => settle('timeout'), timeoutMs)
    unsubscribe = useStore.subscribe(check)
    check(useStore.getState())
  })
}
