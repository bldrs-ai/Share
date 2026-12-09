import {
  initializeWorker,
  nextRequestId,
  opfsDownloadToOPFS,
  opfsDownloadModel,
  opfsReadModel,
  opfsReadModelByPath,
  opfsWriteBytesByPath,
  opfsWriteModel,
  opfsWriteModelFileHandle,
  opfsDoesFileExist,
  opfsDeleteModel,
  opfsSnapshotCache,
  opfsClearCache,
  opfsWriteBase64Model,
} from '../OPFS/OPFSService.js'
import {assertDefined} from '../utils/assert'
import {withSentrySafeMessage, workerErrorLabel} from '../privacy/sentryRedaction'
import {OPFS_DOWNLOAD_FAILURE_CONDITIONS, downloadSourceKind} from './messages'
import debug, {WARN} from '../utils/debug'
import {entryFree, modelEntryKey} from './entryGate'


/**
 * The Error a worker error reply rejects with. Its message is the worker's
 * text, which can name the user's file: kept for the page, the console and
 * the user's alert, while Sentry records only the reply's structured label
 * (privacy/sentryRedaction.js#withSentrySafeMessage, Share#2107). An upload's
 * OPFS failure is rethrown by Loader.js#load and reported by CadView, so this
 * one reaches an exception event, not just a breadcrumb.
 *
 * @param {object} data the worker's reply
 * @return {Error}
 */
function workerError(data) {
  return withSentrySafeMessage(new Error(data.error), `${workerErrorLabel(data)} (details withheld)`)
}


/**
 * Run one request against the OPFS worker and settle a Promise from *its own*
 * replies.
 *
 * `initializeWorker()` returns one worker per origin, so every helper in this
 * file listens to the same message stream. Before correlation each listener
 * settled on the first reply that merely *looked* right — any `wrote`, any
 * `error` — no matter which operation produced it. `writeGlbBytesToOPFS` was
 * the sharp edge (#1785): the GLB cache-hit specs reload the page when they see
 * `writer: wrote`, so resolving on someone else's write reintroduces the
 * half-written-artifact read that #1783 fixed. The error branch was worse still
 * — an unrelated operation's failure rejected whatever promise was listening.
 *
 * Correlation is a per-request id, not the `commitHash` the worker already
 * echoed: the hash is absent from every error reply, and two concurrent writes
 * of the same model at the same commit — the GLB writer runs fire-and-forget on
 * `requestIdleCallback`, so that overlap is a scheduling accident away — share
 * one hash and would still cross-talk. The id is minted here, posted with the
 * command (`OPFSService`), and stamped on every reply the worker produces for
 * it (`OPFS.worker.js` `postReply`).
 *
 * @param {function(string): void} kickoff Posts the command, given the request
 *   id to stamp on it. Called after the listener is attached so no reply is
 *   missed.
 * @param {function(object, {resolve: Function, reject: Function}): void} onReply
 *   Handles each of this request's replies. Settling detaches the listener;
 *   returning without settling waits for the next reply (progress events).
 * @return {Promise<*>}
 */
function workerRequest(kickoff, onReply) {
  return new Promise((resolve, reject) => {
    const workerRef = initializeWorker()
    if (workerRef === null) {
      reject(new Error('Worker initialization failed'))
      return
    }
    const requestId = nextRequestId()
    let listener = null
    const settle = {
      resolve: (value) => {
        workerRef.removeEventListener('message', listener)
        resolve(value)
      },
      reject: (error) => {
        workerRef.removeEventListener('message', listener)
        reject(error)
      },
    }
    listener = (event) => {
      if (event.data.requestId !== requestId) {
        return
      }
      if (event.data.requestFinished) {
        // The worker's handler returned without a terminal reply. Pre-#1785
        // that hung forever and left this listener attached to the shared
        // worker for the life of the page; the worker now closes every request
        // out so the hang surfaces and the listener always detaches.
        settle.reject(new Error(`OPFS worker finished ${requestId} without a reply`))
        return
      }
      onReply(event.data, settle)
    }
    workerRef.addEventListener('message', listener)
    kickoff(requestId)
  })
}


