import {loadedModelState, modelStateDefaults} from '../session/modelStateFields'
import useStore from './useStore'


// The per-model fields are declared in the session layer since open-t200
// slice 3a (session/modelStateFields.js, design/tracks/open-t200/layering.md
// §4.5), where a model session's own state starts from them; re-exported
// here for the store's callers.
export {modelStateDefaults}


/**
 * Reset what a load brings up (session/modelStateFields.js#loadedModelState)
 * to its defaults, as a page load would start it. The one writer of these
 * fields outside a model session's load job (session/modelSession.js) and
 * the projection's bind (store/modelProjection.js), and called only when the
 * active session changes or its load was given up. Through the store's
 * wrapped setter, so the bound session's state is reset with it. The loading
 * UI and the edit log are not reset here, as before slice 3a: the run that
 * put the overlay up takes it down, and a new session starts with its own.
 *
 * @param {object} [store] the zustand store, for tests
 */
export function resetModelState(store = useStore) {
  store.setState(loadedModelState())
  // One SearchIndex for the life of the page; the panels hold it.
  store.getState().searchIndex?.clearIndex?.()
}


/**
 * Forget the model the view showed, in the store, when the active model
 * session changes or its run was given up mid-load (CadView#forgetLoadedModel).
 *
 * @param {object} options
 * @param {boolean} options.isFullReset under the in-app switch: every
 *   per-model field (resetModelState). With the kill switch or the rollback
 *   on, only what a load in flight showed early goes, as before step A
 *   (design/new/in-app-model-switch.md §4.5a): the first mesh, and a tree
 *   brought up at the index.
 * @param {object} [store] the zustand store, for tests
 */
export function forgetModelState({isFullReset}, store = useStore) {
  if (isFullReset) {
    resetModelState(store)
    return
  }
  // The left load's first mesh lifted the overlay (#2043); the model about
  // to be shown has put nothing on screen yet.
  store.setState({isFirstMeshShown: false})
  if (store.getState().indexedModel !== null) {
    forgetIndexedTreeInStore(store)
  }
}


/**
 * Take down a tree brought up at a load's index (open-205 #2029): the store's
 * half; the view's element lookup is CadView's.
 *
 * @param {object} [store] the zustand store, for tests
 */
export function forgetIndexedTreeInStore(store = useStore) {
  store.setState({indexedModel: null, rootElement: null, elementTypesMap: []})
  store.getState().searchIndex?.clearIndex?.()
}
