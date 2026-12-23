// Code the page loads on demand (`import()`, split into files by
// tools/esbuild/pageBuilds.js) can fail to arrive: the network dropped, or a
// deploy replaced the file while this tab was open. Chunk names carry a content
// hash and a deploy removes the old ones, so an old tab asks for a file that is
// gone and only a refresh, which fetches the new page, gets past it.

/** Alert type (Components/AlertDialog.jsx), shown with a Refresh button. */
export const LAZY_CHUNK_ALERT = 'lazyChunk'

// The browsers give no error class or code for this, only a TypeError whose
// message is their own: Chromium, Firefox, Safari in that order. The messages
// end in the chunk's URL (Safari's doesn't), which is Share's own file.
const MESSAGES = [
  'Failed to fetch dynamically imported module',
  'error loading dynamically imported module',
  'Importing a module script failed',
]


/**
 * @param {any} error
 * @return {boolean} whether it is a failed `import()` of one of the page's chunks
 */
export function isLazyChunkError(error) {
  const message = String(error?.message ?? error ?? '')
  return MESSAGES.some((each) => message.includes(each))
}


/** @return {object} the alert for the store's `setAlert` */
export function lazyChunkAlert() {
  return {
    type: LAZY_CHUNK_ALERT,
    message: 'Part of Bldrs needed for this model couldn\'t be downloaded. ' +
      'Bldrs may have been updated since you opened this page, or your connection dropped. ' +
      'Refresh the page to try again.',
  }
}