/**
 * {@link workerRequest}, after every engine holding an entry under `entryKey`
 * has let go of it (OPFS/entryGate.js; layering.md §4.7). Every export of this
 * module that writes, renames or removes an entry goes through here
 * (entryGate.test.js), so the OPFS worker never meets an engine's sync-handle
 * lock on the entry it is about to replace.
 *
 * @param {string} entryKey a path prefix under the OPFS root; '' for all
 * @param {function(string): void} kickoff see workerRequest
 * @param {Function} onReply see workerRequest
 * @return {Promise<*>}
 */
function gatedWorkerRequest(entryKey, kickoff, onReply) {
  return entryFree(entryKey).then(() => workerRequest(kickoff, onReply))
}


/**
 * Write model to OPFS.
 *
 * @param {File} modelFile - The model file
 * @param {string} originalFilePath - Original file path
 * @param {string} commitHash - Commit hash
 * @param {string} owner - Repository owner
 * @param {string} repo - Repository name
 * @param {string} branch - Branch name
 * @return {Promise<File>}
 */
export function writeSavedGithubModelOPFS(modelFile, originalFilePath, commitHash, owner, repo, branch) {
  return gatedWorkerRequest(
    modelEntryKey(owner, repo, branch, originalFilePath),
    (requestId) => opfsWriteModelFileHandle(modelFile, originalFilePath, commitHash, owner, repo, branch, requestId),
    (data, settle) => {
      if (data.error) {
        debug().error(workerErrorLabel(data), data.error)
        settle.resolve(false)
        return
      }
      if (data.completed && data.event === 'write') {
        debug().log('Worker finished writing file')
        settle.resolve(true)
      }
    })
}


/**
 * Retrieve model from OPFS.
 *
 * @param {string} owner - Repository owner
 * @param {string} repo - Repository name
 * @param {string} branch - Branch name
 * @param {string} filepath - File path
 * @return {File}
 */
export function getModelFromOPFS(owner, repo, branch, filepath) {
  const parts = filepath.split('/')
  const fileName = parts[parts.length - 1]

  return workerRequest(
    (requestId) => opfsReadModel(fileName, requestId),
    (data, settle) => {
      if (data.error) {
        debug().error(workerErrorLabel(data), data.error)
        settle.reject(workerError(data))
        return
      }
      if (data.completed) {
        debug().log('Worker finished retrieving file')
        settle.resolve(data.file)
      }
    })
}


/**
 * Download model to OPFS if it doesn't already exist
 * with a matching commit hash.
 *
 * @param {string} objectUrl - Object URL
 * @param {string} originalFilePath - Original file path
 * @param {string} commitHash - Commit hash
 * @param {string} owner - Repository owner
 * @param {string} repo - Repository name
 * @param {string} branch - Branch name
 * @param {Function} onProgress - Progress callback
 * @return {Promise<File>}
 */
export function downloadToOPFS(
  objectUrl,
  originalFilePath,
  commitHash,
  owner,
  repo,
  branch,
  onProgress) {
  assertDefined(
    objectUrl,
    originalFilePath,
    commitHash,
    owner,
    repo,
    branch)

  return gatedWorkerRequest(
    modelEntryKey(owner, repo, branch, originalFilePath),
    (requestId) =>
      opfsDownloadToOPFS(objectUrl, commitHash, originalFilePath, owner, repo, branch, !!(onProgress), requestId),
    (data, settle) => {
      if (data.error) {
        // The console keeps the worker's text; the Sentry breadcrumb of this
        // line keeps only the label's condition/status (sentryRedaction.js).
        debug().error(workerErrorLabel(data), data.error)
        const error = workerError(data)
        // Which download condition the worker hit, for Loader.js#load to
        // report once its direct-fetch fallback has succeeded. Never the text.
        // Only the download-failure conditions: the worker's other replies
        // carry a condition too (Share#2107) but are not reported.
        if (OPFS_DOWNLOAD_FAILURE_CONDITIONS.includes(data.condition)) {
          error.opfsCondition = data.condition
          error.opfsStatus = data.status
        }
        error.opfsKind = downloadSourceKind(commitHash)
        settle.reject(error)
        return
      }
      if (data.progressEvent) {
        if (onProgress) {
          onProgress({
            lengthComputable: data.contentLength !== 0,
            total: data.total,
            loaded: data.loaded,
          }) // Custom progress event
        }
        return
      }
      if (data.completed) {
        if (data.event === 'download') {
          debug().warn('Worker finished downloading file')
          if (data.cached === false && data.file) {
            // Carried on the File, not reported here: the load can still fail
            // after this (LFS, decode, readModel), and CadView's exception
            // would then be a second event for it. Loader.js#load reports
            // once readModel succeeds. A property on the resolved file is the
            // smallest shape: downloadToOPFS keeps returning the File its
            // callers already take, and no caller has to learn a new tuple.
            data.file.opfsNotCachedKind = downloadSourceKind(commitHash)
          }
        } else if (data.event === 'exists') {
          debug().warn('Commit exists in OPFS.')
        }
        settle.resolve(data.file)
      }
    })
}

