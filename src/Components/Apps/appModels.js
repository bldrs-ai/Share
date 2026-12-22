import {routeToAppModel} from '../../app/openGeneratedModel'
import useStore from '../../store/useStore'
import {holdFrame} from '../../viewer/heldFrame'
import {openApp} from './appsActions'
import {findApp} from './appsListState'


/**
 * The models apps make live (design/new/app-packaging.md §"An app's live
 * model"): owned by the page, one per app, replaced each time the app sends
 * a new one. Never stored: the app makes its model again from its own state,
 * which is in the link, so the bytes are a cache of what the link says.
 *
 * The page's address for such a model is `/v/app/<id>/<name>`
 * (routes/appModel.ts). A load of that address takes the model from here,
 * and waits for it when the app hasn't made it yet: a link opened cold
 * starts the app, which is asked for its model (`onAppModelWanted`) and
 * hands it over through the bridge (AppsMessagesHandler.js `openModel` with
 * `live`).
 */

// How long a load waits for an app to make its model. The app's page has to
// load from another origin first; past this the load fails with a reason.
const APP_MODEL_WAIT_MS = 30000
const PERMISSION_OPEN_MODEL = 'openModel'

/** appId -> File */
const models = new Map()
/** appId -> Set of `(file) => void`, loads waiting for the app's model */
const waiters = new Map()
/** appId -> Set of `() => void`, the app's channels, told a model is wanted */
const wantedListeners = new Map()


/** Thrown into a load whose app can't, or doesn't, make its model. */
export class AppModelUnavailableError extends Error {
  /** @param {string} message what the user is told */
  constructor(message) {
    super(message)
    this.name = 'AppModelUnavailableError'
  }
}


/**
 * @param {string} appId
 * @return {File|undefined} the model the app last made, this page
 */
export function getAppModel(appId) {
  return models.get(appId)
}


/**
 * Keep an app's newest model, and hand it to any load waiting for it.
 *
 * @param {string} appId
 * @param {File} file
 * @return {boolean} whether a load was waiting, and so is now showing it
 */
export function setAppModel(appId, file) {
  models.set(appId, file)
  const waiting = waiters.get(appId)
  if (!waiting || waiting.size === 0) {
    return false
  }
  waiters.delete(appId)
  for (const resolve of waiting) {
    resolve(file)
  }
  return true
}


/**
 * Hear that a load is waiting for this app's model, now if one already is.
 *
 * @param {string} appId
 * @param {Function} listener
 * @return {Function} stops listening
 */
export function onAppModelWanted(appId, listener) {
  if (!wantedListeners.has(appId)) {
    wantedListeners.set(appId, new Set())
  }
  wantedListeners.get(appId).add(listener)
  if (waiters.get(appId)?.size) {
    listener()
  }
  return () => wantedListeners.get(appId)?.delete(listener)
}


/**
 * The model for a `/v/app/<id>/<name>` load: the one held, or the one the
 * app makes once asked. Starts the app if the link didn't (a link cut down
 * to its path still opens), since only the app can make it.
 *
 * @param {string} appId the route's app
 * @param {object} [options]
 * @param {AbortSignal} [options.signal] the load's: a load the user left stops waiting
 * @param {number} [options.timeoutMs]
 * @return {Promise<File>}
 * @throws {AppModelUnavailableError} no such app, not permitted, or no model in time
 */
export function appModelForLoad(appId, {signal, timeoutMs = APP_MODEL_WAIT_MS} = {}) {
  const app = findApp(appId)
  if (!app || app.id !== appId) {
    return Promise.reject(new AppModelUnavailableError('This link is to a model made by an app that is not listed here.'))
  }
  if (!app.permissions?.includes(PERMISSION_OPEN_MODEL)) {
    return Promise.reject(new AppModelUnavailableError(`${app.name ?? app.appName} is not allowed to open a model.`))
  }
  const held = models.get(appId)
  if (held) {
    return Promise.resolve(held)
  }
  const state = useStore.getState()
  if (state.selectedApp?.appName !== app.appName || !state.isAppsVisible) {
    openApp(app)
  }
  return new Promise((resolve, reject) => {
    if (!waiters.has(appId)) {
      waiters.set(appId, new Set())
    }
    const waiting = waiters.get(appId)
    let timer = null
    const done = (file) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve(file)
    }
    const fail = (error) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      waiting.delete(done)
      reject(error)
    }
    const onAbort = () => fail(signal.reason ?? new Error('aborted'))
    waiting.add(done)
    signal?.addEventListener('abort', onAbort)
    const late = `${app.name ?? app.appName} did not make its model. Reload the app from its menu to try again.`
    timer = setTimeout(() => fail(new AppModelUnavailableError(late)), timeoutMs)
    for (const listener of wantedListeners.get(appId) ?? []) {
      listener()
    }
  })
}


/**
 * Show an app's newest model: at its own address, in place when the page is
 * already there. In place means no history entry and no stored copy per
 * edit; the first showing is one step, so Back returns to the model that
 * was open.
 *
 * @param {object} app The app's registry entry, with an `id`
 * @param {File} file named `<name>.<type>`
 * @return {string} the path fragment the page is on once it shows
 */
export function showAppModel(app, file) {
  const fragment = `/v/app/${app.id}/${file.name}`
  const wasAwaited = setAppModel(app.id, file)
  if (!window.location.pathname.endsWith(fragment)) {
    routeToAppModel(fragment)
  } else if (!wasAwaited) {
    // The frame on screen stays up until the new model is drawn
    // (viewer/heldFrame.js; CadView releases it as the model is placed), so
    // an edit reads as a change to the model, not as a reload.
    const reload = () => useStore.getState().reloadAppModel()
    holdFrame(useStore.getState().viewer).then(reload, reload)
  }
  return fragment
}


/** Test-only: forget every model and waiter, as a reload would. */
export function resetAppModelsForTest() {
  models.clear()
  waiters.clear()
  wantedListeners.clear()
}
