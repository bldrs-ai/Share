import {checkOPFSAvailability, saveDnDFileToOpfs} from '../OPFS/utils'
import {addRecentFileEntry, setPendingModelNameUpdate} from '../connections/persistence'
import {registerInMemoryUpload} from '../loader/inMemoryUploads'
import {localOnlyPath} from '../routes/localOnly'
import useStore from '../store/useStore'
import {navigateToInMemoryModel, navigateToModel} from './navigate'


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
 * CadView registers its `navigate` and app prefix here while it is mounted.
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


/** @return {boolean} whether a generated model can be opened now */
export function canOpenGeneratedModel() {
  return registered !== null
}


/**
 * @param {File} file named with its extension, which is its type
 * @param {string} type the extension, e.g. 'step'
 * @return {Promise<string>} the storage id it was opened under
 * @throws {Error} when no viewer is mounted to open it in
 */
export async function openGeneratedModel(file, type) {
  if (!registered) {
    throw new Error('openGeneratedModel: no viewer is mounted')
  }
  const {navigate, appPrefix} = registered
  const storeSays = useStore.getState().isOpfsAvailable
  const hasOpfs = storeSays === null || storeSays === undefined ? await checkOPFSAvailability() : storeSays

  const inMemory = () => {
    const storageId = registerInMemoryUpload(file, type)
    navigateToInMemoryModel(localOnlyPath(appPrefix, storageId), navigate)
    return storageId
  }
  if (!hasOpfs) {
    return inMemory()
  }
  return new Promise((resolve) => {
    // A failed store opens from memory instead, as a drop does (#2042).
    saveDnDFileToOpfs(file, type, (storageId) => {
      const key = localOnlyPath(appPrefix, storageId)
      navigateToModel(key, navigate)
      addRecentFileEntry({
        id: storageId,
        source: 'local',
        name: file.name,
        lastModifiedUtc: file.lastModified || null,
        sharePath: key,
      })
      setPendingModelNameUpdate(storageId)
      resolve(storageId)
    }, () => resolve(inMemory()))
  })
}