/**
 * Downloads a model, handles progress updates, and updates the OPFS file handle.
 *
 * @param {string} content The base 64 content of the object to be downloaded.
 * @param {string} shaHash TODO(pablo): give a reference for how we use these.
 * @param {string} originalFilePath The original file path of the model.
 * @param {{hash: string, date: number}|null} commit the latest commit that
 *   touched the file on the branch, asked by the page (loader/urls.js
 *   #gitHubFileCommit), or null when it couldn't be had. The worker names the
 *   entry by it and asks GitHub nothing itself.
 * @param {string} owner The owner of the repository.
 * @param {string} repo The repository name.
 * @param {string} branch The branch name.
 * @param {Function} setOpfsFile Function to set the OPFS file in the state.
 * @param {Function} onProgress Optional function to handle progress events.
 * @return {Promise<File>} - A promise that resolves to the downloaded file.
 */
export function writeBase64Model(
  content,
  shaHash,
  originalFilePath,
  commit,
  owner,
  repo,
  branch,
  setOpfsFile) {
  assertDefined(content, shaHash, originalFilePath, owner, repo, branch, setOpfsFile)
  return awaitTerminalWorkerEvent(
    modelEntryKey(owner, repo, branch, originalFilePath),
    (requestId) => opfsWriteBase64Model(content, shaHash, originalFilePath, owner, repo, branch, commit, requestId),
    {setOpfsFile})
}


/**
 * Subscribe to the OPFS worker's single-terminal-event protocol and return a
 * Promise that resolves with the final File (or rejects on `{error}`).
 *
 * The worker emits exactly one terminal `completed` event per request —
 * `exists`, `renamed`, or `download` (the last is the commit-hash / rename
 * fallback path; we still resolve with the un-renamed File so the load
 * completes). Progress events (`progressEvent: true`) are forwarded to
 * `onProgress` and don't terminate the listener.
 *
 * Extracted from the duplicate listeners in `downloadModel` /
 * `writeBase64Model` so the protocol contract lives in one place.
 *
 * @param {string} entryKey the entry the request writes (OPFS/entryGate.js)
 * @param {function(string): void} kickoff Invokes the corresponding
 *   `opfsService` entry point with the request id to stamp on the command.
 * @param {object} hooks
 * @param {Function} hooks.setOpfsFile Called with the resolved File.
 * @param {Function} [hooks.onProgress] Called on each progress update.
 * @param {Function} [hooks.onLastModifiedGithub] Called once with the commit
 *   epoch ms if the terminal event carries it.
 * @return {Promise<File>}
 */
