/**
 * Opening a `File` as an upload from outside React: the assistant's
 * `create.fromText` (`tools/createTools.js`). An upload needs react-router's
 * `navigate` and the quota's `record`, which live in hooks, while the
 * assistant's tool registry is built outside any component
 * (`tools/assistHost.js`). So ViewerContainer, where a drop is opened with
 * those same hooks, registers an opener here while it is mounted, and the
 * tool calls it. One opener at a time: the page has one viewer container.
 */


let opener = null


/**
 * @param {function(File, string): Promise<{storageId: string}|{refused: true}>} fn
 *   opens a typed file the way a drop does (`app/dragAndDrop.js#openTypedUpload`)
 * @return {Function} unregister; a no-op once another opener has replaced this one
 */
export function registerUploadOpener(fn) {
  opener = fn
  return () => {
    if (opener === fn) {
      opener = null
    }
  }
}


/**
 * @return {boolean} whether an opener is registered (the viewer is mounted)
 */
export function hasUploadOpener() {
  return opener !== null
}


/**
 * Open `file` as if the user had dropped it, once its type is known.
 *
 * @param {File} file
 * @param {string} type a Filetype extension, e.g. 'ifc' or 'step'
 * @return {Promise<{storageId: string}|{refused: true}>}
 * @throws {Error} when no viewer is mounted to open it in
 */
export function openFileAsUpload(file, type) {
  if (opener === null) {
    return Promise.reject(new Error('No viewer is mounted to open the file in'))
  }
  return opener(file, type)
}


// Storage ids of models the assistant wrote this page (`create.fromText`). A
// failed load of one is the agent's own malformed text, which it is told and
// retries: not a defect anyone should go fix, so loadFailure.js keeps it out
// of Sentry (CLAUDE.md §"Reported Conditions": Sentry is for immediately
// actionable conditions). Page-lifetime, like the in-memory upload registry:
// a reload of a generated model is an ordinary local upload again.
const generatedStorageIds = new Set()


/**
 * @param {string} storageId `<uuid>.<ext>`, as the opener resolved it
 */
export function markGenerated(storageId) {
  generatedStorageIds.add(storageId)
}


/**
 * @param {object} modelPath the store's (routes.ts#handleRoute result)
 * @return {boolean} whether it is a model the assistant wrote this page
 */
export function isGeneratedModelPath(modelPath) {
  if (modelPath?.isUploadedFile !== true || typeof modelPath.filepath !== 'string') {
    return false
  }
  const storageId = modelPath.filepath.split('/').pop()
  return generatedStorageIds.has(storageId)
}
