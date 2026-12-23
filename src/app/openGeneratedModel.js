import {checkOPFSAvailability, deleteUploadFromOPFS, saveDnDFileToOpfs} from '../OPFS/utils'
import {addRecentFileEntry, setPendingModelNameUpdate} from '../connections/persistence'
import {registerInMemoryUpload} from '../loader/inMemoryUploads'
import {localOnlyPath} from '../routes/localOnly'
import modelKeyOfPath from '../routes/modelKeyOfPath'
import {getModelSessionHost} from '../session/modelSession'
import useStore from '../store/useStore'
import {navigateToInMemoryModel, navigateToModel} from './navigate'
import debug, {WARN} from '../utils/debug'


/**
 * Open a file Share made itself (a part the CAD kernel built, create-320
 * Tier 2) as a model, the way a dropped file opens: stored in OPFS as a
 * local upload, listed in recents under its own name, and opened at its
 * `/v/local-only/` path; or, without OPFS, held in memory and opened in-app
 * (dragAndDrop.js#handleFileDrop's two paths). So everything a local model
 * has (the load report, Download, the GLB cache, the workspace's model
 * list) it has too, and nothing downstream knows it was generated.
 *
 * Local files are unmetered (quotas.md), so there is no quota step.
 *
 * Callers outside React (the assistant's tools) have no router, so
 * PageConnectors registers its `navigate` and app prefix here while it is mounted.
 */


let registered = null


/**
 * @param {Function|null} navigate react-router's, or null to unregister
 * @param {string} [appPrefix]
 * @return {Function} unregisters, if this registration is still the current one
 */
export function registerModelNavigator(navigate, appPrefix) {
  const entry = navigate ? {navigate, appPrefix} : null
  registered = entry
  return () => {
    if (registered === entry) {
      registered = null
    }
  }
}


/**
 * Go to an app's live model (Components/Apps/appModels.js), in-app: its
 * bytes are in this page's memory, as an in-memory upload's are. For a
 * model the page is not on: one it is on is replaced in place instead
 * (appModels.js#showAppModel).
 *
 * @param {string} fragment `/v/app/<id>/<name>`, after the app prefix
 * @throws {Error} when no viewer is mounted to open it in
 */
export function routeToAppModel(fragment) {
  if (!registered) {
    throw new Error('routeToAppModel: no viewer is mounted')
  }
  const path = `${registered.appPrefix}${fragment}`
  // The app made this model again while another was on screen, so a session
  // kept for the address (`?feature=workspace`) holds the scene of the model
  // before it, and a return would show that one without a load (codex on
  // #2667). Closed, the open is a new session that reads the new model.
  const modelKey = modelKeyOfPath(path)
  if (modelKey !== null) {
    getModelSessionHost().close(modelKey)
  }
  navigateToInMemoryModel(path, registered.navigate)
}


/** @return {boolean} whether a generated model can be opened now */
export function canOpenGeneratedModel() {
  return registered !== null
}


/**
 * @param {File} file named with its extension, which is its type
 * @param {string} type the extension, e.g. 'step'
 * @param {object} [options]
 * @param {Function} [options.shouldCommit] asked just before the model is
 *   opened, after the store's write: false, and nothing opens and the stored
 *   copy is deleted. For a caller whose user can stop it while the write is
 *   in flight (an assistant tool's `ctx.shouldCommit`, assist/types.ts).
 * @param {Function} [options.beforeOpen] called once, after `shouldCommit`'s
 *   last yes and right before the navigation, on either path. cadTools.js
 *   arms the chat's turn carry there (assistForward.js
 *   `carryAssistTurnToNextModel`), so arming never outlives a refused open.
 * @param {boolean} [options.isListedInRecents] false for a model that must
 *   not take one of the few Recents slots from the user's own files: an
 *   app's (Components/Apps/AppsMessagesHandler.js), which the app can make
 *   again from its state. A separate cap for them would need its own source
 *   in persistence and in every Recents view
 * @return {Promise<string|null>} the storage id it was opened under, or null
 *   when `shouldCommit` said no
 * @throws {Error} when no viewer is mounted to open it in
 */
export async function openGeneratedModel(
  file, type, {shouldCommit = () => true, beforeOpen = () => undefined, isListedInRecents = true} = {}) {
  if (!registered) {
    throw new Error('openGeneratedModel: no viewer is mounted')
  }
  const {navigate, appPrefix} = registered
  const storeSays = useStore.getState().isOpfsAvailable
  const hasOpfs = storeSays === null || storeSays === undefined ? await checkOPFSAvailability() : storeSays

  const inMemory = () => {
    if (!shouldCommit()) {
      return null
    }
    const storageId = registerInMemoryUpload(file, type)
    beforeOpen()
    navigateToInMemoryModel(localOnlyPath(appPrefix, storageId), navigate)
    return storageId
  }
  if (!hasOpfs) {
    return inMemory()
  }
  return new Promise((resolve) => {
    // A failed store opens from memory instead, as a drop does (#2042).
    saveDnDFileToOpfs(file, type, (storageId) => {
      if (!shouldCommit()) {
        // Stopped while the write was in flight (codex on #2577): open
        // nothing, and take the stored copy back out, as a refused drop is.
        deleteUploadFromOPFS(storageId).catch((err) =>
          debug(WARN).warn('openGeneratedModel: could not delete the stopped upload', storageId, err))
        resolve(null)
        return
      }
      const key = localOnlyPath(appPrefix, storageId)
      beforeOpen()
      navigateToModel(key, navigate)
      if (isListedInRecents) {
        addRecentFileEntry({
          id: storageId,
          source: 'local',
          name: file.name,
          lastModifiedUtc: file.lastModified || null,
          sharePath: key,
        })
        setPendingModelNameUpdate(storageId)
      }
      resolve(storageId)
    }, () => resolve(inMemory()))
  })
}