function awaitTerminalWorkerEvent(entryKey, kickoff, {setOpfsFile, onProgress, onLastModifiedGithub}) {
  return gatedWorkerRequest(entryKey, kickoff, (data, settle) => {
    if (data.error) {
      debug().error(workerErrorLabel(data), data.error)
      settle.reject(workerError(data))
      return
    }
    if (data.progressEvent) {
      if (onProgress) {
        onProgress({
          lengthComputable: data.contentLength !== 0,
          contentLength: data.contentLength,
          receivedLength: data.receivedLength,
        })
      }
      return
    }
    if (!data.completed) {
      return
    }
    // Terminal event. Log the variant for diagnostics, then resolve.
    if (data.event === 'download') {
      debug().warn('Worker finished downloading file')
    } else if (data.event === 'exists') {
      debug().warn('Commit exists in OPFS.')
    }
    if (data.lastModifiedGithub && onLastModifiedGithub) {
      onLastModifiedGithub(data.lastModifiedGithub)
    }
    const file = data.file
    if (file instanceof File) {
      setOpfsFile(file)
    } else {
      debug().error('Retrieved object is not of type File.')
    }
    settle.resolve(file)
  })
}

/**
 * Downloads a model, handles progress updates, and updates the OPFS file handle.
 *
 * @param {string} objectUrl The URL of the object to be downloaded.
 * @param {string} shaHash TODO(pablo): give a reference for how we use these.
 * @param {string} originalFilePath The original file path of the model.
 * @param {{hash: string, date: number}|null} commit the latest commit that
 *   touched the file on the branch, asked by the page (loader/urls.js
 *   #gitHubFileCommit), or null when it couldn't be had. The worker names the
 *   entry by it and asks GitHub nothing itself.
 * @param {string} owner The owner of the repository.
 * @param {string} repo The repository name.
 * @param {string} branch The branch name.
 * @param {Function} setOpfsFile Function to set the OPFS file in the state.
 * @param {Function} onProgress Optional function to handle progress events.
 * @param {Function} [onLastModifiedGithub] Called with epoch ms when the latest commit date is available.
 * @return {Promise<File>} - A promise that resolves to the downloaded file.
 */
export function downloadModel(
  objectUrl,
  shaHash,
  originalFilePath,
  commit,
  owner,
  repo,
  branch,
  setOpfsFile,
  onProgress,
  onLastModifiedGithub = null) {
  assertDefined(objectUrl, shaHash, originalFilePath, owner, repo, branch, setOpfsFile, onProgress)
  return awaitTerminalWorkerEvent(
    modelEntryKey(owner, repo, branch, originalFilePath),
    (requestId) =>
      opfsDownloadModel(
        objectUrl, shaHash, originalFilePath, owner, repo, branch, commit, !!(onProgress), requestId),
    {setOpfsFile, onProgress, onLastModifiedGithub})
}

/**
 * Executes an asynchronous task using the OPFS Web Worker and returns a promise
 * that resolves based on the task's outcome. Shared by the boolean-result
 * helpers (exists / delete / clear / snapshot) whose reply protocol is the same
 * beyond the event name they wait for.
 *
 * @param {function(string): void} kickoff Initiates the worker task, given the
 *     request id to stamp on the command so the reply can be told from a
 *     concurrent operation's — see {@link workerRequest}.
 * @param {string} eventStatus The specific event status the function waits for to resolve the promise
 *     This parameter allows the function to be used for various operations
 *     by specifying the expected success event type from the worker (e.g., 'deleted', 'written')
 * @param {string|null} [entryKey] for a request that removes or rewrites an
 *     entry, the entry it touches (OPFS/entryGate.js); null for a read
 * @return {Promise<boolean>} A promise that resolves to true if the worker completes the operation successfully
 *     and matches the `eventStatus`. If the worker encounters an error or if the event
 *     indicates that the file does not exist, the promise will reject with an error or
 *     resolve to false, respectively.
 */
function makePromise(kickoff, eventStatus, entryKey = null) {
  const request = entryKey === null ? workerRequest : (k, r) => gatedWorkerRequest(entryKey, k, r)
  return request(kickoff, (data, settle) => {
    if (data.error) {
      debug().error(workerErrorLabel(data), data.error)
      settle.reject(workerError(data))
      return
    }
    if (!data.completed) {
      return
    }
    if (data.event === 'notexist') {
      settle.resolve(false)
    } else if (data.event === eventStatus) {
      if (data.event === 'clear') {
        console.warn('OPFS cache cleared.')
      }
      if (data.directoryStructure) {
        console.warn(`OPFS Directory Structure:\n${ data.directoryStructure}`)
      }
      settle.resolve(true)
    }
  })
}

/**
 * Checks to see if a file exists in OPFS.
 *
 * @param {string} originalFilePath
 * @param {string} commitHash
 * @param {string} owner
 * @param {string} repo
 * @param {string} branch
 * @return {Promise<boolean>}
 */
export function doesFileExistInOPFS(
  originalFilePath,
  commitHash,
  owner,
  repo,
  branch) {
  assertDefined(originalFilePath, commitHash, owner, repo, branch)

  return makePromise(
    (requestId) => opfsDoesFileExist(originalFilePath, commitHash, owner, repo, branch, requestId),
    'exist')
}


/**
 * Write raw bytes to OPFS at the same `(owner/repo/branch/originalFilePath,
 * commitHash)` tuple used by {@link doesFileExistInOPFS} /
 * {@link readModelByPathFromOPFS}. Used by the GLB artifact writer to cache
 * a freshly-generated GLB next to its source.
 *
 * @param {Uint8Array|ArrayBuffer} bytes
 * @param {string} originalFilePath
 * @param {string} commitHash
 * @param {string} owner
 * @param {string} repo
 * @param {string} branch
 * @return {Promise<boolean>} resolves to true on success
 */
export function writeGlbBytesToOPFS(bytes, originalFilePath, commitHash, owner, repo, branch) {
  assertDefined(bytes, originalFilePath, commitHash, owner, repo, branch)

  return workerRequest(
    (requestId) => opfsWriteBytesByPath(bytes, originalFilePath, commitHash, owner, repo, branch, requestId),
    (data, settle) => {
      if (data.error) {
        debug().error(workerErrorLabel(data), data.error)
        settle.reject(workerError(data))
        return
      }
      if (data.completed && data.event === 'wrote') {
        settle.resolve(true)
      }
    })
}


/**
 * Read a cached file from OPFS by its `(owner/repo/branch/originalFilePath,
 * commitHash)` tuple. Resolves to the File on success, or null if absent.
 *
 * @param {string} originalFilePath
 * @param {string} commitHash
 * @param {string} owner
 * @param {string} repo
 * @param {string} branch
 * @return {Promise<File|null>}
 */
export function readModelByPathFromOPFS(originalFilePath, commitHash, owner, repo, branch) {
  assertDefined(originalFilePath, commitHash, owner, repo, branch)

  return workerRequest(
    (requestId) => opfsReadModelByPath(originalFilePath, commitHash, owner, repo, branch, requestId),
    (data, settle) => {
      if (data.error) {
        debug().error(workerErrorLabel(data), data.error)
        settle.reject(workerError(data))
        return
      }
      if (data.completed) {
        if (data.event === 'notexist') {
          settle.resolve(null)
        } else if (data.event === 'read') {
          settle.resolve(data.file)
        }
      }
    })
}

/**
 * Prints a snapshot of the OPFS directory structure
 *
 * @param {number} previewWindow - Preview window size
 * @return {Promise<boolean>}
 */
export function snapshotOPFS(previewWindow = 0) {
  return makePromise((requestId) => opfsSnapshotCache(previewWindow, requestId), 'snapshot')
}

/**
 * Deletes entirety of OPFS cache, except entries another handle holds: an
 * engine worker reading its model through a read-only sync access handle
 * locks that entry (engine-worker.md §7 step 4), in this tab or another.
 *
 * @return {Promise<Array<string>>} OPFS paths left behind (locked); empty
 *   when everything went
 */
export function clearOPFSCache() {
  return gatedWorkerRequest('', (requestId) => opfsClearCache(requestId), (data, settle) => {
    if (data.error) {
      debug().error(workerErrorLabel(data), data.error)
      settle.reject(workerError(data))
      return
    }
    if (data.completed && data.event === 'clear') {
      console.warn('OPFS cache cleared.')
      settle.resolve(Array.isArray(data.skipped) ? data.skipped : [])
    }
  })
}

/**
 * Deletes a file from opfs if it exists.
 * Returns true if file was found and deleted, false otherwise.
 *
 * @param {string} originalFilePath
 * @param {string} commitHash
 * @param {string} owner
 * @param {string} repo
 * @param {string} branch
 * @return {Promise<boolean>}
 */
export function deleteFileFromOPFS(
  originalFilePath,
  commitHash,
  owner,
  repo,
  branch) {
  assertDefined(originalFilePath, commitHash, owner, repo, branch)

  return makePromise(
    (requestId) => opfsDeleteModel(originalFilePath, commitHash, owner, repo, branch, requestId),
    'deleted',
    modelEntryKey(owner, repo, branch, originalFilePath))
}


/**
 * Upload a local file for display from Drag And Drop, storing in OPFS and
 * invoke given callback, e.g. for navigation change.
 *
 * @param {File} file
 * @param {string} type As defined in Filetype.
 * @param {Function} callback Not optional since all known flows require it.
 * @param {Function} [onFailed] Called with the error when the worker could
 *   not store the file. That includes a write that came up short (#2042):
 *   the worker has already removed the partial entry, so the caller can
 *   still open the dropped File some other way.
 */
export function saveDnDFileToOpfs(file, type, callback, onFailed) {
  assertDefined(file, type, callback)

  const tmpUrl = URL.createObjectURL(file)
  debug().log('OPFS/utils#saveDnDFileToOpfs: event: url: ', tmpUrl)
  // Post message to the worker to handle the file
  const parts = tmpUrl.split('/')
  const fileNametmpUrl = parts[parts.length - 1]

  const originalFilename = file.name
  const filename = `${fileNametmpUrl}.${type}`
  debug().log('OPFS/utils#saveDnDFileToOpfs: calling opfsWriteModel with typed filename:', filename)

  workerRequest(
    (requestId) => opfsWriteModel(tmpUrl, originalFilename, filename, requestId),
    (data, settle) => {
      if (data.error) {
        settle.reject(workerError(data))
        return
      }
      if (data.completed) {
        if (data.event === 'write') {
          debug().log('Worker finished writing file')
          settle.resolve(data.fileName)
        } else if (data.event === 'read') {
          debug().log('Worker finished reading file')
          settle.resolve(data.file.name)
        }
      }
    })
    .then((fileName) => callback(fileName), (error) => {
      // WARN, not a bare debug(): prod logs at WARN, and a drop that failed
      // to store otherwise left nothing in the console.
      debug(WARN).warn('saveDnDFileToOpfs: could not store the upload in OPFS:', error)
      if (onFailed) {
        return onFailed(error)
      }
    })
    .catch((error) => debug().error('Error from worker:', error))
    // We can't revoke tmpUrl until the worker is done with it, so revoke once
    // the request settles either way.
    .finally(() => URL.revokeObjectURL(tmpUrl))
}

/**
 * Whether a local upload is still in OPFS, i.e. whether `/v/local-only/<storageId>`
 * can load. Mirrors the layout `OPFS.worker.js` `writeModelToOPFS` writes and
 * `readModelFromOPFS` reads: a root-level folder named `storageId` holding a
 * file of the same name.
 *
 * Runs on the main thread, not through the worker: directory and file
 * handle lookups are async-only APIs available outside workers (only sync
 * access handles are worker-bound), and going through the shared worker
 * would queue this cheap probe behind whatever it is busy with — a
 * multi-hundred-MB GLB cache write can hold it for seconds.
 *
 * Only answers false when OPFS says the entry is definitively absent:
 * `NotFoundError`, or `TypeMismatchError` (a file where the folder should
 * be). An id that isn't a legal entry name (empty, `.`/`..`, or containing a
 * path separator) can never have been written, so it's answered false up
 * front, without a lookup. Anything else — OPFS itself unavailable, a
 * `SecurityError`, a `TypeError` from the API — rejects, so a caller
 * deciding whether to delete user data can tell "gone" from "couldn't look".
 *
 * @param {string} storageId `<blob-uuid>.<ext>`
 * @return {Promise<boolean>}
 */
export async function doesUploadExistInOPFS(storageId) {
  const root = await navigator.storage.getDirectory()
  if (!isLegalUploadEntryName(storageId)) {
    return false
  }
  try {
    const folder = await root.getDirectoryHandle(storageId)
    await folder.getFileHandle(storageId)
    return true
  } catch (err) {
    if (err?.name === 'NotFoundError' || err?.name === 'TypeMismatchError') {
      return false
    }
    throw err
  }
}

/**
 * The first `maxBytes` of a local upload in OPFS, as text: for a reader that
 * needs only a file's start (cad.buildPart's part tree, in a STEP header;
 * model/cad/partStepHeader.js). Same layout and same main-thread reasoning
 * as {@link doesUploadExistInOPFS}; reads a slice of the File, so a big
 * model is never read whole.
 *
 * @param {string} storageId `<blob-uuid>.<ext>`
 * @param {number} maxBytes
 * @return {Promise<?string>} null when the upload isn't there; rejects when
 *   OPFS couldn't be asked
 */
export async function readUploadStartFromOPFS(storageId, maxBytes) {
  if (!isLegalUploadEntryName(storageId)) {
    return null
  }
  const root = await navigator.storage.getDirectory()
  try {
    const folder = await root.getDirectoryHandle(storageId)
    const file = await (await folder.getFileHandle(storageId)).getFile()
    return await file.slice(0, maxBytes).text()
  } catch (err) {
    if (err?.name === 'NotFoundError' || err?.name === 'TypeMismatchError') {
      return null
    }
    throw err
  }
}

/**
 * Delete a local upload from OPFS: the root-level `<storageId>` folder that
 * `OPFS.worker.js` `writeModelToOPFS` writes, and the file of the same name in
 * it (the layout {@link doesUploadExistInOPFS} probes). For an upload that
 * `record()` refused under the `meterLocalFiles` switch: the drop and the
 * Open dialog's pick write before the quota answers, and a refused one left
 * behind still opened by its `/v/local-only/` URL (bldrs-ai/ops#39).
 *
 * Not {@link deleteFileFromOPFS}: that walks the `<owner>/<repo>/<branch>`
 * layout of a cached GitHub model, which an upload doesn't have. On the main
 * thread for the reason the probe is: the async handle API works outside
 * workers, and a request to the shared worker would queue behind its writes.
 *
 * @param {string} storageId `<blob-uuid>.<ext>`
 * @return {Promise<boolean>} true if it was deleted, false if it wasn't
 *   there (or the id can't name an entry); rejects if OPFS couldn't be asked
 */
export async function deleteUploadFromOPFS(storageId) {
  if (!isLegalUploadEntryName(storageId)) {
    return false
  }
  await entryFree(storageId)
  const root = await navigator.storage.getDirectory()
  try {
    await root.removeEntry(storageId, {recursive: true})
    return true
  } catch (err) {
    if (err?.name === 'NotFoundError') {
      return false
    }
    throw err
  }
}


/**
 * @param {string} storageId
 * @return {boolean} whether it can name a root-level OPFS entry: a non-empty
 *   string, not `.`/`..`, with no path separator. One that can't was never
 *   written, and must not reach a lookup or a delete as a path.
 */
function isLegalUploadEntryName(storageId) {
  return typeof storageId === 'string' && storageId !== '' && storageId !== '.' &&
    storageId !== '..' && !/[/\\]/.test(storageId)
}


/**
 * Checks if OPFS is available on the browser
 * // TODO: [https://bugs.webkit.org/show_bug.cgi?id=251460].
 * And we should also enumerate what methods we use and check
 * they all exist, since opfs is marked as partial on many browsers
 *
 * @return {boolean}
 */
export async function checkOPFSAvailability() {
  if ('FileSystemDirectoryHandle' in window) {
    try {
      await navigator.storage.getDirectory()
      return true
    } catch (error) {
      // Expected for Non chromium browsers (Safari, FF, etc) in private browsing mode
      debug().error(`OPFS error: ${ error}`)
      return false
    }
  } else {
    return false
  }
}

/**
 *
 */
export function setUpGlobalDebugFunctions() {
  window.snapshotOPFS = snapshotOPFS
  window.clearOPFSCache = clearOPFSCache
}
