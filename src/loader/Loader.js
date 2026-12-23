import axios from 'axios'
import {Box3, BufferAttribute, Group, Mesh, Object3D, Vector3} from 'three'
import {DRACOLoader} from 'three/examples/jsm/loaders/DRACOLoader.js'
import {FBXLoader} from 'three/examples/jsm/loaders/FBXLoader.js'
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js'
import {NRRDLoader} from 'three/examples/jsm/loaders/NRRDLoader.js'
import {OBJLoader} from 'three/examples/jsm/loaders/OBJLoader.js'
import {PDBLoader} from 'three/examples/jsm/loaders/PDBLoader.js'
import {STLLoader} from 'three/examples/jsm/loaders/STLLoader.js'
import {USDLoader} from 'three/examples/jsm/loaders/USDLoader.js'
import {XYZLoader} from 'three/examples/jsm/loaders/XYZLoader.js'
import {MeshoptDecoder} from 'meshoptimizer/decoder'
import * as Filetype from '../Filetype'
import {
  deleteFileFromOPFS,
  doesFileExistInOPFS,
  doesUploadExistInOPFS,
  downloadModel,
  downloadToOPFS,
  getModelFromOPFS,
  readModelByPathFromOPFS,
  writeBase64Model,
} from '../OPFS/utils'
import {UploadNotInBrowserError} from '../OPFS/messages'
import {modelEntryKey} from '../OPFS/entryGate'
import {getEngineHost} from '../engine/EngineHost'
import {isSingleViewerOn} from '../utils/singleViewerMode'
import {engineName} from '../engine/Engine'
import {makeMeshModelManager} from '../engine/ShareIfcManager'
import {getInMemoryUpload} from './inMemoryUploads'
import {fileNameFromPath, uploadedDisplayFileName} from './uploadedFileName'
import {HTTP_NOT_FOUND} from '../net/http'
import {NotFoundError} from './notFoundError'
import {looksLikeLfsPointer} from '../net/github/lfs'
import {assertDefined} from '../utils/assert'
import {enablePageReloadApprovalCheck} from '../utils/event'
import debug from '../utils/debug'
import {navigateBaseOnModelPath, parseGitHubPath} from '../utils/location'
import {yieldForPaint} from '../utils/scheduling'
import {testUuid} from '../utils/strings'
import {decorateShareModel, inferModelCapabilities} from '../model/ShareModel'
import {addModelToRoot, onRoot} from '../model/loadEvents'
import {attachElementSubsets, attachInstanceMapSubsets, summariseElementIdAttribute} from '../model/elementSubsets'
import {
  attachGeometryExpressIds,
  attachOccurrencePaths,
  instanceMapFromGeometry,
  instanceMapFromTriangleIds,
} from '../model/IfcInstanceMap'
import {dereferenceAndProxyDownloadContents, gitHubFileCommit} from './urls'
import BLDLoader from './BLDLoader'
import {BldrsElementPropertiesReader} from './bldrsElementProperties'
import {BldrsFaceIdsReader} from '../engine/bldrsFaceIds'
import {BldrsSpatialTreeReader} from '../engine/bldrsSpatialTree'
import {ExtBldrsPropertiesPayload} from './ExtBldrsPropertiesPayload'
import {glbChunksHaveRenderableGeometry} from './glbArtifactHealth'
import {parseGlbJsonChunk} from './glbArtifactSize'
import {beginGlbArtifactLoad, publishGlbArtifact} from './glbArtifactPublish'
import {makeLoadContext} from './loadContext'
import {SOURCE_KIND_GITHUB, SOURCE_KIND_UPLOAD} from './loadProgress'
import {glbCacheKey} from './glbCacheKey'
import {activeArtifactSpec, glbCompressionModeFromExtensions, isGlbBatchedActive} from './glbCompress'
import {isBldrsGlbContainer, readGlbContainerHeader, readGlbContainerJsonPrefixes, unpackGlbContainer} from './glbContainer'
import {
  BLDRS_SOURCE_BYTES_EXTRAS_KEY, BLDRS_TITLE_EXTRAS_KEY, exportAndCacheGlb, validSourceBytes,
} from './glbExport'
import {glbInfo, glbVerbose, glbWarn} from '../utils/glbLog'
import glbToThree from './glb'
import {decodeGzipEnvelope} from './gzipEnvelope'
import {ZIP_MODEL_TYPES, unwrapHostedArchive} from './modelArchive'
import {ZipArchiveError, looksLikeZipBytes} from './zipArchive'
import {BldrsInstanceTablesReader} from '../model/bldrsInstanceTables'
import {
  APPLIED_COORDINATION_KEY,
  COORDINATION_OFFSET_KEY,
  validAppliedCoordination,
  validCoordinationOffset,
} from '../model/appliedCoordination'
import {EARTH_FRAME_KEY, validEarthFrame} from '../model/earthFrame'
import {hydrateBatchedModelFromInstancedGlb} from '../model/instancedGlbToBatchedModel'
import {SOURCE_HASH_KEY, validSourceHash} from '../model/sourceHash'
import {EvictedOpfsSourceError, isUnusableOpfsSource} from './opfsSourceHealth'
import {PART21_LOADER_TYPES, engineFormatOf} from '../engine/part21Formats'
import {reportEngineSourceBuffered, reportEngineSourceFallback, reportPreviewUnitsSkipped} from './reportLoadDiagnostics'
import {POLICY_BUFFERED_REASONS, SourceModeReason} from '../engine/sourcePolicy'
import {reportRendererLimits} from './reportRendererLimits'
import {reportOpfsDownloadFailed, reportOpfsNotCached, reportOpfsSourceEvicted} from './reportOpfsSourceCondition'
import {STORE_DETECT_PREFIX_BYTES, conwayStoreOpenRequirement} from '../engine/stepFormat'
import ShareIfcLoader, {isEngineWorkerLoad} from './ShareIfcLoader'
import {
  externalCacheKey,
  gitHubCacheKey,
  localCacheKey,
  uploadCacheKey,
} from './sourceCacheKey'
import adfToThree, {newAdfLoader} from './adf'
import nrrdToThree from './nrrd'
import objToThree from './obj'
import pdbToThree from './pdb'
import splatsToThree, {newSplatLoader} from './splats'
import stlToThree from './stl'
import xyzToThree from './xyz'
import {isFeatureEnabled} from '../FeatureFlags'
import {sha1Hex, sha1HexFromBlob} from '../utils/contentHash'
import {verifiedSourceSha} from '../utils/verifiedSourceSha'
import {markIfOutOfMemory} from '../utils/oom'
import {isAborted, raceLoadAbort, throwIfLoadAborted, unlessLoadAborted} from '../utils/loadAbort'


// Defer to the browser's idle period when supported, otherwise to the
// next macrotask. The GLB writer is the only caller today and the
// reason: it must not run inline with the post-parse return path
// (would block the first paint + hover-pick on the freshly-rendered
// model). With `requestIdleCallback`, the writer also yields to
// camera-controls and hover-pick events during the wait. The
// `setTimeout` fallback gives us a single deferred tick; per-phase
// yields inside the writer itself still need their own awaits.
//
// `timeout` cap on `requestIdleCallback` ensures the writer eventually
// runs even on a continuously-busy main thread (a user who rotates
// the camera nonstop). 5s is past the point where a returning visitor
// would notice "cache hasn't warmed yet."
const SCHEDULE_IDLE_TIMEOUT_MS = 5_000
const LFS_POINTER_PROBE_BYTES = 256


/**
 * @param {Function} fn
 */
function scheduleIdleWork(fn) {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(fn, {timeout: SCHEDULE_IDLE_TIMEOUT_MS})
    return
  }
  setTimeout(fn, 0)
}


/**
 * True when the engine that will parse this OPFS File can open it through
 * `OpenModelStream` (M1b), so we never allocate a full-source ArrayBuffer.
 *
 * Decided by the file's own FILE_SCHEMA, because neither `isIfc` nor the
 * suffix is evidence of the format and both are wrong in a different
 * direction:
 *
 *   - `isIfc` is true for STEP as well. On the main-thread engine a STEP
 *     store open always refuses, and a refused store open still reserves
 *     the model handle: it burned handle 0, and the buffered
 *     `OpenModelStreamed` retry parsed as handle 1 — misaddressing every
 *     Share call site that passes the scene-level id 0 (`CadView.jsx
 *     #loadModel` pins `model.modelID` to it), the GLB writer's
 *     spatial-tree and element-properties captures among them (#1776).
 *   - A suffix test is wrong the other way: `findLoader` takes
 *     `loader.type` from the filename, so an IFC payload named `.step`
 *     would be denied the windowed parse and buffer its whole source.
 *
 * The question is answered by conway itself (`stepFormat.js
 * #conwayStoreOpenRequirement`): its detector over the same 64 KiB prefix
 * `fromStore` will read, and its table of what each format's store open
 * needs of the store (conway#757). IFC takes any store. The AP214 family
 * (STEP) needs one that reads synchronously, because AP214's extraction
 * reads records synchronously and faults its windows in. One predicate for
 * both formats, with the format difference as data:
 *
 *   - an ENGINE SESSION's worker reads through stores that both read
 *     synchronously (`engine/engineSources.js`: the OPFS sync access handle,
 *     and FileReaderSync for its Blob store), so it takes either. In the
 *     in-process fallback a STEP store open is refused
 *     (STORE_NOT_SYNCHRONOUS) and buffers — inside that session's own
 *     IfcAPI, so the burned handle is the session's and misaddresses
 *     nothing;
 *   - the viewer's MAIN-THREAD engine reads the File through a Blob store,
 *     which cannot read synchronously, so it takes `'any'` only and a STEP
 *     buffers, exactly as before.
 *
 * A truncated or malformed part-21 file conway cannot detect buffers rather
 * than gambling.
 *
 * @param {object} viewer
 * @param {string} loaderType resolved format tag, i.e. `loader.type`
 * @param {Blob} file the source handle, sniffed for its part-21 header
 * @param {object|null} root the load's root (`ctx.root`): what decides,
 *   with the route, whether the parse streams in a worker
 *   (ShareIfcLoader.js#isEngineWorkerLoad), so the two answers can't drift
 * @return {Promise<boolean>}
 */
export async function canOpenFromStore(viewer, loaderType, file, root) {
  if (!PART21_LOADER_TYPES.has(loaderType) || isFeatureEnabled('disableStreamOpen')) {
    return false
  }
  // The viewer's engine answers for the engine the load will get: the
  // windowed store open is a Conway call both engines have or lack together,
  // since a worker runs the page's own conway build. With one viewer for the
  // page the viewer has no engine (Containers/viewer.js#initViewer, slice
  // 2d), and the host answers for the same build. Only then: a viewer per
  // open always has its idle engine, and one without is a degenerate viewer,
  // which buffers as it always did.
  const viewerEngine = viewer?.IFC?.engine ?? null
  const opensStream = viewerEngine ?
    viewerEngine.capabilities?.openStream === true :
    isSingleViewerOn() && getEngineHost().opensStream()
  if (!opensStream) {
    return false
  }
  if (file === null || file === undefined || typeof file.slice !== 'function') {
    return false
  }
  try {
    // Raw bytes, not decoded text: conway's parser reads bytes, so handing it
    // the prefix untouched removes the last place our answer could differ
    // from its — a multi-byte sequence cut at the slice boundary decodes to a
    // replacement character, which is a different byte than the one it sees.
    const head = await file.slice(0, STORE_DETECT_PREFIX_BYTES).arrayBuffer()
    const requirement = conwayStoreOpenRequirement(new Uint8Array(head))
    if (requirement === 'any') {
      return true
    }
    return requirement === 'synchronous' && isEngineWorkerLoad(loaderType, root ?? null)
  } catch (e) {
    debug().warn('Loader#canOpenFromStore: header sniff failed; buffering:', e)
    return false
  }
}


/**
 * The source kind of a load that never reached the OPFS path, which is where
 * `kindLabel` is set: an in-memory upload, or a direct fetch (OPFS off, or
 * fallen back from). Categories only, so nothing here can name the file.
 *
 * @param {string} path
 * @param {boolean} isInMemory
 * @param {boolean} isLocallyHosted
 * @return {string} 'upload' | 'local' | 'github' | 'external'
 */
function fallbackSourceKind(path, isInMemory, isLocallyHosted) {
  if (isInMemory || path.startsWith('blob:')) {
    return 'upload'
  }
  if (isLocallyHosted) {
    return 'local'
  }
  try {
    return new URL(path).host === 'github.com' ? 'github' : 'external'
  } catch {
    return 'external'
  }
}


/**
 * The GA diagnostics of a load that succeeded (reportLoadDiagnostics.js,
 * Share#2106 follow-ups): preview units its loader skipped
 * (`model.previewUnitsSkipped`, ShareIfcLoader#parse), and how an
 * engine-worker source opened, from the worker's done summary:
 * - the source policy's buffered open fell back to windowed for memory
 *   (`sourceMode.reason` `bufferedFailed`, engine/sourcePolicy.js):
 *   `engine_source_fallback`;
 * - buffered because it could not window (no `Engine source I/O` line,
 *   engineModelLoad.js#sourceIoLine, and not a buffered open the policy
 *   chose over a store): `engine_source_buffered`.
 * At most one of the two per load.
 *
 * @param {object} model the parsed model
 * @param {object} context
 * @param {string} context.format
 * @param {string} context.kind
 * @param {string} context.bufferedReason
 * @param {number} context.sourceBytes size of the source, captured before the
 *   open could transfer it away
 */
function reportLoadDiagnostics(model, {format, kind, bufferedReason, sourceBytes}) {
  reportPreviewUnitsSkipped({format, kind, skipped: model?.previewUnitsSkipped})
  // Only for an engine that runs the source policy (engine/sourcePolicy.js):
  // the page's engine has none, so it has nothing to report a fallback from,
  // and its loads report as they always did (nothing).
  const summary = model?.engine?.summary
  if (model?.engine?.capabilities?.sourcePolicy === true && summary) {
    const {source, sourceMode} = summary
    if (sourceMode?.reason === SourceModeReason.BUFFERED_FAILED) {
      reportEngineSourceFallback({
        format: sourceMode.format, storeKind: sourceMode.storeKind, failure: sourceMode.failure,
        sizeBytes: sourceMode.bytes,
      })
    } else if (POLICY_BUFFERED_REASONS.includes(sourceMode?.reason)) {
      // The policy's default: nothing degraded to report.
    } else if (!source || source.kind === 'resident') {
      reportEngineSourceBuffered({reason: bufferedReason, sizeBytes: sourceBytes})
    }
  }
}


/**
 * Bytes for the Git LFS pointer sniff. A live File/Blob was already
 * probed via its first 256 bytes before being passed through as
 * `modelData`; don't treat the handle itself as a pointer.
 *
 * @param {ArrayBuffer|Uint8Array|Blob|string|null|undefined} data
 * @return {ArrayBuffer|Uint8Array|string|null|undefined}
 */
function probeLfsBytes(data) {
  if (data !== null && data !== undefined &&
      typeof data.size === 'number' && typeof data.slice === 'function' &&
      !(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data) &&
      typeof data !== 'string') {
    return null
  }
  return data
}


/**
 * Load a model (design/tracks/open-t200/layering.md §4.3): what to open, and
 * the load's context. Everything the load adds to a scene goes under
 * `ctx.root`, every per-model field it writes goes through `ctx.state` (the
 * OPFS file it read, the GLB artifact, the cache write in flight, its
 * report), and the page's environment comes in as `ctx.env`: the loader
 * imports no store and no recents ledger (open-t200 slice 3a, which flipped
 * the signature from its positional arguments).
 *
 * The abort contract (open-205 #2011 step A; utils/loadAbort.js): with
 * `ctx.signal` given up the load rejects with a LoadAbortedError at its next
 * await: the download and OPFS waits are raced against it (the OPFS worker's
 * request runs on, its result dropped), the parse is handed it (an engine
 * worker is terminated), and nothing after the parse runs, the GLB cache
 * writer included. Its progress and its `opfsFile` go quiet at the abort, and
 * its state writer drops what it writes once the run is not current, so work
 * that could not be stopped never writes into the next model's report or
 * state. Without a signal the load is exactly as before.
 *
 * @param {object} source what to open (loadContext.js#LoadSource): `url`,
 *   `accessToken`, and `isUploadedRoute`, true only when the ROUTE says this
 *   is an upload (a `/share/v/local-only/` URL): it gates the "upload isn't in
 *   this browser" reclassification below. `testUuid(url)` can't stand in for
 *   it: a hosted `/v/p/<uuid>.ifc` reaches here as the very same URL string as
 *   `/v/local-only/<uuid>.ifc` (codex review on #1956).
 * @param {object} [ctx] the load context (loadContext.js#makeLoadContext):
 *   `signal`; `report`, which every report line and, unless
 *   `hooks.onProgress` takes them, every progress event of the load goes to;
 *   `engine`, the port an IFC/STEP parse acquires its lease through;
 *   `root`; `state`; `env`; `hooks.onIndexed` (open-205 #2029: the model at
 *   its index while a Conway parse still streams, `ShareIfcLoader#parse`) and
 *   `hooks.onFirstMesh` (#2043); `viewer`. A nested load (a `.bld` object) is
 *   given its parent's `ctx.child`
 * @return {object} The model or undefined
 */
export async function load(source, ctx = makeLoadContext()) {
  let path = source?.url
  const accessToken = source?.accessToken ?? ''
  const isUploadedRoute = source?.isUploadedRoute === true
  assertDefined(path, ctx)
  const {signal, report, viewer} = ctx
  const isOpfsAvailable = ctx.env.isOpfsAvailable
  // Each is the identity without a signal (utils/loadAbort.js). The OPFS
  // file the model was read from is per-model state (its session's).
  const onProgress = unlessLoadAborted(ctx.hooks.onProgress ?? ((progress) => report?.progress(progress)), signal)
  const setOpfsFile = unlessLoadAborted((file) => ctx.state.set({opfsFile: file}), signal)
  const untilAborted = (work) => raceLoadAbort(work, signal)
  // HACK: pathArg can be a URL or a string
  if (path instanceof URL) {
    path = path.toString()
  }

  // Whatever the previous run left behind is not this load's artifact.
  // Cleared before anything can fail or return early, so the Export section
  // can never offer a download of the model the user just navigated away
  // from; the writer or the cache reader sets it again for THIS load, through
  // this load's state writer, which drops it once the run is not current
  // (glbArtifactPublish.js). A nested load's state writer drops everything
  // (loadContext.js#child): it must not clear the slot its PARENT load owns,
  // and its own artifact (one object of a .bld assembly) is not the model the
  // Export section offers, while both halves of the cache stay warm for it.
  beginGlbArtifactLoad(ctx.state)

  // TODO(pablo): we should pass in the routeResult instead of the path
  // Test for uploaded first
  // The route's own answer is routes/localOnly.ts isLocalOnlyPath (#1959)
  const isUploadedFile = testUuid(path)
  // Human-readable source filename for root-label composition (#1595,
  // "Scene (ISS_stationary.glb)"). For uploads the route carries only
  // the storage UUID, so resolve the original filename from the
  // recent-files entry the drop handler recorded — and capture it
  // BEFORE the blob-path rewrite below discards the UUID. For URL
  // loads (GitHub, external, locally hosted) the trailing path
  // segment is the filename.
  const sourceFileName = isUploadedFile ? uploadedDisplayFileName(path, ctx.env.recents) : fileNameFromPath(path)
  // The OPFS entry name for an upload — the same final path segment
  // `constructUploadedBlobPath` keeps and `getModelFromOPFS` reads by. Kept
  // so a failed read can ask OPFS directly whether the entry exists.
  const uploadStorageId = isUploadedFile ? path.split('/').pop() : null
  // A local file opened in a browser without OPFS is held in this page's
  // memory under its `/v/local-only/` id (`inMemoryUploads.js`, #1906); there is no
  // blob URL to fetch, since the opener never minted one. Looked up before
  // the blob-path rewrite below discards the id. Consulted with OPFS too: an
  // upload whose OPFS store failed (a write that came up short, #2042) is
  // held here instead, and its fresh in-memory id names no OPFS entry.
  // Or the caller holds the model itself (`source.file`): an app's live
  // model (Components/Apps/appModels.js), whose `url` is only its identity
  // and names nothing to fetch. Read the same way, and for the same reason
  // never cached: the bytes change under one address.
  const inMemoryFile = source?.file ?? (isUploadedFile ?
    getInMemoryUpload(fileNameFromPath(path)) :
    undefined)
  if (isUploadedFile) {
    path = constructUploadedBlobPath(path)
    debug().log('Loader#load: file uploaded, blob path:', path)
    enablePageReloadApprovalCheck()
  }

  // All of this is to get a path
  let derefPath
  let shaHash
  let isCacheHit
  let isBase64
  // Should be true of all locally hosted files, e.g. /index.ifc.  Uploads will have "blob:" prefix
  const isLocallyHostedFile = !path.startsWith('blob:') && !path.startsWith('http')
  debug().log(`Loader#load: isLocallyHostedFile:${isLocallyHostedFile} if path has leading slash:`, path)
  if (inMemoryFile !== undefined) {
    debug().log('Loader#load: reading in-memory upload:', path)
  } else if (!isOpfsAvailable) {
    debug().log('Loader#load: download1:', path, accessToken, isOpfsAvailable)
    if (isLocallyHostedFile) {
      derefPath = path
      shaHash = ''
      isCacheHit = false
    } else {
      [derefPath, shaHash, isCacheHit, isBase64] =
        await untilAborted(dereferenceAndProxyDownloadContents(path, accessToken, isOpfsAvailable))
    }
  } else if (isLocallyHostedFile) {
    debug().log('Loader#load: locally hosted file')
    shaHash = ''
  } else {
    debug().log('Loader#load: download2', path, accessToken, isOpfsAvailable);
    // For logged in, you'll get a sha hash back.  otherwise null/undef
    [derefPath, shaHash, isCacheHit, isBase64] =
      await untilAborted(dereferenceAndProxyDownloadContents(path, accessToken, isOpfsAvailable))
    debug().log('Loader#load: download2 DEREFERENCE', derefPath)
  }

  // Find loader can do a head download for content typecheck, but full download is delayed
  // GLB skip path below may swap these to the GLB loader tuple.
  let [loader, isLoaderAsync, isFormatText, isIfc, fixupCb] = await untilAborted(findLoader(path, viewer))
  debug().log(
    `Loader#load: loader=${loader.constructor.name} isLoaderAsync=${isLoaderAsync} isFormatText=${isFormatText} path=${path}`)

  if (loader === undefined) {
    throw new Error(`Unknown filetype for: ${path}`)
  }

  let modelData
  // The OPFS condition (eviction, failed download) this load fell back from,
  // reported to Sentry only once the direct fetch has succeeded: a load that
  // fails outright is CadView's captureException, and a second event for it
  // would double the volume (reportOpfsSourceCondition.js).
  let opfsFallbackCondition = null
  // Set when the OPFS download was served uncached (no move(); utils.js#downloadToOPFS
  // marks the File). Held like opfsFallbackCondition and reported with it.
  let opfsNotCachedKind = null
  // Source kind and why an engine-worker source would be buffered, for the
  // GA diagnostics reported with the OPFS conditions below
  // (reportLoadDiagnostics.js). Kind stays null until the OPFS path names it.
  let sourceKind = null
  // The OPFS path prefix the source is staged at (OPFS/entryGate.js#modelEntryKey),
  // handed to the parse as its lease's entry hint: the engine host's entry gate
  // matches a lease still opening on it (layering.md §4.7). Null for an upload
  // and anything not staged, which the gate then treats as any entry.
  let opfsEntryHint = null
  let bufferedReason = 'unknown'
  if (inMemoryFile !== undefined) {
    bufferedReason = 'in-memory'
  } else if (!isOpfsAvailable) {
    bufferedReason = 'opfs-unavailable'
  }
  // GLB export context: captured after the source file is in hand if the
  // `glb` feature is on and the source is IFC. Carries the cacheKeyArgs
  // (source-kind namespace + sourceHash) the post-parse writer will use.
  // Stays null when the GLB cache skip-path fires (file is already a GLB).
  let glbExportContext = null
  // Set when we swap the IFC source with a cached GLB. Drives post-parse
  // diagnostics so the user can see what the GLTF parser produced.
  let cameFromGlbCache = false
  // On a hit, the hash the artifact was found under: the SOURCE's, so a
  // hit's model is stamped with the same one a miss's is (model/sourceHash.js).
  let cachedSourceHash = null
  // On a hit, the SOURCE's size as the writer stamped it into the artifact
  // (BLDRS_SOURCE_BYTES_EXTRAS_KEY), or null for an artifact that predates
  // the stamp. The bytes this load parses are the artifact's, so this is the
  // only source size a hit has.
  let cachedSourceBytes = null
  // On a hit, when the artifact was saved: its OPFS file's lastModified, for
  // the report's Source line (loadProgress.js#sourceLine, #2550).
  let cachedArtifactSavedAt
  // Not for a hosted `.ifczip`: every handle the cache path keeps is the
  // source file, which here is the zip — `engine.spill` would back
  // conway's later reads of the IFC with it. It still opens, uncached. An
  // UPLOADED `.ifczip` is stored as the `.ifc` inside it and caches as one.
  const wantGlb = isFeatureEnabled('glb') && isIfc && !ARCHIVE_LOADER_TYPES.has(loader.type)
  if (wantGlb) {
    glbVerbose('feature enabled')
  }

  if (isOpfsAvailable && inMemoryFile === undefined) {
    // OPFS is a CACHE, not a hard dependency. Any failure inside this block
    // — Safari's `InvalidStateError` on `createSyncAccessHandle`, a corrupt
    // entry from a previous failed session, a missing rename target, etc. —
    // should fall through to the direct-fetch path so the user still gets
    // their model. The cost is one cache miss this load; the next load will
    // try OPFS again from scratch.
    try {
      onProgress('Preparing file download...')
      let file
      // Per-source-kind cache-key context. Built eagerly for GitHub (we have
      // the upstream sha before download) and lazily for everything else
      // (we hash the bytes after they're in OPFS).
      let cacheKeyArgs = null
      let kindLabel = null
      // Identifies the OPFS entry this load reads, so a poisoned one
      // (see the Git LFS pointer check after the read) can be evicted.
      // Only set for GitHub sources — the only kind whose bytes can be
      // an LFS pointer.
      let opfsEntryKey = null
      // Removes this load's OPFS source entry, for the kinds a re-fetch can
      // repair: GitHub, hosted/external URLs, locally hosted paths. Stays null
      // for uploads, whose OPFS entry is the only copy there is.
      let evictOpfsSource = null

      if (isUploadedFile) {
        kindLabel = 'upload'
        debug().log('Loader#load: getModelFromOPFS for upload:', path)
        file = await untilAborted(getModelFromOPFS('BldrsLocalStorage', 'V1', 'Projects', path))
      } else if (isLocallyHostedFile) {
        kindLabel = 'local'
        debug().log('Loader#load: local file:', path)
        evictOpfsSource = () => deleteFileFromOPFS(path, 'bldrs-ai', 'BldrsLocalStorage', 'V1', 'Projects')
        opfsEntryHint = modelEntryKey('BldrsLocalStorage', 'V1', 'Projects', path)
        file = await untilAborted(downloadToOPFS(
          path,
          path,
          'bldrs-ai',
          'BldrsLocalStorage',
          'V1',
          'Projects',
          onProgress))
      } else {
        let pathUrl
        try {
          pathUrl = new URL(path)
        } catch (e) {
          throw new Error(`Invalid URL path.  Cannot load resource: ${e}, path for URL: ${path}`)
        }
        if (pathUrl.host === 'github.com') {
          kindLabel = 'github'
          // TODO: path was gitpath originally
          const {owner, repo, branch, filePath} = parseGitHubPath(pathUrl.pathname)

          // if we got a cache hit and the file doesn't exist in OPFS, query with no cache
          if (isCacheHit && !(await doesFileExistInOPFS(filePath, shaHash, owner, repo, branch))) {
            [derefPath, shaHash, isCacheHit, isBase64] =
              await untilAborted(dereferenceAndProxyDownloadContents(path, accessToken, isOpfsAvailable, false))
          }
          // Captured after the re-dereference above, which can replace
          // shaHash — the key must match the one the OPFS lookup uses.
          opfsEntryKey = {filePath, shaHash, owner, repo, branch}
          evictOpfsSource = () => deleteFileFromOPFS(filePath, shaHash, owner, repo, branch)
          opfsEntryHint = modelEntryKey(owner, repo, branch, filePath)
          // Asked now, beside the GLB lookup, and awaited only if the source
          // has to be stored: the OPFS worker names the entry by it. The same
          // kept request as useGithubLastModified's, so a cache hit costs
          // nothing extra (urls.js#gitHubFileCommit).
          const commitAsk = gitHubFileCommit(owner, repo, branch, filePath, accessToken)

          // GitHub gives us a stable upstream sha *before* we download — so
          // the GLB cache lookup can happen pre-download (fastest hit path).
          if (wantGlb && shaHash) {
            cacheKeyArgs = gitHubCacheKey({owner, repo, branch, filePath, shaHash})
            glbVerbose(
              `reader: cache lookup github key=${cacheKeyArgs.ns1}/${cacheKeyArgs.ns2}/${cacheKeyArgs.ns3}/` +
            `${cacheKeyArgs.sourcePath} sha=${cacheKeyArgs.sourceHash}`)
            glbVerbose('reader: cacheKeyArgs =', cacheKeyArgs)
            const hit = await tryLoadCachedGlb(cacheKeyArgs, ctx.state, kindLabel)
            if (hit) {
              const glbFile = hit.file
              glbInfo(
                `reader: github cache HIT (${glbFile.size}B); swapping to GLB loader for: ${filePath}`)
              ;[loader, isLoaderAsync, isFormatText, isIfc, fixupCb] = swapToGlbLoader(viewer)
              file = glbFile
              cameFromGlbCache = true
              cachedSourceHash = cacheKeyArgs.sourceHash
              cachedSourceBytes = hit.sourceBytes
              cachedArtifactSavedAt = glbFile.lastModified
            } else {
              glbInfo('reader: github cache MISS, will export after parse:', filePath)
            }
          }

          if (!file) {
            if (isBase64) {
              file = await untilAborted(
                writeBase64Model(derefPath, shaHash, filePath, await untilAborted(commitAsk), owner, repo, branch, setOpfsFile))
            } else {
              debug().log(`Loader#load: downloadModel with owner, repo, branch, filePath:`, owner, repo, branch, filePath)
              file = await untilAborted(downloadModel(
                derefPath,
                shaHash,
                filePath,
                await untilAborted(commitAsk),
                owner,
                repo,
                branch,
                setOpfsFile,
                onProgress,
                (lastModifiedGithub) => {
                  const sharePath = navigateBaseOnModelPath(owner, repo, branch, `/${filePath}`)
                  ctx.env.recents?.updateLastModified(sharePath, lastModifiedGithub)
                }))
            }
          }
        } else {
          kindLabel = 'external'
          const opfsFilename = pathUrl.pathname
          // Same key downloadToOPFS stores under: `<file>.<host>` in
          // BldrsLocalStorage/V1/Projects.
          evictOpfsSource = () =>
            deleteFileFromOPFS(opfsFilename, pathUrl.host, 'BldrsLocalStorage', 'V1', 'Projects')
          opfsEntryHint = modelEntryKey('BldrsLocalStorage', 'V1', 'Projects', opfsFilename)
          debug().log(`Loader#load: downloadToOPFS with opfsFilename:`, opfsFilename)
          file = await untilAborted(downloadToOPFS(
            path,
            opfsFilename,
            pathUrl.host,
            'BldrsLocalStorage',
            'V1',
            'Projects',
            onProgress))
        }
      }

      // No source kind's cache key says the bytes are complete. GitHub's is
      // the upstream sha plus the entry's existence. Hosted and external
      // URLs key on the host, which never changes. So an entry left empty or
      // truncated (by an interrupted download, or a short write from an older
      // build; OPFS.worker.js#downloadModelToOPFS) would be served on every
      // load: Conway reports `OpenModel returned -1: empty file` for 0 bytes,
      // or every tail ref "not in the index" for a part-21 prefix. One check
      // for every kind that can re-fetch (opfsSourceHealth.js). Skipped on a
      // GLB cache hit, where `file` is the artifact, not the source.
      if (evictOpfsSource !== null && !cameFromGlbCache &&
          await isUnusableOpfsSource(file, loader.type)) {
        debug().warn(
          `Loader#load: ${kindLabel} OPFS source is empty or truncated; evicting and re-fetching`)
        try {
          await evictOpfsSource()
        } catch (evictError) {
          debug().warn('Loader#load: could not evict truncated source:', evictError)
        }
        setOpfsFile(null)
        report?.line(
          'Source: cached copy was truncated — evicted, re-fetching from network')
        // The catch below takes it to the direct fetch; the next load stores
        // a fresh entry.
        throw new EvictedOpfsSourceError(kindLabel)
      }
      opfsNotCachedKind = file?.opfsNotCachedKind ?? null
      debug().log('Loader#load: File from OPFS:', file)
      setOpfsFile(file)

      // Byte-source line for the load report: were the bytes served
      // from OPFS or fetched? Reported only for the kinds where
      // hit-ness is actually known here: uploads live in OPFS by
      // construction, and for GitHub the isCacheHit + doesFileExistInOPFS
      // combination above guarantees downloadModel resolved from OPFS
      // without a fetch when isCacheHit survived. downloadToOPFS
      // (local/external kinds) decides hit/miss inside the worker and
      // doesn't surface it — no line rather than a guess. A GLB cache hit
      // rewrites the line with the artifact's size once modelInfo reports
      // it (loadProgress.js#sourceLine; the words never name OPFS, #2508).
      //
      // `cachedAt` is when the copy read was saved: its OPFS file's
      // lastModified, which the browser keeps for every entry, so entries
      // written before #2550 have one too. Not a GitHub GLB hit's `file`,
      // which is the artifact: its date reaches the line through modelInfo.
      const cachedAt = cameFromGlbCache ? undefined : file?.lastModified
      if (isUploadedFile) {
        report?.source({kind: SOURCE_KIND_UPLOAD, cachedAt})
      } else if (kindLabel === 'github') {
        report?.source({kind: SOURCE_KIND_GITHUB, isCacheHit, cachedAt: isCacheHit ? cachedAt : undefined})
      }

      // Disk handle of the *source* (IFC/STEP), captured before any GLB
      // swap. Spill pages this File; the hash/parse ArrayBuffer is a
      // separate JS copy. An OPFS File pins nothing.
      const opfsSourceFile = file
      sourceKind = kindLabel

      // One sniff, two decisions: whether to hash the File in slices
      // instead of buffering it (below) and whether to hand conway the
      // File itself rather than an ArrayBuffer (further below). Computed
      // from the SOURCE handle, before any GLB cache hit can swap `file`
      // for the artifact; the second call site additionally guards on
      // `cameFromGlbCache` so a hit never takes the store path.
      const canStreamOpen = await canOpenFromStore(viewer, loader.type, opfsSourceFile, ctx.root)
      bufferedReason = canStreamOpen ? 'store-open-refused' : 'not-store-openable'

      // Non-GitHub sources have no upstream sha. Hash the parse buffer
      // itself so we do not materialise the file twice (once for SHA-1,
      // once for Conway) — ~860 MB on PSB. sha1Hex only reads; it does
      // not copy. Store-backed opens fingerprint the File in native
      // per-slice SHA-1s (not a JS SHA-1 of the whole object). A GLB
      // cache hit still replaces modelData with the artifact.
      //
      // Self-contained try/catch: if the hash or cache lookup fails (e.g.
      // `window.crypto.subtle` absent in some jsdom test envs, OPFS sync-
      // handle hiccup partway through the lookup), we must NOT lose the
      // file we already downloaded. Falling through to the outer catch
      // would discard `file` and force an axios refetch, which then fails
      // under tests that don't mock the outbound URL. The user-visible
      // behavior on this failure path is "cache miss" — exactly what we'd
      // do anyway if the lookup returned null.
      if (wantGlb && !cacheKeyArgs && file) {
        try {
          // M1b: when Conway can parse from the OPFS File store, hash
          // the File in slices and skip the full-source ArrayBuffer —
          // ~860 MB on PSB. Older engines fall through to buffering.
          if (canStreamOpen) {
            onProgress('Hashing model...')
          } else {
            onProgress('Buffering model bytes...')
            modelData = await file.arrayBuffer()
          }
          const contentSha = modelData !== undefined ?
            await sha1Hex(modelData) :
            // Streaming opens only: `file` is the OPFS entry itself, whose
            // size+lastModified identify it, so a reopen of an unchanged
            // entry reuses the recorded digest and never reads the source
            // (Share#2101). The buffered branch already holds the bytes.
            await verifiedSourceSha(kindLabel, path, file, sha1HexFromBlob)
          cacheKeyArgs = buildNonGitHubCacheArgs(kindLabel, path, contentSha)
          if (cacheKeyArgs) {
            glbVerbose(
              `reader: cache lookup ${kindLabel} key=${cacheKeyArgs.ns1}/${cacheKeyArgs.ns2}/${cacheKeyArgs.ns3}/` +
            `${cacheKeyArgs.sourcePath} sha=${contentSha}`)
            glbVerbose('reader: cacheKeyArgs =', cacheKeyArgs)
            const hit = await tryLoadCachedGlb(cacheKeyArgs, ctx.state, kindLabel)
            if (hit) {
              const glbFile = hit.file
              glbInfo(
                `reader: ${kindLabel} cache HIT (${glbFile.size}B); swapping to GLB loader`)
              ;[loader, isLoaderAsync, isFormatText, isIfc, fixupCb] = swapToGlbLoader(viewer)
              file = glbFile
              cameFromGlbCache = true
              cachedSourceHash = cacheKeyArgs.sourceHash
              cachedSourceBytes = hit.sourceBytes
              cachedArtifactSavedAt = glbFile.lastModified
              // Its own stage, so reading the artifact out of OPFS isn't
              // counted as hashing the source (Share#2101).
              onProgress('Reading model data...')
              modelData = await glbFile.arrayBuffer()
            } else {
              glbInfo(`reader: ${kindLabel} cache MISS, will export after parse`)
            }
          }
        } catch (cacheLookupError) {
          // A cache miss is a fallback; a load given up is not.
          throwIfLoadAborted(signal)
          glbInfo(
            `reader: ${kindLabel} cache lookup failed; treating as MISS and continuing:`,
            cacheLookupError)
          cacheKeyArgs = null
        }
      }

      if (wantGlb && isIfc && cacheKeyArgs) {
        // Spill pages from the OPFS source handle captured before any
        // GLB swap — never a cache-hit artifact.
        glbExportContext = {kindLabel, cacheKeyArgs, sourceFile: opfsSourceFile}
      }

      if (modelData === undefined && canStreamOpen && !cameFromGlbCache) {
        const head = await file.slice(0, LFS_POINTER_PROBE_BYTES).arrayBuffer()
        if (looksLikeLfsPointer(head)) {
          modelData = head
        } else {
          modelData = file
        }
      }
      if (modelData === undefined) {
        onProgress('Buffering model bytes...')
        modelData = await file.arrayBuffer()
      }
      if (opfsEntryKey !== null && looksLikeLfsPointer(probeLfsBytes(modelData))) {
        // A cache entry written before the Git LFS redirect landed
        // holds the ~130-byte pointer instead of the model, and its key
        // (pointer-blob sha + owner/repo/branch/path) is exactly the
        // key this load computes — so it would be served forever, and
        // the pointer guard further down would keep telling the user to
        // use the URL they already used. Evict it and fall through to
        // the direct fetch below, which resolves through
        // media.githubusercontent.com. Eviction is best-effort: a
        // failure only costs a re-download next time.
        //
        // Scoped to GitHub sources (the only kind that sets
        // opfsEntryKey) because they're the only ones a re-fetch can
        // repair. A pointer from anywhere else — an upload, a local
        // file — falls through to the guard below, which explains the
        // problem instead of silently re-downloading something that
        // would fail the same way.
        debug().warn(
          'Loader#load: OPFS entry holds a Git LFS pointer, not the model; ' +
          'evicting and re-fetching')
        try {
          await deleteFileFromOPFS(
            opfsEntryKey.filePath, opfsEntryKey.shaHash,
            opfsEntryKey.owner, opfsEntryKey.repo, opfsEntryKey.branch)
        } catch (evictError) {
          debug().warn('Loader#load: could not evict stale LFS pointer entry:', evictError)
        }
        // Falls through to the direct-fetch block below. Two lines above
        // already told a different story — undo both: the store's
        // opfsFile still points at the (now deleted) pointer entry, so a
        // later "Save" would write the 130-byte pointer instead of the
        // rendered model, and the report's Source line claims a cache
        // hit for bytes that are about to come from the network.
        setOpfsFile(null)
        report?.line(
          'Source: cached copy was a stale Git LFS pointer — evicted, re-fetching from network')
        modelData = undefined
        glbExportContext = null
        cameFromGlbCache = false
        cachedSourceHash = null
      } else if (isFormatText) {
        onProgress('Decoding model data...')
        const decoder = new TextDecoder('utf-8')
        modelData = decoder.decode(modelData)
        debug().log('Loader#load: modelData from OPFS (decoded):', modelData)
      }
    } catch (opfsError) {
      // Given up while in the OPFS path: not an OPFS failure, and never a
      // reason to fetch the model a second time (open-205 #2011 step A).
      throwIfLoadAborted(signal)
      // Uploaded files (drag-drop, file picker) only exist in OPFS — there
      // is no remote URL to fall back to. Re-throw so the user sees the
      // error rather than a misleading "fall-through succeeded" outcome.
      //
      // The common way to get here is a `/v/local-only/<id>` URL opened in a
      // browser that never held the upload: a link pasted from another
      // machine, or one that outlived a storage clear (#1955). The worker
      // reports that as a bare `Folder <id> not found` string. Rather than
      // string-match it, ask OPFS directly; only a definitive "absent"
      // becomes the typed error CadView explains to the user. A probe that
      // says present, or that itself throws (couldn't look), leaves the
      // original error in place so real OPFS defects still surface.
      //
      // Only for routes that ARE uploads (`isUploadedRoute`). `isUploadedFile`
      // is a UUID-in-the-path heuristic that also matches a hosted model
      // named `<uuid>.ifc`; for that misclassification the OPFS entry is
      // absent too, and the friendly, Sentry-silent alert would hide it.
      if (isUploadedFile && isUploadedRoute) {
        let isAbsent = false
        try {
          isAbsent = (await doesUploadExistInOPFS(uploadStorageId)) === false
        } catch (probeError) {
          debug().warn('Loader#load: could not probe OPFS for upload:', probeError)
        }
        if (isAbsent) {
          throw new UploadNotInBrowserError(uploadStorageId)
        }
      }
      if (isUploadedFile) {
        throw opfsError
      }
      // Bad-input errors (unparseable URL, unknown GitHub repo shape) are
      // not transient OPFS issues — falling back to axiosDownload would just
      // produce a less informative "Failed to fetch model data". Surface the
      // original error.
      if (opfsError?.message?.startsWith('Invalid URL path')) {
        throw opfsError
      }
      if (opfsError instanceof EvictedOpfsSourceError) {
        opfsFallbackCondition = {evictedKind: opfsError.kindLabel}
      } else if (opfsError?.opfsCondition) {
        opfsFallbackCondition = {
          kind: opfsError.opfsKind,
          condition: opfsError.opfsCondition,
          status: opfsError.opfsStatus,
        }
      }
      if (!(opfsError instanceof EvictedOpfsSourceError)) {
        // The text is withheld from the Sentry breadcrumb by its prefix
        // (sentryRedaction.js OPFS_FALLBACK_LINE): the worker's messages can
        // name the cache key or file path.
        debug().warn(
          `Loader#load: OPFS path failed (${opfsError?.message || opfsError}); ` +
        'falling back to direct fetch. ' +
        'The OPFS cache is treated as best-effort — corrupt or browser- ' +
        'rejected entries (Safari InvalidStateError, leaked sync handles, ' +
        'half-written files from previous sessions) should not block load.')
      }
      // A GLB writer-side artifact context only makes sense for a load that
      // actually came through the OPFS path. Drop it on fallback so we don't
      // try to associate the freshly-fetched bytes with the failed cache key.
      glbExportContext = null
      cameFromGlbCache = false
      cachedSourceHash = null
      bufferedReason = 'opfs-failed'
      // modelData stays undefined — falls through to the direct-fetch block
      // below, same as when `isOpfsAvailable` was false to begin with.
    }
  }

  if (inMemoryFile !== undefined) {
    // Same shapes `axiosDownload` returns for its `text` / `arraybuffer`
    // response types, which is what the rest of this function expects.
    onProgress('Reading model data...')
    modelData = isFormatText ? await inMemoryFile.text() : await inMemoryFile.arrayBuffer()
  } else if (modelData === undefined) {
    // Either OPFS is unavailable in this browser, or the OPFS attempt above
    // failed and we're falling back. Either way, fetch the bytes directly.
    if (isBase64) {
      // Contents API returned the file inline; no download fetch needed.
      onProgress('Decoding model data...')
      modelData = decodeBase64ModelData(derefPath, isFormatText)
      debug().log('Loader#load: modelData from inline base64 (decoded):', modelData)
    } else {
      onProgress('Downloading model data...')
      // For locally-hosted files when OPFS was available, the deref step
      // above was skipped (no GitHub Contents API dereference for `/index.ifc`),
      // so `derefPath` is unset — `path` is the URL we want.
      const fetchUrl = derefPath || path
      modelData = await untilAborted(axiosDownload(fetchUrl, isFormatText, onProgress, signal))
      debug().log('Loader#load: modelData from axios download:', modelData)
    }
  }

  // Git LFS pointer guard. GitHub-hosted models go through the Contents
  // API, which rewrites LFS pointers to media.githubusercontent.com
  // before download (net/github/lfs.js). A URL that skips that
  // dereference — a raw.githubusercontent.com link pasted into the
  // search bar, or any other host serving a checked-in pointer — hands
  // us ~130 bytes of text naming the object instead of the model, and
  // the format loader then fails somewhere deep in its parser with an
  // error that never mentions LFS. Say what actually went wrong.
  if (looksLikeLfsPointer(probeLfsBytes(modelData))) {
    throw new Error(
      'This file is stored with Git LFS, so the URL returned a pointer file instead of the model. ' +
      'Open it via its github.com/<org>/<repo>/blob/<ref>/<path> URL, which resolves LFS content.')
  }

  // A gzip transport envelope comes off HERE, not in a loader arm, because
  // `.gz` is not a model format — no `supportedTypes` entry, no `findLoader`
  // case — and every path that can still be carrying one converges on these
  // bytes. Uploads normally arrive already inflated (the drop handler and the
  // Local tab strip the envelope before OPFS, so a cached `<uuid>.glb` really
  // is one); this is the net under the rest: the non-OPFS upload fallback, a
  // locally hosted `/x.glb.gz`, a pasted URL. `.spz` is excluded inside —
  // gzip is that format's own container. See `loader/gzipEnvelope.js`.
  modelData = await decodeGzipEnvelope(modelData, loader.type)

  // A downloaded archive is still the zip here (uploads were unwrapped before
  // OPFS): a `.zip` or `.ifczip` route, or any download whose bytes are a zip
  // whatever its name — content decides, as at the upload seams. The model
  // inside is what gets parsed, and its type is the load's from here on, so
  // the parse and everything that reads `loader.type` after this —
  // capabilities, analytics — see it, not a zip. The arms before this that
  // key on the route's type (`canOpenFromStore`, the truncated-part-21 check,
  // `wantGlb`) correctly saw a zip. See `loader/modelArchive.js`.
  // The model's own type once an archive is opened, for the model line.
  let archivedType
  if (ARCHIVE_LOADER_TYPES.has(loader.type) ||
      (!isFormatText && !cameFromGlbCache && !ZIP_MODEL_TYPES.has(loader.type) && await isZipDownload(modelData))) {
    const inner = await unwrapHostedArchive(modelData, path.substring(path.lastIndexOf('/') + 1))
    let innerType
    if (inner !== null) {
      modelData = inner.modelData
      innerType = inner.type
      // A zip under a model's name (a renamed `.ifczip` at `x.ifc`) got past
      // `wantGlb`, which went by the name: the export's source handle is the
      // zip, which `engine.spill` must never back conway's reads with. It
      // opens uncached, as a `.ifczip` route does.
      glbExportContext = null
    } else if (ARCHIVE_LOADER_TYPES.has(loader.type)) {
      // Named an archive but not one: typed by its header, as an upload is.
      // A `.ifczip` the sniff can't place (a BOM, a UTF-16 IFC) still goes to
      // conway as the IFC it was named, as it did before any zip was a type:
      // conway's own refusal says more than ours would.
      innerType = Filetype.analyzeHeader(modelData.slice(0, Filetype.HEADER_LIMIT), {fileByteLength: modelData.byteLength}) ??
        (loader.type === 'ifczip' ? 'ifc' : null)
      if (innerType === null) {
        throw new ZipArchiveError('This file is named as an archive, but it isn\'t a zip or any model Share opens.')
      }
    }
    if (innerType !== undefined) {
      archivedType = innerType
      ;[loader, isLoaderAsync, isFormatText, isIfc, fixupCb] = await retypeLoader(loader, innerType, viewer)
      if (isFormatText && typeof modelData !== 'string') {
        modelData = new TextDecoder('utf-8').decode(modelData)
      }
    }
  }

  // Provide basePath for multi-file models.  Keep the last '/' for
  // correct resolution of subpaths with '../'.
  const basePath = path.substring(0, path.lastIndexOf('/') + 1)

  // Model line for formats with no parsable STEP header (GLB/FBX/OBJ/…):
  // name, format tag and size — the normalized form's format-independent
  // core (design/new/load-log-format.md). STEP/IFC replaces this with a
  // richer header-parsed line from the engine (ON_MODEL_INFO) as soon as
  // its header parses.
  let formatTag
  try {
    // The archive's inner model, not the route's `.zip` (or the name a zip
    // was given): the model line describes what was parsed.
    formatTag = (archivedType ?? Filetype.getValidExtension(path))?.toUpperCase()
  } catch {
    // Extension-less upload paths — the loader was already resolved by
    // content sniffing in findLoader; the model line just omits the tag.
  }
  // Read before readModel: a buffered worker open transfers the ArrayBuffer
  // away, which leaves its byteLength 0 afterwards.
  const sourceBytes = modelData?.byteLength ?? modelData?.length ?? modelData?.size
  report?.modelInfo({
    fileName: path.substring(path.lastIndexOf('/') + 1) || path,
    schema: formatTag,
    // On a GLB cache hit these bytes are the artifact's, and under the
    // source's name and format tag they read as the file's size:
    // "SEESTRASSE.ifc — IFC, 4.3 MB" for a 24 MB IFC, and the same 4.3 MB in
    // stats_fileSize. So a hit reports the source's size as the writer
    // stamped it (none for an artifact that predates the stamp), and the
    // artifact's own size separately, as the cached GLB.
    byteLength: cameFromGlbCache ? (cachedSourceBytes ?? undefined) : sourceBytes,
    artifactByteLength: cameFromGlbCache ? sourceBytes : undefined,
    artifactSavedAt: cameFromGlbCache ? cachedArtifactSavedAt : undefined,
  })

  // readModel throws on any falsy model (surfacing viewer.IFC.ifcLastError
  // for IFC loads, or a generic error otherwise), so `model` is always
  // truthy past this point — no post-call null check is needed here.
  let model
  try {
    // Before the parse: the stretch since the last raced await (hashing, the
    // cache lookup, buffering, the gzip and archive envelopes) is not.
    throwIfLoadAborted(signal)
    // An IFC/STEP parse takes the signal itself (ShareIfcLoader#parse). The
    // mesh loaders cannot be stopped: their parse runs on and its model is
    // dropped, never registered with the viewer (below).
    // An engine a parse given up on still holds is a lease of the load's
    // port, so the session that holds it releases it (when it closes, or
    // begins its next run): nothing here closes an engine (layering.md §4.3).
    model = await untilAborted(readModel(loader, modelData, basePath, isLoaderAsync, isIfc, viewer, fixupCb,
      onProgress, {onIndexed: ctx.hooks.onIndexed, onFirstMesh: ctx.hooks.onFirstMesh, signal: ctx.signal,
        report: ctx.report, engine: ctx.engine, root: ctx.root, ctx,
        entryHint: opfsEntryHint}))
  } catch (e) {
    // The OPFS condition is dropped, unreported: this load failed, so
    // CadView's captureException already covers it, and a message as well
    // would make one failure two events (Share#2103 review).
    throw markIfOutOfMemory(e)
  }
  // Parsed, but given up before it could be used: its engine's lease is the
  // session's to release.
  throwIfLoadAborted(signal)
  // "Recovered" means the fallback actually produced a model: the direct
  // fetch succeeded AND its bytes passed the LFS, gzip/archive and readModel
  // steps above. Only then is the OPFS condition a degraded-but-working load
  // worth a message (reportOpfsSourceCondition.js). Any throw before this
  // point leaves the failure to CadView's captureException alone.
  if (opfsNotCachedKind !== null) {
    reportOpfsNotCached(opfsNotCachedKind)
  }
  if (opfsFallbackCondition !== null) {
    if (opfsFallbackCondition.evictedKind) {
      reportOpfsSourceEvicted(opfsFallbackCondition.evictedKind)
    } else {
      reportOpfsDownloadFailed(opfsFallbackCondition, report)
    }
  }
  reportLoadDiagnostics(model, {
    format: engineFormatOf(loader.type) ?? loader.type,
    kind: sourceKind ?? fallbackSourceKind(path, inMemoryFile !== undefined, isLocallyHostedFile),
    bufferedReason,
    sourceBytes,
  })
  // The engine that parsed this model (engine/Engine.js: a worker's, or the
  // page's on the kill-switch route), or null for a mesh format or a GLB
  // cache hit. The GLB writer below reaches the model's engine through it,
  // whichever it is: its engine captures run there as one `capture` job, and
  // its source spill as a `spill` (engine-worker.md §7 step 5).
  const engine = model?.engine ?? null
  if (engine) {
    // Free the engine's native geometry now, once the scene is built: the
    // writer reads the SCENE for geometry and the engine only for
    // properties, so nothing reads it again (§2.1 row 30). Otherwise it
    // would sit in the engine's heap through the idle wait before the writer
    // runs. Burn-in gated with the demand path, as it always was.
    if (isFeatureEnabled('demandGeometry')) {
      // Fire and forget, as the load's reads did before slice N: a failed
      // release only leaves the heap as it was.
      engine.release?.({geometry: true})?.catch?.(() => null)
    }
  }

  // Conway's handle for THIS parse, latched before the model leaves
  // `load()`. Two different numbers travel under the name "modelID" and
  // they are only equal when Conway handed us handle 0:
  //
  //   - the scene-level id every ShareViewer/CadView call site passes,
  //     which `CadView.jsx#loadModel` pins to 0 on the model object
  //     the moment `load()` resolves (its issue-#91 hack), and
  //   - Conway's engine handle, which `decorateConwayDirectIfcModel`
  //     wrote onto the same `model.modelID` property a moment ago.
  //
  // The idle GLB writer below runs after that overwrite, so reading
  // `model.modelID` there yielded the scene id, not the engine handle —
  // and a capture aimed at a handle Conway never opened comes back
  // empty, so the artifact cached with no NavTree and no Properties
  // (#1776). `canOpenFromStore` now keeps the two numbers equal in
  // practice; latching here keeps the writer correct even when they
  // diverge again (an IFC whose windowed open throws and falls back).
  const engineModelID = typeof model.modelID === 'number' ? model.modelID : 0

  // Did GLTFLoader parse this model? Both a cache-hit artifact (swapped in
  // above) and a `.glb`/`.gltf` the user opened land here, and neither has
  // been through the live parse's own decoration — which is what the BVH half
  // of `restoreCacheHitPicking` needs to know, and what `cameFromGlbCache`
  // cannot tell it (#1844).
  //
  // Only that one gate consumes it. The batched hydration below is re-keyed by
  // the same issue but needs no scoping term, because its own condition is
  // already unforgeable by a live parse: `userData.bldrsInstanceTables` is
  // written by `BldrsInstanceTablesReader`, a GLTFLoader plugin, so its mere
  // presence proves a GLTFLoader parse. `isBldrsGlbArtifact`'s third signature
  // is not like that — per-vertex `expressID` is exactly what a live
  // Conway-direct IFC parse emits, so the BVH gate has to say "and it came off
  // a GLTFLoader parse" out loud or it would double-build every IFC's BVH.
  const isGlbParse = loader.type === 'glb' || loader.type === 'gltf'

  // Batched-native artifact hydration (view-140 S9, `glbBatched`, default-on):
  // GLTFLoader parsed the EXT_mesh_gpu_instancing nodes to InstancedMeshes
  // and the tables plugin stashed BLDRS_instance_tables on userData —
  // rebuild the decorated BatchedMesh model the cache-miss path produces,
  // so highlight / isolate / residency / display controls work on reload.
  // Fail-soft: a null hydration keeps the GLTFLoader model, which still
  // renders correctly (three draws the instancing natively) — degraded to
  // table-less, never wrong. Runs before convertToShareModel so the
  // hydrated model is what every downstream decoration sees.
  //
  // Keyed on the ARTIFACT, not on where its bytes came from: the Export tab
  // hands the user this very file, and reopening it took the plain-GLB path
  // — the BLDRS_* reader plugins still parked their payloads on userData (so
  // the NavTree appeared) while the hydration never ran, leaving a model with
  // no instance tables to pick against (#1844). `bldrsInstanceTables` can
  // only be set by `BldrsInstanceTablesReader`, so this cannot fire on a
  // live IFC parse.
  if (isGlbBatchedActive() && model?.userData?.bldrsInstanceTables) {
    // `scene` is the parent a subset falls back to while its source mesh has
    // none: the load's root, like everything else the load adds.
    const hydrated = hydrateBatchedModelFromInstancedGlb(model, {scene: ctx.root, onDepthCap: report?.onLateDepthCap})
    if (hydrated) {
      // "instance-table", not "batched-native": the portable rewrite of the
      // same artifact (#1849) hydrates through this very line, and it carries
      // no instancing at all. The tables are what the two shapes share and
      // what this gate keys on; the module's own verbose line names which of
      // the two it read.
      glbInfo('reader: hydrated instance-table artifact to a BatchedMesh model')
      model = hydrated
    } else {
      // The file carries Share's selection tables and they did not hold —
      // the model renders but nothing in it can be picked. That is the
      // failure a user notices, so it is a WARNING (which the load report
      // captures and shows) rather than the info line the module logs: the
      // Draco export of a collapsed DSA rendered perfectly and could not be
      // selected, and nothing on screen said why (#1871).
      glbWarn('reader: this model\'s selection data did not match its geometry; ' +
        'it is shown without picking or selection')
    }
  }

  model.isUploadedFile = isUploadedFile
  // Used for automatic naming, page title and other areas that need a mime type.
  model.mimeType = loader.type

  if (!isIfc) {
    onProgress('Converting model format...')
    debug().log('Loader#load: converting non-IFC model to IFC:', model)
    // Deliberately still keyed on the CACHE, not re-keyed to the artifact like
    // the hydration and BVH gates above: this block is a cost, not a
    // capability. `glbInfo` is ungated (it prints on every load, unlike
    // `glbVerbose`) and `summarizeGlbScene` walks the whole scene computing a
    // per-mesh `Box3` — worth paying to explain a cache hit the user did not
    // ask for, not worth paying on every third-party `.glb` someone opens.
    if (cameFromGlbCache) {
      const summary = summarizeGlbScene(model)
      glbInfo(
        `reader: parsed GLB OK: nodes=${summary.nodes} meshes=${summary.meshes} ` +
        `verts=${summary.vertices} bounds=${summary.boundsStr} ` +
        `centerOffset=${summary.centerOffsetStr}`)
      if (summary.meshes === 0) {
        glbInfo('reader: WARN — GLB has 0 meshes; export likely produced an empty scene')
      } else if (summary.vertices === 0) {
        glbInfo('reader: WARN — GLB has meshes but 0 vertices; degenerate geometry')
      }
    }
    convertToShareModel(model, viewer, {fileName: sourceFileName})
    // Under the load's root, which tells the viewer showing it to register
    // the model for picking (model/loadEvents.js#addModelToRoot; layering.md
    // §7 "2b"). ShareIfcLoader#parse does the same for IFC and STEP. Paint
    // asks silenced while no viewer shows the root (onRoot; open-t200 3b).
    onRoot(ctx.root, () => addModelToRoot(ctx.root, model))
  }

  // Which source bytes this is, for a saved edit log that names STEP
  // occurrences (model/sourceHash.js). Only when the hash is of the bytes
  // parsed: the export context is dropped on every path that swaps them
  // (an archive unwrapped, an LFS pointer, the OPFS fallback).
  const sourceHash = validSourceHash(cameFromGlbCache ? cachedSourceHash : glbExportContext?.cacheKeyArgs?.sourceHash)
  if (sourceHash !== null && model.userData) {
    model.userData[SOURCE_HASH_KEY] = sourceHash
  }

  // Used for GA stats
  model.type = loader.type
  // `model.type` is 'glb' for both a native GLB and a GLB-artifact cache
  // hit, because a hit swaps the loader tuple to the GLB loader. Say which
  // it was, so GA can separate warm opens from cold parses
  // (`stats_cacheHit`). Read here, after the OPFS block, because the stale
  // Git LFS pointer path above can still reset it to false.
  report?.cacheHit(cameFromGlbCache)
  // A batched model on a renderer without WEBGL_multi_draw draws per
  // instance: say so in the report (Share#2094).
  reportRendererLimits(model, () => viewer?.context?.getRenderer?.(), loader.type, report)

  // ShareModel decoration (see src/model/ShareModel.js): adds
  // `format` + `capabilities` so call-sites can branch on intrinsic
  // model capability instead of guessing from `viewer.IFC.type`.
  decorateShareModel(model, loader.type)

  // Runtime capability augmentation. The format default for 'glb'
  // is all-off, but a cache-hit GLB carries the per-vertex
  // `expressID` attribute preserved from the original IFC parse —
  // it supports `expressIdPicking` even though its format is 'glb'.
  // `inferModelCapabilities` walks the geometry and promotes the
  // flag when the attribute is actually present. Additive only —
  // never demotes a format-default capability.
  Object.assign(model.capabilities, inferModelCapabilities(model))

  // For models with per-vertex element IDs but no `ifcSubsets`
  // capability (i.e., cache-hit GLB — IFC parser state is not
  // present, so web-ifc-three's createSubset cannot run), attach
  // our own `model.createSubset` / `removeSubset` methods backed
  // by the per-vertex attribute. Matches the shape proposed for
  // Phase 3's `IfcModel#createSubset`
  // (design/new/viewer-replacement.md §3b.i) so the same call-sites
  // work against both implementations.
  //
  // Conway-direct models (instancePicking) get the instance-map-
  // aware variant — same return shape (`Mesh[]`), but subsets are
  // built via each child mesh's `IfcInstanceMap` rather than scanning
  // per-vertex `expressID`. The instance maps themselves are attached
  // in the next block (cache-hit restoration); the createSubset
  // closure resolves them lazily at invoke time, so the attach-here-
  // populate-below order is fine.
  // BatchedMesh path excluded: its geometry carries no per-vertex `expressID`
  // (IDs live in the per-batch `instanceParents` table), so the per-vertex
  // `attachElementSubsets` would build empty subsets. `buildBatchedConwayModel`
  // already attached the batch-aware `createSubset` (`attachBatchedSubsets`) —
  // don't clobber it.
  if (model.capabilities.expressIdPicking && !model.capabilities.ifcSubsets &&
      !model.capabilities.batchedPicking) {
    // The subsets' fallback parent, as for the hydration above.
    if (model.capabilities.instancePicking) {
      attachInstanceMapSubsets(model, ctx.root)
    } else {
      attachElementSubsets(model, ctx.root)
    }
    // Diagnostic: how many distinct per-vertex element IDs are in
    // this model? Compared against the IFC's true element count, a
    // gap signals lost instance identity through write/read — most
    // commonly because the original IFC used mapped-item / type-
    // shared representations (multiple visible positions sharing
    // one element express ID), in which case selecting any of those
    // positions correctly highlights every other position too.
    const stats = summariseElementIdAttribute(model)
    glbVerbose(
      `reader: per-vertex element-IDs — ${stats.uniqueIds} unique across ` +
      `${stats.vertices} vertices in ${stats.meshes} meshes`)
  }

  // Cache-hit picking restoration: per-mesh IfcInstanceMaps from
  // BLDRS_face_ids / per-vertex ids, then the (order-preserving) BVH
  // build. Extracted for direct unit testing of the triangle-order
  // alignment invariant; see restoreCacheHitPicking below.
  //
  // The BVH half is artifact-keyed for the same reason as the hydration
  // above (#1844) — a downloaded artifact reopened through the Open dialog
  // is the same file the cache would have served, and without a BVH its
  // hover raycast is `Mesh.prototype.raycast`'s O(triangles) brute force.
  // `isGlbParse` is what keeps a live IFC parse out: its meshes carry
  // per-vertex expressID too, and `decorateConwayDirectIfcModel` has
  // already built their BVHs.
  restoreCacheHitPicking(model, isGlbParse && isBldrsGlbArtifact(model), {onDepthCap: report?.onDepthCap})

  // Fire-and-forget: serialize the rendered model to GLB and stash in
  // OPFS so the next load of the same source can skip the IFC parse.
  // Triggered for every source kind (github, local, upload, external)
  // when the `glb` feature flag is on. Failures are logged but never
  // thrown — the source is already on screen; this is cache warm-up only.
  // Design: design/new/glb-model-sharing.md §"Pipelines/A. Originator".
  // `ifcManager` is captured from the live IFC parser state so the
  // writer can pull `getSpatialStructure(...)` into a BLDRS_spatial_tree
  // glTF extension — without that, cache-hit GLBs have no NavTree
  // (the cache-hit path has no IFC parser). Non-IFC sources have no
  // manager and the writer captures nothing; cache miss/hit both work.
  //
  // **Scheduling.** The writer is deferred to a macrotask (and then
  // `requestIdleCallback` when available) so it doesn't run inline with
  // the post-parse return path. Without the defer, the GLTFExporter +
  // property-capture phases would block the main thread immediately
  // before the user can rotate/zoom/hover on the freshly-rendered
  // model — and on big IFCs that block extends past the first hover
  // tick. With the defer, the next paint + the user's first frame of
  // interaction land before the writer kicks off; the writer then runs
  // when the browser is idle (or, on older browsers without
  // requestIdleCallback, on the next macrotask).
  //
  // **In-flight flag.** `isCacheWriteInFlight` is observable from React
  // (see Properties.jsx) so the UI can render a "Caching for next
  // load…" affordance. The flag captures the entire writer lifetime
  // (set before scheduling, cleared after the writer settles either
  // way) — clears only when the actual write finishes, not when the
  // call returns. Failures clear the flag too; the writer's `.finally`
  // is the source of truth.
  if (glbExportContext) {
    glbVerbose('writer: scheduling export, kind =', glbExportContext.kindLabel)
    // The engine THIS load parsed into (`engine`, above), bound at the load's
    // end, never read off the viewer when the writer finally runs (open-205
    // #2019): by then the user may have left the model, and a viewer
    // re-created meanwhile (a theme change) carries the next load's engine.
    // The flag is the session's (ctx.state): a writer that outlives its run
    // (an in-app switch, a new run of the model) clears nothing of the next
    // run's, because its run's state writer drops the write by then; the
    // session's next run starts with the flag down (ModelSession#beginLoad).
    // That replaced the page-wide `cacheWriteOwner` (open-t200 slice 3a).
    ctx.state.set({isCacheWriteInFlight: true})
    const endCacheWrite = () => ctx.state.set({isCacheWriteInFlight: false})
    const runWriter = () => {
      if (isAborted(signal)) {
        // The user left the model before the browser was idle enough for
        // the writer: its viewer is gone and its engine closed, so there is
        // nothing to capture from (open-205 #2011 step A).
        endCacheWrite()
        return
      }
      exportAndCacheGlb({
        model,
        kindLabel: glbExportContext.kindLabel,
        cacheKeyArgs: glbExportContext.cacheKeyArgs,
        capture: engine ? (opts) => engine.capture(opts).then((captured) => {
          // Page-side, so a spec can tell where the captures ran: the
          // worker's own `[glb]` lines print in the worker's console.
          glbVerbose(`writer: engine captures ran in the ${engineName(engine)} engine ` +
            `in ${Math.round(captured.captureMs)}ms`)
          return captured
        }) : null,
        modelID: engineModelID,
        // THIS load's state writer, not whatever is current when the writer
        // finally runs: by then the user may have navigated to another
        // model, whose own load owns the slot (glbArtifactPublish.js).
        state: ctx.state,
        // Stamped into the artifact so its later cache hits report the
        // source's size, not their own (BLDRS_SOURCE_BYTES_EXTRAS_KEY).
        sourceBytes,
      }).finally(() => {
        endCacheWrite()
        if (engine) {
          // The writer's property/tree captures were the LAST load-time
          // sweeps that read the parsed source synchronously — from here on,
          // everything (Properties panel, psets, on-demand subtree props)
          // goes through Conway's async APIs, which page ranges in on demand.
          // So this is the one safe point to release a resident copy of the
          // raw source (100s of MB on large models) to windows over the OPFS
          // File the model was parsed from. A windowed open already reads
          // through its store; a buffered one (every STEP) is released.
          // Its geometry went at load end (above). Returned, so the writer
          // settles only once the spill has; a worker's close meanwhile waits
          // for the spill's reply itself (WorkerEngine#closePolitely).
          return spillEngineSource(engine, glbExportContext.sourceFile)
        }
        return undefined
      })
    }
    // `window.__bldrsTestHoldCacheWrite`, a test hook only (never set in the
    // app; e2e modelSwitch.ts#holdCacheWrite): a promise the writer waits on
    // after its idle slot, so an E2E can leave a model whose load has
    // resolved while its write is still to come (open-t200 slice 3b-ii).
    const holdWrite = globalThis.__bldrsTestHoldCacheWrite
    scheduleIdleWork(typeof holdWrite === 'function' ? () => holdWrite().then(runWriter) : runWriter)
  } else if (engine) {
    // No writer follows, so the writer's spill (above) never comes: a GLB
    // cache lookup that failed (a hash or OPFS error, which leaves no cache
    // key), a GitHub source with no upstream sha, the `glb` flag off. On a
    // windowed Blob-store open the worker still holds the whole source file
    // for the load (engine/engineSources.js#makeBlobStore, Share#2092, up to
    // RESIDENT_SOURCE_MAX_BYTES), and only a SPILL lets it go — so without
    // this it stayed until the session closed (codex review of Share#2095).
    // `readModel` resolved after the pump's `done`, so the load-time sweeps
    // are over and this is that release's safe point; nothing races it,
    // since no writer was scheduled. The same request as the writer's, with
    // no file: a windowed store answers `released`, a buffered open
    // `unsupported` (kept resident, as it was).
    spillEngineSource(engine, null)
  }

  return model
}


/**
 * Ask the model's engine to release its resident source to windows over the
 * OPFS File the model was parsed from (Engine.js `spill`). Fire-and-forget
 * and fail-soft: a refusal or a closed engine keeps the source resident,
 * which is the pre-spill behaviour.
 *
 * The one release path for a load's source, called once per load:
 * by the GLB writer once its capture is done, or straight after the parse
 * when no writer was scheduled (`load`, below the writer). With no
 * `sourceFile` it still asks: a windowed Blob-store open lets its whole-file
 * copy go (`released`) without one, and a buffered open answers
 * `unsupported`, keeping its source resident.
 *
 * @param {object} engine
 * @param {Blob|null|undefined} sourceFile
 * @return {Promise<void>} settles with the spill, never rejects
 */
function spillEngineSource(engine, sourceFile) {
  return engine.spill(sourceFile ?? null).then((result) => {
    if (result?.spilled) {
      glbInfo(
        `source spill (${engineName(engine)} engine): released resident source buffer (${sourceFile?.size}B); ` +
        `property reads now page windows through ${result.source?.kind ?? 'a store'}`)
    } else if (result?.released) {
      // A windowed open on the Blob store, which held the whole file for the
      // load (engine/engineSources.js#makeBlobStore, Share#2092). Its size
      // is the store's own count, there being no File on the no-writer path.
      const bytes = result.source?.residentBytes ?? sourceFile?.size
      glbInfo(
        `source spill (${engineName(engine)} engine): released the Blob store's whole-file copy (${bytes}B); ` +
        'property reads now page windows from the File')
    } else {
      glbVerbose(`source spill (${engineName(engine)} engine): kept resident (${result?.reason ?? 'no reason given'})`)
    }
  }).catch((e) => {
    glbVerbose(`source spill (${engineName(engine)} engine): failed (kept resident):`, e?.message ?? e)
  })
}


/**
 * True when a GLTFLoader-parsed model carries the element identity this
 * build's own GLB writer bakes in — i.e. it IS a Bldrs artifact rather than
 * a third-party GLB. Any one of three signatures is enough:
 *
 *   1. `BLDRS_instance_tables` — the batched-native artifact (view-140 S9).
 *   2. `BLDRS_face_ids` — the merged artifact's per-triangle id payload.
 *   3. per-vertex `expressID` — the merged artifact's legacy fallback,
 *      renamed back from glTF's `_EXPRESSID` by `convertToShareModel`.
 *
 * The distinction it draws is ARTIFACT versus SOURCE, which is the whole of
 * #1844: the same bytes reach `load()` two ways — as an OPFS cache hit, and
 * as a file the user downloaded from the Export tab and reopened — so gating
 * the hydration on `cameFromGlbCache` gave the second path a model that
 * renders but cannot be picked. Fail-soft is by construction: a GLB matching
 * none of the three signatures reads as "not an artifact" and stays plain,
 * and a payload whose schema version the reader plugin REJECTED
 * (`bldrsInstanceTables.js`, `bldrsFaceIds.js`) is simply absent from
 * userData — so an artifact from an older Share build degrades to plain
 * rather than throwing.
 *
 * `count > 1` on the attribute, not `>= 1`, for the same reason
 * `inferModelCapabilities` uses it: `convertToShareModel` stamps a synthetic
 * single-element `Int8Array(1)` expressID on models that have none, and that
 * placeholder must not read as real per-vertex ids.
 *
 * One benign delta versus the `cameFromGlbCache` gate this replaced: a batched
 * artifact whose `INSTANCE_TABLES_VERSION` the reader rejects, but whose
 * `BLDRS_GLB_SCHEMA_VERSION` still matches, matches no signature here and so
 * skips the BVH a cache hit used to build. Perf-only (hover falls back to
 * brute-force raycast), and currently unreachable from the cache at all — the
 * OPFS slot is partitioned by `schemaVer` (`glbCacheKey.js#glbArtifactPath`),
 * so an artifact this reader's schema version can serve was written by a build
 * whose table version it also accepts.
 *
 * @param {object} model the converted Share model (Mesh, Group or BatchedMesh)
 * @return {boolean}
 */
export function isBldrsGlbArtifact(model) {
  if (!model || typeof model.traverse !== 'function') {
    return false
  }
  if (model.userData?.bldrsInstanceTables || model.userData?.bldrsFaceIds) {
    return true
  }
  let hasPerVertexElementIds = false
  model.traverse((obj) => {
    if (obj.isMesh && obj.geometry?.attributes?.expressID?.count > 1) {
      hasPerVertexElementIds = true
    }
  })
  return hasPerVertexElementIds
}


/**
 * Restore picking state for a Bldrs GLB artifact: rebuild per-mesh
 * `IfcInstanceMap`s from `BLDRS_face_ids` (or per-vertex ids), reattach
 * the persisted STEP occurrence/geometry tables, then build the BVHs.
 * Extracted from `load()` so the triangle-order alignment between the
 * face_ids-built maps and the raycast/subset consumers is unit-testable:
 * the BVH build MUST NOT permute `geometry.index` (see the indirect note
 * inside), or every triangle-keyed lookup after it silently scrambles.
 *
 * Named for the cache hit it was written for; since #1844 it serves any
 * artifact that reaches a GLTFLoader parse, the user-opened export included.
 *
 * @param {object} model the converted Share model (Mesh or Group)
 * @param {boolean} isGlbArtifact true when the model came off a GLTFLoader
 *   parse of a Bldrs artifact (gates the BVH build; live parses build their
 *   own in `decorateConwayDirectIfcModel`) — see `isBldrsGlbArtifact`
 * @param {object} [options]
 * @param {Function} [options.onDepthCap] the load's BVH depth-cap callback
 *   (model/bvhBuild.js), for the trees built here
 */
export function restoreCacheHitPicking(model, isGlbArtifact, {onDepthCap} = {}) {
  // Restore per-mesh `IfcInstanceMap` on cache-hit Conway-direct
  // models. The GLB write captured per-vertex `instanceID` alongside
  // `expressID`; `inferModelCapabilities` flipped `instancePicking`
  // when both are present. Build a map per child Mesh from its own
  // geometry attributes.
  //
  // Why per-mesh, not single: GLTFExporter splits one indexed mesh
  // into N primitives — one per `geometry.groups[]` entry — and
  // duplicates shared vertices. So the cache-write turn this:
  //   ifcModel (1 Mesh, geometry with M material groups, V verts)
  // into this:
  //   Group containing M child Meshes, each with its own vertex
  //   subset + its own index buffer. Total V_cache ≈ V × avg_share_factor.
  //
  // On read, each child Mesh has its own copy of `expressID` +
  // `instanceID` per-vertex; the instance IDs are globally unique
  // across the meshes (GLTFExporter doesn't renumber attributes when
  // splitting). So one IfcInstanceMap per child Mesh, attached as
  // `mesh.instanceMap`, is the right shape. ShareViewer.setSelection
  // and setInstanceSelection traverse the model and build subsets
  // from each map. (Cache-miss is the degenerate single-Mesh case:
  // `ifcModel` is itself the Mesh, traversal visits one node, same
  // code path produces the same result.)
  //
  // Skip when a mesh already has an instanceMap attached — the
  // Conway-direct cache-miss path attaches one directly during the
  // parse swap; this block is only for cache-hit restoration.
  // Cache-hit IfcInstanceMap restoration. Three sources, in order of
  // preference:
  //   1. BLDRS_face_ids extension (`userData.bldrsFaceIds.perPrimitive`)
  //      — per-triangle expressID + instanceID arrays untouched by
  //      compression. The source of truth when present; immune to
  //      DRACO quantization and Meshopt vertex welding.
  //   2. Per-vertex `_EXPRESSID` / `_INSTANCEID` attributes — the
  //      legacy fallback for cache artifacts that predate face_ids.
  //      Safe when no compression was applied (current default for
  //      IFC GLBs); unreliable when DRACO/Meshopt ran.
  //   3. Nothing — geometry-only model with no IFC IDs (drag-dropped
  //      GLB / OBJ / etc.); skip the map.
  //
  // Walk meshes in traversal order. Match each Mesh to its face_ids
  // perPrimitive entry by primitive index (writer's
  // `capturePerTriangleIds` iterates `json.meshes[].primitives[]` in
  // the same depth-first order GLTFLoader produces, so positional
  // matching holds for both single-mesh and merged-container GLBs).
  if (model.capabilities.instancePicking ||
        model.userData?.bldrsFaceIds) {
    const faceIdsPerPrimitive = model.userData?.bldrsFaceIds?.perPrimitive ?? null
    // Global STEP occurrence-path table (index = synthetic instance id),
    // persisted by the writer so a cache-hit STEP model can rebuild the
    // per-occurrence tables the cache-miss instance map carried. Null for
    // IFC / pre-occurrence artifacts. Read before the userData is freed below.
    const occurrencePaths = model.userData?.bldrsFaceIds?.occurrencePaths ?? null
    // Global per-instance geometry (solid) express-id table, persisted the
    // same way — restores per-solid selection of multibody STEP parts on
    // cache-hit. Null for IFC / pre-0.10.0 artifacts.
    const geometryExpressIds = model.userData?.bldrsFaceIds?.geometryExpressIds ?? null
    // Per-vertex IDs are only trustworthy on uncompressed artifacts.
    // DRACO quantises integer attributes and Meshopt welds shared
    // vertices — both silently corrupt _EXPRESSID / _INSTANCEID. We
    // gate the legacy fallback on `bldrsCompressionMode == null`.
    // Both arrival paths set it: `parseBldrsGlbContainer` from the
    // container header, `stampGlbCompressionMode` from the bare GLB's
    // own `extensionsUsed` — the latter because a user-opened export
    // has no container to carry a header, and used to read as
    // uncompressed however the user had compressed it (#1847). When
    // face_ids exists and fails its sanity check on a compressed
    // artifact, we'd rather drop picking on that mesh than return
    // wrong selections.
    const compressionMode = model.userData?.bldrsCompressionMode ?? null
    const perVertexTrusted = compressionMode === null
    let meshIndex = 0
    let attached = 0
    let viaFaceIds = 0
    let skippedCompressedNoFaceIds = 0
    let totalInstances = 0
    const allParents = new Set()
    model.traverse((obj) => {
      if (!obj.isMesh) {
        return
      }
      if (obj.instanceMap) {
        meshIndex++
        return
      }
      let map = null
      const faceIdsEntry = faceIdsPerPrimitive ? faceIdsPerPrimitive[meshIndex] : null
      if (faceIdsEntry && faceIdsEntry.expressIds) {
        // Sanity 1: per-triangle array length must match the geometry's
        // triangle count.
        // Sanity 2: decode canary — `firstExpressId` recorded at capture
        // time must match `expressIds[0]` after Base64 decode. This is
        // self-referential (it compares the payload against itself), so it
        // only guards decode integrity, NOT writer↔reader primitive-order
        // pairing.
        // Sanity 3: order cross-check — when the per-vertex ids are
        // trustworthy (uncompressed artifact), triangle 0's per-vertex
        // expressID must equal the table's first entry. Unlike the decode
        // canary this reads the MESH's own data, so it genuinely catches a
        // primitive-order divergence between `capturePerTriangleIds`'
        // `json.meshes[].primitives[]` walk and GLTFLoader's traversal
        // order. (Compressed artifacts can't be cross-checked — DRACO/
        // Meshopt corrupt the per-vertex ids — so they rely on 1+2 alone.)
        const idxCount = obj.geometry?.index?.count ?? 0
        const expectedTriCount = (idxCount / 3) | 0
        const canaryOk = faceIdsEntry.firstExpressId === null ||
            faceIdsEntry.firstExpressId === faceIdsEntry.expressIds[0]
        const attrExpr = perVertexTrusted ? obj.geometry?.attributes?.expressID : null
        const geomIndex = obj.geometry?.index
        const crossOk = !attrExpr || !geomIndex || geomIndex.count === 0 ||
            faceIdsEntry.expressIds[0] === attrExpr.getX(geomIndex.getX(0))
        if (faceIdsEntry.expressIds.length === expectedTriCount && canaryOk && crossOk) {
          map = instanceMapFromTriangleIds(
            faceIdsEntry.expressIds, faceIdsEntry.instanceIds, {geometry: obj.geometry})
          viaFaceIds++
        } else if (!canaryOk || !crossOk) {
          // A failure here leaves `map` null, so the per-vertex fallback
          // below still recovers picking when the attrs are trusted (the
          // cross-check only runs in that case); a compressed artifact
          // genuinely loses picking on this mesh.
          const which = canaryOk ? 'order cross-check vs per-vertex ids' : 'decode canary'
          const recovery = perVertexTrusted ?
            'falling back to per-vertex attributes' :
            'skipping picking on this mesh'
          glbWarn(
            `reader: face_ids ${which} failed on mesh ${meshIndex} ` +
              `(payload first expressID ${faceIdsEntry.expressIds[0]}, ` +
              `recorded ${faceIdsEntry.firstExpressId}, ` +
              `geometry ${attrExpr && geomIndex ? attrExpr.getX(geomIndex.getX(0)) : 'n/a'}); ` +
              `${recovery}`)
        } else {
          const recovery = perVertexTrusted ?
            'falling back to per-vertex attributes' :
            'skipping picking on this mesh (compressed, per-vertex IDs are corrupted)'
          glbWarn(
            `reader: face_ids triangle count mismatch on mesh ${meshIndex} ` +
              `(face_ids ${faceIdsEntry.expressIds.length}, geometry ${expectedTriCount}); ${recovery}`)
        }
      }
      if (!map && obj.geometry?.attributes?.instanceID?.count > 1) {
        if (perVertexTrusted) {
          map = instanceMapFromGeometry(obj.geometry)
        } else if (!faceIdsEntry) {
          // Compressed artifact with no face_ids entry — the per-vertex
          // attrs exist but are corrupted by DRACO/Meshopt. Skip.
          skippedCompressedNoFaceIds++
        }
      }
      if (map) {
        // Restore STEP per-occurrence tables from the persisted global
        // table (no-op for IFC / when absent), so scene↔NavTree selection
        // keys on the occurrence path — not the part-type id shared across
        // every reuse — on cache-hit exactly as it does on cache-miss.
        if (occurrencePaths) {
          attachOccurrencePaths(map, occurrencePaths)
        }
        if (geometryExpressIds) {
          attachGeometryExpressIds(map, geometryExpressIds)
        }
        obj.instanceMap = map
        attached++
        totalInstances += map.instanceCount
        for (const pid of map.parentExpressIdToInstanceIds.keys()) {
          allParents.add(pid)
        }
      }
      meshIndex++
    })
    if (attached > 0) {
      glbVerbose(
        `reader: restored IfcInstanceMap × ${attached} mesh(es) — ` +
          `${totalInstances} instances under ${allParents.size} IFC products ` +
          `(${viaFaceIds} via BLDRS_face_ids, ${attached - viaFaceIds} via per-vertex)`)
    }
    if (skippedCompressedNoFaceIds > 0) {
      glbWarn(
        `reader: skipped picking on ${skippedCompressedNoFaceIds} mesh(es) — ` +
          `compressed (${compressionMode}) artifact with no BLDRS_face_ids coverage; ` +
          'per-vertex IDs would be corrupted')
    }
    // Free the per-triangle ID arrays now that IfcInstanceMap owns its
    // own copies. For a 2.84M-triangle Snowdon model this reclaims
    // ~22MB of JS heap that would otherwise be held for the life of
    // the scene.
    if (model.userData?.bldrsFaceIds) {
      delete model.userData.bldrsFaceIds
    }
  }

  // BVH build for fast picking on cache-hit GLB. The Conway-direct
  // cache-MISS path already does this inside
  // `decorateConwayDirectIfcModel` (Slice 5b), but cache-HIT meshes
  // come straight off GLTFLoader and never see a `computeBoundsTree()`
  // call. Without a BVH, the per-frame hover raycast falls back to
  // `Mesh.prototype.raycast`'s O(triangles) brute force — on a ~3M-tri
  // Snowdon split into 85 child meshes that drops hover-pick to ~1 FPS.
  // With BVH, the same raycast is O(log N) per mesh and stays at 60 FPS.
  //
  // `BufferGeometry.prototype.computeBoundsTree` is the monkey-patch
  // wit-three's `initializeMeshBVH` already installed at viewer init
  // (`web-ifc-three/IFCLoader.js#initializeMeshBVH` writes it onto
  // the prototype + replaces `Mesh.prototype.raycast` with
  // `acceleratedRaycast`). Cache-hit GLB meshes inherit the patched
  // prototype but need their own `boundsTree` built per geometry.
  //
  // Gated on `isGlbArtifact` so live IFC parses (which build their own
  // BVH in `decorateConwayDirectIfcModel`) don't double-build. That used
  // to read `cameFromGlbCache`, which also excluded the identical artifact
  // arriving as a user-opened download (#1844).
  if (isGlbArtifact) {
    const bvhStartMs = Date.now()
    let bvhBuilt = 0
    let bvhTris = 0
    model.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry) {
        return
      }
      // Skip if already has a BVH (defensive — shouldn't happen on
      // cache-hit but won't rebuild if it does).
      if (obj.geometry.boundsTree) {
        return
      }
      // BatchedMeshes are already done, and the guard above cannot see it.
      // `BatchedMesh extends Mesh`, so `isMesh` is true and this traversal
      // reaches the batched-native hydration's meshes (view-140 S9); but
      // `computeBatchedBoundsTree` stores its PER-GEOMETRY trees on
      // `mesh.boundsTrees` (plural, on the mesh) — never on
      // `geometry.boundsTree` — so `decorateBatchMeshes`' build is
      // invisible here. Without this skip a cache hit builds a second,
      // full-buffer BVH over the whole concatenated batch geometry and
      // retains it for the life of the scene, while
      // `acceleratedBatchedMeshRaycast` reads only `boundsTrees` and never
      // touches it: pure cache-hit latency + heap on exactly the largest
      // models. Not a correctness bug (`indirect: true` leaves the index
      // alone), which is why it went unnoticed until review.
      if (obj.isBatchedMesh) {
        return
      }
      if (typeof obj.geometry.computeBoundsTree !== 'function') {
        return
      }
      try {
        // `indirect` is required for correctness here, not a perf knob. The
        // default build sorts `geometry.index` in place (spatial leaf order),
        // but the per-triangle `IfcInstanceMap`s were just built from
        // `BLDRS_face_ids` in the GLB's ORIGINAL triangle order (the attach
        // block above). A permuting build breaks every triangle-keyed
        // consumer afterwards: a pick's `faceIndex` resolves to the wrong
        // instance/element (an i-beam reads as a bolt), and the selection
        // subsets draw the table's triangle ranges against the permuted
        // buffer — highlighting spatially-nearby OTHER parts instead of the
        // picked one. Indirect mode keeps the index untouched (the BVH holds
        // its own indirection buffer) and reports `faceIndex` in original
        // order, so tables, raycasts and subsets all stay aligned. The
        // cache-MISS path never had this problem: `decorateConwayDirectIfcModel`
        // rebuilds its map FROM the geometry after its (permuting) build.
        obj.geometry.computeBoundsTree({indirect: true, onDepthCap})
        bvhBuilt++
        const idx = obj.geometry.index
        bvhTris += idx ? (idx.count / 3) : 0
      } catch (e) {
        glbInfo(`reader: computeBoundsTree failed for one mesh; skipping:`, e)
      }
    })
    if (bvhBuilt > 0) {
      glbVerbose(
        `reader: built BVH × ${bvhBuilt} mesh(es) — ` +
          `${bvhTris.toLocaleString()} triangles in ${Date.now() - bvhStartMs}ms`)
    }
  }
}


// TODO(pablo): move somewhere?
/**
 * Construct browser's actual blob URL from app URL for uploaded file.
 *
 * The origin is the path's own when it is a URL: the route's `downloadUrl`,
 * which `routes.ts#processFile` resolves against the page's origin, so in the
 * page it is the same as `window.location`'s. The loader reads no
 * `window.location` for it (design/tracks/open-t200/layering.md §4.3), which
 * lets an in-memory upload load with no page at all (§6, the headless run).
 * A bare path still takes the page's.
 *
 * A path that is already a `blob:` URL is returned as it is: an authenticated
 * Google Drive file reaches here as CadView's `URL.createObjectURL` result
 * (`blob:https://…/<uuid>`), which the UUID heuristic routes as an upload, and
 * `new URL` parses it with protocol `blob:` and an empty hostname, so rebuilt
 * it would read `blob:blob:///<uuid>` (codex on #2442). Before slice 3a the
 * page's `window.location` supplied the origin, which hid this.
 *
 * @param {string} filepath
 * @return {string}
 */
export function constructUploadedBlobPath(filepath) {
  let l
  try {
    l = new URL(filepath)
  } catch {
    l = window.location
  }
  if (l.protocol === 'blob:') {
    return filepath
  }
  const parts = filepath.split('/')
  filepath = parts[parts.length - 1]
  filepath = `blob:${l.protocol}//${l.hostname + (l.port ? `:${l.port}` : '')}/${filepath}`
  return filepath
}


/**
 * Decode base64-encoded model bytes (as returned inline by the GitHub
 * Contents API for files under ~1MB) into the shape `readModel` expects.
 * Used by the non-OPFS path when the dereference returned inline content
 * instead of a download URL.
 *
 * @param {string} base64 Base64-encoded file bytes
 * @param {boolean} isFormatText True if the loader expects a text body
 * @return {ArrayBuffer|string}
 */
function decodeBase64ModelData(base64, isFormatText) {
  const binary = atob(base64.replace(/\s+/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  if (isFormatText) {
    return new TextDecoder('utf-8').decode(bytes)
  }
  return bytes.buffer
}


/**
 * @param {string} path
 * @param {boolean} isFormatText
 * @param {Function} onProgress Handler from UI to display progress messages
 * @param {AbortSignal} [signal] cancels the request (open-205 #2011 step A);
 *   the caller races the download against it too, so what this throws then
 *   is never read
 * @return {Array}
 * @throws Error for different events, with custom messages
 */
async function axiosDownload(path, isFormatText, onProgress, signal = undefined) {
  // TODO(pablo): path feels a little underconstrained here.  axios works a
  // little magic here, as either a url string or /foo.pdb work fine
  try {
    return (await axios.get(
      path,
      {
        responseType:
        isFormatText ? 'text' : 'arraybuffer',
        onDownloadProgress: (event) => onDownloadProgressHandler(event, onProgress),
        // Only when given: an absent key keeps the request as it was.
        ...(signal ? {signal} : {}),
      },
    )).data
  } catch (error) {
    if (error.response) {
      if (error.response.status === HTTP_NOT_FOUND) {
        throw new NotFoundError('File not found')
      } else {
        throw new Error(`Error response from server: status(${error.response.status}), message(${error.response.data})`)
      }
    } else if (error.request) {
      throw new Error(`No response received from server: ${path}`)
    }
    throw new Error('Failed to fetch model data')
  }
}


// Hard cap on the length of a cache-hit title we'll accept. The
// title flows from `scenes[0].extras.bldrsTitle` → `model.userData` →
// `model.name` → React Helmet `<title>`. Even though Helmet escapes
// text, an absurdly long title is a DoS-lite (jitter on title-bar
// rendering, log noise). 200 chars comfortably covers real IFC
// project names without giving the cache file room to misbehave.
const MAX_CACHED_TITLE_LENGTH = 200


// Pattern matching characters we strip from a cache-hit title before
// promoting it. Defense-in-depth — the rendering layer (React Helmet
// → `document.title`) already escapes text, but cached files come
// from a write boundary we don't fully trust (see
// design/new/glb-model-sharing.md §"Validation and trust"). Filter:
//   - ASCII control characters (U+0000–U+001F, U+007F): nulls,
//     newlines, tabs; could break log lines or other consumers that
//     render the title in non-escaped contexts.
//   - Bidi-override characters (U+202A–U+202E, U+2066–U+2069): used
//     in spoofing attacks ("looks-like-ProjectA.ifc-but-is-evil.exe").
//   - `<` and `>`: belt-and-suspenders against any consumer that
//     forgets to escape; lets the title still read as plain text.
// eslint-disable-next-line no-control-regex
const BLDRS_TITLE_STRIP_PATTERN = /[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069<>]/g


/**
 * Return a file-derived name (cache-hit title, glTF scene/node name…)
 * safe for promotion to `model.name` / `Name.value`. Strips control /
 * bidi / markup characters, trims whitespace (a whitespace-only name
 * carries no signal and would otherwise block downstream fallbacks),
 * caps length, treats empty and non-string inputs as "no usable name"
 * by returning null.
 *
 * @param {*} raw value from `model.userData.bldrsTitle`, `Object3D.name`, …
 * @return {string|null}
 */
function sanitizeCachedTitle(raw) {
  if (typeof raw !== 'string' || raw === '') {
    return null
  }
  const stripped = raw.replace(BLDRS_TITLE_STRIP_PATTERN, '').trim()
  if (stripped === '') {
    return null
  }
  return stripped.length > MAX_CACHED_TITLE_LENGTH ?
    stripped.slice(0, MAX_CACHED_TITLE_LENGTH) :
    stripped
}


// Exported for tests so they can exercise the sanitizer surface
// without going through the full convertToShareModel path.
export {sanitizeCachedTitle as __sanitizeCachedTitleForTest}


/**
 * TODO(pablo): this is a temporary harness to add some stubs to the loaded mesh
 * to have it not crash helpers for the main viewer.
 *
 * @param {Mesh} model
 * @param {object} viewer
 * @param {object} [opts]
 * @param {string|null} [opts.fileName] source filename for root-label
 *   composition (#1595) — e.g. "ISS_stationary.glb". See the root
 *   naming block below.
 * @return {Mesh}
 */
export function convertToShareModel(model, viewer, {fileName = null} = {}) {
  let objIdSerial = 0
  // Whether we found per-vertex IFC expressIDs preserved through the
  // GLB cache round-trip. GLTFExporter renames our `expressID` attribute
  // to `_EXPRESSID` (custom attr → `_`-prefixed, uppercase) on write;
  // GLTFLoader lowercases unknown attribute names on read, so the
  // attribute lands at `geometry.attributes._expressid`. When we see
  // it, we rename back to `expressID` so web-ifc-three's stock
  // `IFCLoader#getExpressId` (which reads `attributes.expressID` at
  // `index.array[3 * faceIndex]`) works without modification — element-
  // level picking is restored on cache-hit models. See
  // design/new/glb-model-sharing.md §"Picking granularity".
  let foundPreservedExpressId = false
  // Same trip for the Conway-direct path's per-vertex `instanceID`
  // attribute (synthetic IfcInstanceMap instance per-PlacedGeometry).
  // Written by GLTFExporter as `_INSTANCEID`, returned by GLTFLoader as
  // `_instanceid`. Rename back so `inferModelCapabilities` can flip
  // `instancePicking` on and `instanceMapFromGeometry` can derive the
  // map from per-vertex attributes — no custom glTF extension needed,
  // three.js's auto-renaming carries the data through verbatim. See
  // design/new/viewer-replacement.md §3b.ii ("For the GLB cache").
  let foundPreservedInstanceId = false

  /**
   * Recursively visit the model and its children to add `expressID` and
   * `type` properties to each.
   *
   * @param {Object3D} obj3d
   * @param {number} depth
   */
  function recursiveDecorate(obj3d, depth = 0) {
    // Next, setup IFC props
    obj3d.type = obj3d.type || 'IFCOBJECT'
    // Standard scenegraph node naming (#1595): three.js loaders carry
    // the source file's node names on `Object3D.name` — GLTFLoader
    // copies glTF `nodes[i].name` (e.g. NASA's ISS_stationary.glb
    // names every node), OBJLoader uses `o`/`g` group names. Surface
    // them through the IFC-shaped `Name`/`LongName` that `reifyName`
    // (NavTree labels) and the Properties panel read, keeping the
    // legacy 'Object' placeholder only for unnamed nodes. Sanitized
    // like the cached title — node names cross the same untrusted-file
    // boundary. Root (depth 0) naming is handled below, after the
    // cache-title hydration that must take precedence.
    if (depth > 0) {
      const nodeName = sanitizeCachedTitle(obj3d.name) ?? 'Object'
      obj3d.Name = obj3d.Name || {value: nodeName}
      obj3d.LongName = obj3d.LongName || {value: nodeName}
    }
    const id = objIdSerial++
    let hasPerVertex = false
    if (obj3d.geometry) {
      // Fast path: this geometry came from a GLB roundtrip and still
      // has the per-vertex IFC expressID under the `_EXPRESSID` →
      // `_expressid` GLTFLoader-lowercased name. Rename back to
      // `expressID` and skip the mesh-level synthetic write below.
      const preserved = obj3d.geometry.attributes._expressid
      if (preserved && preserved.count > 1) {
        obj3d.geometry.setAttribute('expressID', preserved)
        delete obj3d.geometry.attributes._expressid
        foundPreservedExpressId = true
        hasPerVertex = true
      } else if (obj3d.geometry.attributes.expressID?.count > 1) {
        // Already promoted on an earlier visit in THIS walk: `readModel`
        // hoists `children[0].geometry` onto a geometry-less root, so the
        // root and that child share one geometry OBJECT and the walk reaches
        // it twice. The first visit renamed `_expressid` → `expressID` and
        // deleted the source, so without this arm the second visit fell to
        // the synthetic branch below and stamped an `Int8Array(1)` placeholder
        // over real per-vertex identity — which is every merged artifact the
        // user opens, since `GLTFExporter` wraps the writer's bare `Mesh` in
        // an `AuxScene` with no container node between them (#1846). Real
        // per-vertex identity always outranks the placeholder, so the guard is
        // stated as that rule rather than as an aliasing special case.
        hasPerVertex = true
      } else {
        const ids = new Int8Array(1)
        ids[0] = id
        const expressIdAttr = new BufferAttribute(ids, 1)
        // eslint-disable-next-line no-empty-function
        expressIdAttr.onUpload(() => {})
        obj3d.geometry.attributes.expressID = expressIdAttr
      }
      // Independent restore of the per-vertex `instanceID` attribute.
      // The Conway-direct path emits this alongside `expressID`;
      // GLTFExporter serialises it as `_INSTANCEID` (custom attr →
      // `_`-prefixed, uppercase), GLTFLoader returns it as
      // `_instanceid`. Promote back so `inferModelCapabilities` can
      // flip `instancePicking` on and `instanceMapFromGeometry` (run
      // by the cache-hit decoration block in `Loader#load`) can
      // reconstruct the full IfcInstanceMap from per-vertex data
      // alone — no custom glTF extension needed. A cache-hit GLB
      // carrying both `expressID` and `instanceID` was originated
      // under the Conway-direct path; one carrying only `expressID`
      // came from a pre-Conway-direct parse. Same reader handles
      // both; capability inference decides which features apply.
      // See design/new/viewer-replacement.md §3b.ii ("For the GLB cache").
      const preservedInst = obj3d.geometry.attributes._instanceid
      if (preservedInst && preservedInst.count > 1) {
        obj3d.geometry.setAttribute('instanceID', preservedInst)
        delete obj3d.geometry.attributes._instanceid
        foundPreservedInstanceId = true
      }
    }
    // Only set the mesh-level `obj3d.expressID` serial when the geometry
    // does NOT carry per-vertex IDs. Otherwise leave it undefined so
    // CadView's click handler takes the per-vertex branch
    // (`geom.attributes.expressID.getX(geoIndex[3 * faceIndex])`) instead
    // of the wrong fallback that treats `mesh.expressID` as the answer
    // for every face of the mesh.
    if (!hasPerVertex) {
      obj3d.expressID = Number.isSafeInteger(obj3d.expressID) ? obj3d.expressID : id
    }

    if (obj3d.children && obj3d.children.length > 0) {
      obj3d.children.forEach((m) => recursiveDecorate(m, depth + 1))
    }
  }

  recursiveDecorate(model)

  // Cache-hit coordination hydration. The writer stamps both halves of the
  // render-frame mapping — the engine's applied frame and Share's backstop
  // offset — into `scenes[0].extras`, and GLTFLoader auto-copies scene extras
  // onto `scene.userData`, so a cache-hit model arrives with them already at
  // the same `userData` keys a fresh conway parse stamps — one surface across both paths, which is the whole
  // point of Share#1633 item 1. Nothing has to be MOVED here; what has to
  // happen is validation. Like the cached title just below, this value came
  // out of a GLB file, and a GLB file is an untrusted boundary in the
  // originator-share design: a hand-edited artifact could carry any JSON
  // under these keys, and unlike a bad title a bad frame is not visible — it
  // would quietly produce NaN world coordinates in every consumer that
  // inverts it, and a bad offset a model correctly placed somewhere else. Re-validate and drop rather than keep something unusable, so
  // "absent" (which consumers already handle, for pre-conway#702 engines)
  // is the only failure mode they ever see.
  //
  // Runs after the batched-native hydration in `Loader#load`, which merges
  // the GLTF scene's userData onto the model it swaps in — so this one check
  // covers the merged cache-hit model and the hydrated batched one alike.
  //
  // BOTH halves of the mapping are restored, not just the engine frame: on
  // the degraded path where Share's backstop fired, the offset is baked into
  // the cached geometry, so dropping it here would leave a model whose
  // documented inverse reconstructs coordinates displaced by exactly that
  // offset.
  for (const [key, validate] of [
    [APPLIED_COORDINATION_KEY, validAppliedCoordination],
    [COORDINATION_OFFSET_KEY, validCoordinationOffset],
    // The model's place on Earth rides with them (Share#2412); a frozen
    // frame is copied so the model's userData stays a plain object.
    [EARTH_FRAME_KEY, (v) => {
      const frame = validEarthFrame(v)
      return frame ? {...frame} : null
    }],
  ]) {
    if (!model.userData || !(key in model.userData)) {
      continue
    }
    const value = validate(model.userData[key])
    if (value === null) {
      glbInfo(`reader: cached ${key} is not usable; dropping it`)
      delete model.userData[key]
    } else {
      model.userData[key] = value
    }
  }

  // Override for root
  debug().log('Overriding project root name')
  model.type = model.type || 'IFCPROJECT'
  // Cache-hit title hydration. The writer stamps the IFC project
  // title (e.g. "Momentum") into `scenes[0].extras[BLDRS_TITLE_EXTRAS_KEY]`;
  // three.js GLTFLoader auto-copies scene extras into
  // `scene.userData`, so a cache-hit GLB lands here with the title
  // available at `model.userData[BLDRS_TITLE_EXTRAS_KEY]`. We sanitize
  // (strip control / bidi / markup chars, cap length — see
  // `sanitizeCachedTitle`) because the cache file is an untrusted
  // boundary in the originator-share design, then promote to
  // `model.Name`/`model.LongName`/`model.name` BEFORE the
  // `${mimeType} model` fallback below would clobber them — otherwise
  // every cache-hit page title degrades to "glb model" even though
  // the original IFC had a meaningful project name. Live IFC parses
  // miss this branch (no extras on userData) and fall through to the
  // existing Name/LongName logic, which is fed by the IFC parser
  // upstream.
  //
  // Precedence: if the IFC parser already set `model.name` (the live-
  // parse path does, via `statsApi.projectName`), THAT wins — we leave
  // every title-related field as-is. Filling only Name/LongName from
  // a stale `userData.bldrsTitle` while keeping a different
  // `model.name` would split the source of truth between the page
  // title (`name`) and other consumers reading `LongName.value`. A
  // pre-set `model.name` means upstream already decided; trust it.
  // convertToShareModel only runs on the non-IFC branch of Loader#load,
  // so a pre-set `model.name` here always came from the loaded file
  // (GLTFLoader copies the glTF `scenes[n].name` onto the returned
  // scene; OBJLoader similarly). Scrub it with the same sanitizer as
  // the cached title before it reaches the page <title> / NavTree —
  // a name that sanitizes to nothing is treated as absent, which
  // also re-enables the cached-title promotion below.
  if (typeof model.name === 'string' && model.name !== '') {
    model.name = sanitizeCachedTitle(model.name) ?? ''
  }
  const cachedTitle = sanitizeCachedTitle(model.userData?.[BLDRS_TITLE_EXTRAS_KEY])
  const liveNameAlreadySet = (typeof model.name === 'string' && model.name !== '')
  let titleIsCacheStamped = false
  if (cachedTitle && !liveNameAlreadySet) {
    model.Name = model.Name || {value: cachedTitle}
    model.LongName = model.LongName || {value: cachedTitle}
    model.name = cachedTitle
    titleIsCacheStamped = true
  }
  // Standard glTF root naming (#1595): authored scene names are often
  // generic exporter defaults (Blender's "Scene"), so compose the root
  // label as "<sceneName> (<fileName>)" — or the filename alone when
  // the file has no scene name — matching the three.js editor's use of
  // the import filename. Skipped for IFC-derived cache artifacts,
  // where the title IS the real project name: either the bldrsTitle
  // promotion above just ran, or (new-writer artifacts) the scene name
  // GLTFLoader handed us equals the stamped bldrsTitle — appending the
  // source filename there would diverge from the live-parse title.
  const sourceFileName = sanitizeCachedTitle(fileName)
  const titleIsIfcProjectName =
    titleIsCacheStamped || (cachedTitle !== null && model.name === cachedTitle)
  if (sourceFileName && !titleIsIfcProjectName) {
    model.name = (model.name && model.name !== sourceFileName) ?
      `${model.name} (${sourceFileName})` :
      sourceFileName
  }
  // Mirror the composed root name into Name/LongName so the NavTree
  // root and Properties panel show it instead of the generic
  // "<mime> model" placeholder. Everything above is sanitized.
  if (typeof model.name === 'string' && model.name !== '') {
    model.Name = model.Name || {value: model.name}
    model.LongName = model.LongName || {value: model.name}
  }
  model.Name = model.Name || {value: `${model.mimeType} model`}
  model.LongName = model.LongName || {value: `${model.mimeType} model`}
  // This is used for page title and other areas that need a model name, so if it's not
  // useful, set to undefined and we'll use the modelPath later instead.
  if (model.name === undefined || model.name === null || model.name === '') {
    model.name = model.LongName?.value ?? model.Name?.value
    if (model.name === undefined || model.name === null || model.name === '') {
      model.name = undefined
    }
  }

  // With a viewer per open, the viewer's one manager, patched for this model
  // below. With one viewer for the page (open-t200 slice 2d) the viewer has
  // no idle engine and so no manager, and a second mesh model's patches would
  // overwrite the first's: the model gets one of its own (layering.md §4.1).
  model.ifcManager = viewer?.IFC?.loader?.ifcManager ?? makeMeshModelManager()
  model.ifcManager.getSpatialStructure = () => {
    return model
  }

  // Cache-hit hydration for BLDRS_spatial_tree. When the GLTFLoader
  // plugin decoded the extension it parked the tree on
  // `model.userData.bldrsSpatialTree`. Promote it to a model-level
  // method so consumers (`Containers/CadView.jsx#onModel` etc.) can
  // call `model.getSpatialStructure(modelID, withProperties)` and get
  // the real IFC hierarchy without going through the (monkey-patched,
  // shared-across-models) `viewer.IFC.loader.ifcManager` shim above.
  // Live IFC parses miss this branch — they have no extension in their
  // userData — and fall through to the legacy `ifcManager` path.
  //
  // The closure ignores both arguments because a cache artifact holds
  // exactly one model's tree (one IFC per GLB; modelID is always 0 in
  // the consumer at CadView.jsx; properties are pre-serialised into
  // the tree at writer time so `withProperties` has no run-time effect).
  // Args are kept on the signature so the call shape matches
  // `ifcManager.getSpatialStructure(modelID, withProperties)` — callers
  // don't branch on which backend they're hitting.
  const spatialTree = model.userData?.bldrsSpatialTree
  if (spatialTree) {
    model.getSpatialStructure = (_modelID, _withProperties) => spatialTree
    glbVerbose(
      'reader: hydrated NavTree from BLDRS_spatial_tree (' +
      `root expressID=${spatialTree.expressID}, type=${spatialTree.type})`)
  }

  // Cache-hit hydration for BLDRS_element_properties. The reader
  // plugin parked a lazy per-entity payload on
  // `model.userData.bldrsElementProperties` (block-indexed container
  // bytes + `getRecord`/`getPsetIds` accessors). Promote it to
  // `model.getItemProperties(id)` and `model.getPropertySets(id)` so
  // the Properties panel (`Components/Properties/Properties.jsx`,
  // `Components/Properties/itemProperties.jsx`) renders on cache-hit
  // without touching the (shared, parser-stateless) `ifcManager`.
  //
  // First call to either method decodes the payload's header index;
  // each record block inflates only when one of its entities is
  // requested (LRU-cached). A load that never opens the Properties
  // panel pays nothing, and no call ever materialises the whole
  // closure — which is what keeps >512MiB-JSON models (over V8's max
  // string length) working at all. See `bldrsElementProperties.js`.
  //
  // Signature note: the closures take one arg (expressID), matching
  // `web-ifc-three.IFCModel.getItemProperties(id)` / `getPropertySets(id)`
  // — NOT the underlying ifcManager's (modelID, expressID, ...) form.
  // Consumers call `model.getItemProperties(refId)` directly; the
  // modelID is implicit per cached artifact (one IFC per GLB).
  //
  // Capture wrote shallow item properties (refs as `{type:5, value:id}`).
  // `getPropertySets` returns the array of pset objects looked up
  // from the propertySets index, matching the existing consumer
  // expectation in Properties.jsx#createPsetsList.
  const elementProperties = model.userData?.bldrsElementProperties
  if (elementProperties && typeof elementProperties.getRecord === 'function') {
    model.getItemProperties = (expressID) => elementProperties.getRecord(expressID)
    model.getPropertySets = (expressID) => {
      return elementProperties.getPsetIds(expressID)
        .map((pid) => elementProperties.getRecord(pid))
        .filter((p) => p !== null && p !== undefined)
    }
    glbVerbose(
      'reader: hydrated Properties panel from BLDRS_element_properties ' +
      `(${elementProperties.compressed.byteLength}B compressed; ` +
      'decode on first access)')
  }

  // Cache-hit fallback for anonymous geometry pieces (conway#387). The
  // element-properties table above only holds entities reachable from
  // spatial-tree nodes; the ids a below-product pick or permalink names
  // (faces / solids from `BLDRS_face_ids.geometryExpressIds`) aren't in
  // it. The face_ids extension carries their identity ({type, name}) in a
  // small side table — layer it under whatever `getItemProperties` surface
  // exists so transient-row labels ("Face #6321") and the Properties
  // panel's Type row resolve without a live parser. The synthesized shape
  // mirrors Conway's arbitrary-id fallback ({expressID, type, Name}).
  const geometryItemIdentities = model.userData?.bldrsFaceIds?.geometryItemIdentities
  if (geometryItemIdentities && typeof geometryItemIdentities === 'object') {
    const priorGetItemProperties = model.getItemProperties
    model.getItemProperties = async (expressID) => {
      let found
      try {
        found = typeof priorGetItemProperties === 'function' ?
          await priorGetItemProperties.call(model, expressID) :
          undefined
      } catch {
        found = undefined
      }
      if (found !== undefined && found !== null) {
        return found
      }
      const identity = geometryItemIdentities[expressID]
      if (!identity) {
        return found
      }
      const IFC_LABEL_TYPE = 1
      return {
        expressID,
        type: identity.type,
        Name: {type: IFC_LABEL_TYPE, value: identity.name ?? ''},
      }
    }
    glbInfo(
      'reader: hydrated anonymous-geometry identities from BLDRS_face_ids ' +
      `(${Object.keys(geometryItemIdentities).length} distinct geometry ids)`)
  }
  // Only override the manager's stock `getExpressId` for genuinely
  // unstructured models (OBJ / STL / direct .glb upload — no per-vertex
  // expressID attribute on any mesh). When the model came from our IFC→
  // GLB cache, the renamed `expressID` attribute restored above lets
  // web-ifc-three's stock implementation work correctly. The previous
  // unconditional override polluted the manager globally — every
  // subsequent pick on any model returned `geom.id` until page refresh.
  if (!foundPreservedExpressId) {
    model.ifcManager.getExpressId = (geom, faceNdx) => {
      debug().log('getExpressId, geom, facedNdx', geom, faceNdx)
      return geom.id
    }
  } else {
    glbVerbose('reader: picking source = per-vertex _EXPRESSID (preserved through GLB cache)')
  }
  if (foundPreservedInstanceId) {
    glbVerbose('reader: per-instance source = per-vertex _INSTANCEID (preserved through GLB cache)')
  }

  model.getIfcType = (eltType) => eltType

  return model
}


/**
 * @param {Function} loader
 * @param {string|Buffer} modelData
 * @param {string} basePath
 * @param {boolean} isLoaderAsync
 * @param {boolean} isIfc
 * @param {object} viewer passed to convertToShareModel and optionally to fixupCb
 * @param {Function} [fixupCb] to modify the model
 * @param {Function} [onProgress] progress callback for IFC loading
 * @param {object} [parseOptions] passed to an IFC/STEP loader's `parse` as
 *   its options (`ShareIfcLoader#parse`: `onIndexed`, `onFirstMesh`,
 *   `signal`, `report`, `engine`, `entryHint`), all but `ctx`, the load's
 *   context, which a BLDLoader takes instead
 * @return {object}
 */
export async function readModel(
  loader, modelData, basePath, isLoaderAsync, isIfc, viewer, fixupCb, onProgress, parseOptions = {}) {
  let model
  // GLTFLoader is unique so far in using an onLoad and onError.
  // TODO(pablo): GLTF also generates errors for texture loads, but
  // that seems to be deep in the promise stack within the loader.
  if (loader instanceof GLTFLoader) {
    // What the artifact's readers tell the user (a properties payload this
    // version no longer reads) goes to the load's reporter, which shows it
    // for the model on screen (LoadReporter#alert).
    loader.onBldrsAlert = (message) => parseOptions.report?.alert?.(message)
    // Inflating and parsing a GLB is a stage of its own. Without this line a
    // cache hit's whole parse, and its heap (+1 GB on PSB), was reported
    // under whatever stage came before, "Hashing model" (Share#2101).
    if (onProgress) {
      onProgress('Parsing model data...')
    }
    if (isBldrsGlbContainer(modelData)) {
      model = await parseBldrsGlbContainer(loader, modelData)
    } else {
      const gltf = await new Promise((resolve, reject) => {
        try {
          loader.parse(modelData, './', (m) => {
            resolve(m)
          }, (err) => {
            reject(new Error(`Loader error during parse: ${err}`))
          })
        } catch (e) {
          reject(new Error(`Unhandled error in parse ${e}`))
        }
      })
      stampGlbCompressionMode(gltf)
      model = gltf
    }
  } else if (isLoaderAsync) {
    debug().log(`async loader(->) parsing data:`, loader, modelData)
    const {ctx: loadCtx, ...ifcParseOptions} = parseOptions
    if (isIfc && onProgress) {
      model = await loader.parse(modelData, onProgress, undefined, ifcParseOptions)
    } else {
      if (onProgress) {
        onProgress('Parsing model data...')
      }
      // A `.bld` assembly's nested loads each take this load's `ctx.child`:
      // its report, an engine port under the object's own key, its root and a
      // state writer that drops everything (BLDLoader#parse); no other async
      // loader takes options.
      model = await (loader instanceof BLDLoader ?
        loader.parse(modelData, basePath, {ctx: loadCtx ?? null}) :
        loader.parse(modelData, basePath))
    }
  } else {
    debug().log(`sync loader(->) parsing data:`, loader, modelData)
    if (onProgress) {
      onProgress('Processing model data...')
    }
    model = loader.parse(modelData, basePath)
  }

  if (!model) {
    // For IFC/async (Conway) loads, ShareIfcLoader.parse stashes the real
    // engine failure on `viewer.IFC.ifcLastError` before returning a falsy
    // model (it only re-throws OOM-classified errors; everything else is
    // caught and returned as null). Surfacing that captured error here —
    // instead of a blanket 'Loader could not read model' — does two things:
    //   (1) lets `isOutOfMemoryError` route constrained-device memory
    //       failures into the OOM "device too constrained" UX, and
    //   (2) gives Sentry the true Conway error for grouping instead of
    //       collapsing every failure into one opaque bucket (SHARE-RS,
    //       11k+ events, ~100% old Android — the generic message hid the
    //       actual cause from triage).
    // Non-IFC loaders never set `ifcLastError`, so they keep the generic
    // message. Mirrors the (now unreachable-for-IFC) fallback in `load()`.
    const lastErr = (isIfc && viewer && viewer.IFC && viewer.IFC.ifcLastError) ||
      new Error('Loader could not read model')
    throw markIfOutOfMemory(lastErr)
  }

  if (fixupCb) {
    if (onProgress) {
      onProgress('Applying model fixups...')
      // The fixups are synchronous (a GLB hit's hydration is seconds of it
      // on a large model), so without a paint first the snackbar keeps
      // showing the previous stage until they are done (Share#2101).
      await yieldForPaint()
    }
    // The load's root, for a fixup that hangs view resources on it (a
    // splat's SparkRenderer, loader/splats.js).
    model = fixupCb(model, viewer, {root: parseOptions.root ?? null})
  }

  // TODO(pablo): generalize our handling to multi-mesh
  if (model.geometry === undefined) {
    assertDefined(model.children)
    // E.g. samba-dancing.fbx has Bones for child[0] and 2 meshes after
    for (let i = 0, n = model.children.length; i < n; i++) {
      const obj = model.children[i]
      // A `THREE.BatchedMesh`'s `.geometry` is its internal PACKED buffer —
      // every shape in un-instanced local space (which, for models whose
      // shapes carry building-scale local coords like Schependomlaan, spans
      // the whole site, ~830m). Hoisting it onto the Group root makes
      // `Box3.setFromObject` read that instead of recursing into the
      // instance-placed children, so fit-to-frame zooms miles out. The
      // batched Group has no single representative geometry — leave
      // `model.geometry` undefined and let bounds recurse to the children.
      if (obj.geometry && !obj.isBatchedMesh) {
        model.geometry = obj.geometry
        break
      }
    }

    // TODO(pablo): temporarily removed to get glb working, but seems to work
    // pretty well.  This involved hardening other uses of .geometry
    // assert(model.geometry !== undefined, 'Could not find geometry to work with in model')
    // This is too chatty.
    // console.warn('Could not identify default mesh to use for some operations')
  }

  return model
}


// Route types that name an archive, resolved by content in `load`.
const ARCHIVE_LOADER_TYPES = new Set(['zip', 'ifczip'])

// The zip signatures' length (`zipArchive.js#looksLikeZipBytes`).
const ZIP_SIGNATURE_BYTES = 4


/**
 * @param {string|ArrayBuffer|Uint8Array|Blob} modelData the download: bytes,
 *   or the OPFS File itself for a streaming open
 * @return {Promise<boolean>} whether it is a zip archive
 */
async function isZipDownload(modelData) {
  if (modelData instanceof ArrayBuffer || ArrayBuffer.isView(modelData)) {
    return looksLikeZipBytes(modelData)
  }
  if (modelData instanceof Blob) {
    return looksLikeZipBytes(await modelData.slice(0, ZIP_SIGNATURE_BYTES).arrayBuffer())
  }
  return false
}


/**
 * The loader tuple for an archive's inner model. A part-21 model behind the
 * IFC arm (a `.ifczip`, or a STEP inside one) keeps its loader, retagged, as
 * it always has; anything else gets its own arm.
 *
 * @param {object} loader the route's loader
 * @param {string} type the inner model's format tag
 * @param {object} viewer
 * @return {Promise<Array>} `[loader, isLoaderAsync, isFormatText, isIfc, fixupCb]`
 */
function retypeLoader(loader, type, viewer) {
  if (loader === viewer?.ifcLoader && PART21_LOADER_TYPES.has(type)) {
    loader.type = type
    return Promise.resolve([loader, true, false, true, undefined])
  }
  return findLoader(`model.${type}`, viewer)
}


/**
 * @param {string} pathname
 * @param {object} viewer
 * @return {Function|undefined}
 */
async function findLoader(pathname, viewer) {
  let extension
  try {
    extension = Filetype.getValidExtension(pathname)
    debug().log('Loader#findLoader, extension:', extension)
  } catch (e) {
    // TODO(pablo): need to think thru a better way to do content sniffing
    if (e instanceof Filetype.FilenameParseError) {
      extension = await Filetype.guessType(pathname)
      if (extension === null) {
        throw new Error(`Could not guess filetype for ${pathname}`)
      }
      debug().log('Loader#findLoader, hit path parse exception, guessed extension:', extension)
    } else {
      throw e
    }
  }
  let isLoaderAsync = false
  let isFormatText = false
  let isIfc = false
  let loader
  let fixupCb
  switch (extension) {
    case 'adf': {
      // Align ClinCheck dental scan; the parser and three.js loader are
      // vendored under loader/adf/. See loader/adf.js for what the wrapper
      // and fixup adapt.
      loader = newAdfLoader()
      fixupCb = adfToThree
      isFormatText = false
      break
    }
    case 'bld': {
      loader = new BLDLoader(viewer)
      // `parse` is async — it awaits one nested `load()` per referenced
      // object — so `readModel` must await it. As a sync loader its promise
      // was read as the model, and `assertDefined(model.children)` threw
      // while the children were still loading (#1839).
      isLoaderAsync = true
      isFormatText = true
      break
    }
    case 'fbx': {
      loader = new FBXLoader()
      break
    }
    case 'step':
    case 'stp':
    case 'ifc':
    case 'ifczip': {
      // A `.ifczip` shares this arm and is unwrapped to the model inside it
      // before `readModel` (`load`, beside the gzip net; `modelArchive.js`).
      // ShareIfcLoader (`src/loader/ShareIfcLoader.js`) is wired
      // up as `viewer.ifcLoader` at viewer construction (see
      // `src/viewer/ShareViewer.js`). It owns the Conway-direct parse
      // entry point that `readModel` invokes below. The fork's
      // wit-three IFCLoader at `viewer.IFC.loader` is left untouched
      // because fork-side consumers (IfcClipper, ClippingEdges, fills,
      // glTF exporter) still reach for `.loader.ifcManager.{subsets,
      // createSubset, parser.optionalCategories, state}`.
      // With no viewer (the session layer's headless run under Node,
      // src/session/headless.test.js) the load makes its own, as every load
      // will once the loader builds its own loaders (layering.md §4.3).
      loader = viewer?.ifcLoader ?? new ShareIfcLoader({ifc: {}})
      isLoaderAsync = true
      // TODO(pablo): true should work but currently causes IFCLoader to fail
      isFormatText = false
      isIfc = true
      break
    }
    case 'nrrd': {
      // A volume (CT, MR) — opened directly, or as the NRRD a zip of DICOM
      // slices was stacked into at the upload seam (`loader/dicom.js`).
      // NRRDLoader returns a `Volume`, not an Object3D; the fixup puts its
      // voxels in a 3D texture on a ray-marched box (`loader/nrrd.js`).
      loader = new NRRDLoader()
      fixupCb = nrrdToThree
      isFormatText = false
      break
    }
    case 'zip': {
      // A container, not a format: `load` resolves the model inside after the
      // download (`modelArchive.js#unwrapHostedArchive`) and retypes the load
      // to it. Nothing should ever reach this parse.
      loader = {
        parse: () => {
          throw new Error('Loader#findLoader: an archive reached the parser unopened')
        },
      }
      isFormatText = false
      break
    }
    case 'obj': {
      loader = new OBJLoader
      fixupCb = objToThree
      isFormatText = true
      break
    }
    case 'pdb': {
      loader = new PDBLoader
      fixupCb = pdbToThree
      isFormatText = true
      break
    }
    case 'ksplat':
    case 'ply':
    case 'sog':
    case 'splat':
    case 'spz': {
      // Gaussian splat formats via Spark (see src/loader/splats.js and
      // issue #1726). The shim's async parse decodes bytes to a
      // SplatMesh; the fixup wraps it into the Share model Group and
      // installs the scene-level SparkRenderer that draws it.
      loader = newSplatLoader(extension)
      isLoaderAsync = true
      isFormatText = false
      fixupCb = splatsToThree
      break
    }
    case 'stl': {
      loader = new STLLoader
      fixupCb = stlToThree
      isFormatText = false
      break
    }
    case 'usd':
    case 'usda':
    case 'usdc':
    case 'usdz': {
      // One arm for the whole family: USDLoader.parse sniffs the actual
      // variant from the bytes (crate magic → USDC, zip magic → USDZ,
      // otherwise USDA text), so the URL extension only needs to route
      // here. Keep isFormatText false even for .usda — parse() takes the
      // ArrayBuffer and does its own decode. The composer applies stage
      // `upAxis` and `metersPerUnit` itself, and returns a Group whose
      // prim names ride on Object3D.name, which convertToShareModel
      // mirrors into Name/LongName for the NavTree.
      loader = new USDLoader()
      break
    }
    case 'xyz': {
      loader = new XYZLoader
      fixupCb = xyzToThree
      isFormatText = true
      break
    }
    case 'glb':
    case 'gltf': {
      loader = newGltfLoader()
      fixupCb = glbToThree
      break
    }
    /*
    case '3dm': {
      isLoaderAsync = true
      loader = {
        parse: async function(data, path, onLoad, onError) {
          await new Promise((resolve, reject) => {
            const innerLoader = new Rhino3dmLoader()
            innerLoader.setLibraryPath('https://cdn.jsdelivr.net/npm/rhino3dm@7.15.0/')
            try {
              innerLoader.parse(data, (m) => {
                debug().log('Loader#readModel: promise: model:', m)
                resolve(m)
              }, (err) => {
                debug().log('Loader#readModel: promise: error:', err)
                reject(`Loader error during parse: ${err}`)
              })
            } catch (e) {
              reject(`Unhandled error in parse ${e}`)
            }
          })
        }
      break
    }
    */
    default: throw new Error(`Unsupported filetype; ${extension}`)
  }
  // Reported to GA
  loader.type = extension
  return [loader, isLoaderAsync, isFormatText, isIfc, fixupCb]
}


/**
 * Construct the GLTFLoader used for .glb/.gltf loads.
 *
 * Registers `ExtBldrsPropertiesPayload` so cached Bldrs GLB artifacts (see
 * design/new/glb-model-sharing.md) expose their gzipped properties payload
 * on `gltf.scene.userData.bldrsPayload`.
 *
 * Both decoders are ALWAYS wired, whatever the `glbDraco` / `glbMeshopt`
 * flags say: those flags gate what the cache WRITER produces, but this
 * loader also opens files the user brings — a Share export compressed
 * from the Export tab (#1842), or any third-party GLB — and a
 * `KHR_draco_mesh_compression` / `EXT_meshopt_compression` file with no
 * decoder registered fails the load outright ("setMeshoptDecoder must be
 * called before loading compressed files"; "No DRACOLoader instance
 * provided" — the #1837 smoke). Gating on the flag only ever saved the
 * cost of an idle decoder: `DRACOLoader` fetches its wasm on the first
 * Draco primitive, not at construction, and `MeshoptDecoder.ready` is
 * awaited by GLTFLoader only when a view is tagged. Three 0.135's DRACO
 * regression is resolved by the r184 upgrade (PR #1514).
 *
 * Exported for `Loader.gltfDecoders.test.js`.
 *
 * @return {GLTFLoader}
 */
export function newGltfLoader() {
  const loader = new GLTFLoader()
  loader.register((parser) => new ExtBldrsPropertiesPayload(parser))
  loader.register((parser) => new BldrsSpatialTreeReader(parser))
  // A legacy properties payload is alerted through the load's reporter, set
  // per load as `onBldrsAlert` (readModel): this loader is made per load.
  loader.register((parser) => new BldrsElementPropertiesReader(parser, {
    onAlert: (message) => loader.onBldrsAlert?.(message),
  }))
  loader.register((parser) => new BldrsFaceIdsReader(parser))
  loader.register((parser) => new BldrsInstanceTablesReader(parser))
  loader.setDRACOLoader(getDracoLoader())
  loader.setMeshoptDecoder(MeshoptDecoder)
  return loader
}


// One DRACOLoader for the page. Once it has decoded anything it owns up to
// four Web Workers and a decoder blob URL, and nothing here ever calls
// `dispose()` — a GLTFLoader is made per load (per `.bld` child, even), so a
// per-loader instance would leak a worker pool per Draco file opened (#1837
// codex round 9). Shared, the pool is paid for once; GLTFLoader only reads
// from it.
let sharedDracoLoader = null


/**
 * @return {DRACOLoader} the page's one DRACO decoder, created on first use
 */
function getDracoLoader() {
  if (!sharedDracoLoader) {
    sharedDracoLoader = new DRACOLoader()
    sharedDracoLoader.setDecoderPath('/static/js/draco/')
    // No setDecoderConfig({type: 'wasm'}): three r187 deprecated it (removal
    // in r194) and picks the wasm decoder by default wherever WebAssembly
    // exists, which is what that call asked for.
  }
  return sharedDracoLoader
}


/**
 * Computes progress and calls given onProgress handler
 *
 * Emits a structured 'download' event (same shape as conway's
 * ProgressEvents, see loader/loadProgress.js) when axios knows the total,
 * so the backdrop is determinate during download too; falls back to the
 * legacy MB string otherwise.
 *
 * @param {Event} progressEvent
 * @param {Function} onProgress
 */
function onDownloadProgressHandler(progressEvent, onProgress) {
  if (Number.isFinite(progressEvent.loaded)) {
    const loadedBytes = progressEvent.loaded
    if (Number.isFinite(progressEvent.total) && progressEvent.total > 0) {
      onProgress({
        phase: 'download',
        completed: loadedBytes,
        total: progressEvent.total,
        unit: 'bytes',
      })
      return
    }
    // eslint-disable-next-line no-magic-numbers
    const loadedMegs = (loadedBytes / (1024 * 1024)).toFixed(2)
    debug().log(`Loader#loadModel$onProgress, ${loadedBytes} bytes`)
    onProgress(`${loadedMegs} MB`)
  }
}


// NotFoundError moved to its own module (notFoundError.js) so urls.js can
// throw it; re-exported here for existing imports.
export {NotFoundError} from './notFoundError'


/**
 * Look up a cached Bldrs GLB artifact in OPFS for a given source file. Returns
 * the GLB `File` if present, or `null` if no artifact has been generated yet
 * (or has a mismatched schema/source hash). Never throws; failures resolve to
 * null so the caller falls back to the IFC path.
 *
 * Design: design/new/glb-model-sharing.md §"Caching and lookup".
 *
 * @param {object} cacheKeyArgs Output of a sourceCacheKey adapter
 *   ({ns1, ns2, ns3, sourcePath, sourceHash}).
 * @param {object} state the calling load's state writer (`ctx.state`): an
 *   OPFS read can outlive its load, so the publish below goes through it.
 * @param {string} kindLabel Source kind of the model this artifact came from
 *   ('github' | 'local' | 'upload' | 'external'), carried onto the published
 *   slot as the analytics dimension — see the publish below.
 * @return {Promise<{file: File, sourceBytes: (number|null)}|null>} the
 *   artifact, and the source size its writer stamped (null when absent)
 */
async function tryLoadCachedGlb(cacheKeyArgs, state, kindLabel) {
  try {
    // Schema version varies with the active flag state — compression mode
    // AND the batched-native layout flag — so a flag-off reader never picks
    // up a flag-on writer's bytes (and vice versa). One spec helper keeps
    // this lookup and the writer's key derivation in agreement; see
    // glbCompress.js#activeArtifactSpec.
    const {schemaVer, mode: requestedMode} = activeArtifactSpec()
    const key = glbCacheKey({...cacheKeyArgs, schemaVer})
    const exists = await doesFileExistInOPFS(
      key.originalFilePath, key.commitHash, key.owner, key.repo, key.branch)
    if (!exists) {
      return null
    }
    const file = await readModelByPathFromOPFS(
      key.originalFilePath, key.commitHash, key.owner, key.repo, key.branch)
    if (!file) {
      return null
    }
    // Verify the cached artifact's compression mode matches what the
    // user asked for. The schema-suffix filename partitioning is the
    // first line of defense; this is the second — it catches stale
    // artifacts written by an earlier code revision (pre-mode-byte) or
    // pollution in the OPFS slot. On mismatch we treat it as a miss
    // so the IFC parse path runs and the writer rewrites a correct
    // artifact.
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (!isBldrsGlbContainer(bytes)) {
      glbInfo('reader: found OPFS file but it is not a Bldrs container; treating as miss')
      return null
    }
    // The mode byte is a header field, so the mismatch check costs one
    // DataView read and must happen BEFORE anything walks the payload — a
    // mismatched artifact is a miss whatever its chunks say.
    const cachedMode = readGlbContainerHeader(bytes).mode
    if (cachedMode !== requestedMode) {
      glbInfo(
        `reader: cached artifact mode mismatch (cached=${cachedMode || 'none'}, ` +
        `requested=${requestedMode || 'none'}); treating as miss`)
      return null
    }
    // JSON halves only. On a v3 (gzipped) artifact this inflates the ~900 KB
    // JSON member and leaves the ~20 MB BIN member alone, so the hit path
    // does not pay for an inflation that `parseBldrsGlbContainer` is about
    // to do properly a moment later (`glbContainer.js` module doc).
    const {prefixes} = await readGlbContainerJsonPrefixes(bytes)
    // Empty artifacts are a poisoned HIT: the writer used to cache a
    // 0-mesh scene after a failed extract, and every later load skipped
    // the source parse. Evict so this load (and the next) re-parse.
    if (!glbChunksHaveRenderableGeometry(prefixes)) {
      glbInfo('reader: cached artifact has no geometry; evicting and treating as miss')
      try {
        await deleteFileFromOPFS(
          key.originalFilePath, key.commitHash, key.owner, key.repo, key.branch)
      } catch (evictError) {
        glbInfo('reader: could not evict empty artifact:', evictError)
      }
      return null
    }
    // A HIT is an export just as much as a fresh write is: the file that
    // just passed every check IS what the Export section hands the user, and
    // no writer will run on this load to publish it. Set only here, past the
    // container/mode/geometry checks, so the slot never points at an
    // artifact this same function is about to treat as a miss, and only for
    // the load that is still current (glbArtifactPublish.js).
    // Design: design/new/glb-export-premium.md §1.2.
    publishGlbArtifact(state, {
      cacheKeyArgs,
      schemaVer,
      writtenAt: file.lastModified || Date.now(),
      // The CATEGORICAL source kind, which is what `export_model` reports as
      // `source_kind`. The cache key's `ns1` beside it looks like the same
      // thing and is not: for GitHub it is the repo owner (a login, in an
      // analytics event) and for every other adapter the constant
      // 'BldrsLocalStorage', so it is leaky and uninformative at once
      // (#1834). Published from here as well as from the writer, because a
      // cache-hit load never runs a writer.
      kindLabel,
    })
    return {file, sourceBytes: stampedSourceBytes(prefixes)}
  } catch (e) {
    glbInfo('reader: lookup failed, falling back to source path:', e)
    return null
  }
}


/**
 * The source size the writer stamped into a cached artifact
 * (glbExport.js#BLDRS_SOURCE_BYTES_EXTRAS_KEY), read from the JSON prefixes
 * `tryLoadCachedGlb` already holds, so a hit knows it before the parse and
 * the model line can carry it. Validated: the artifact is an untrusted
 * boundary. Null for an artifact that predates the stamp, or any doubt.
 *
 * @param {Uint8Array[]} prefixes chunk JSON prefixes (readGlbContainerJsonPrefixes)
 * @return {number|null}
 */
export function stampedSourceBytes(prefixes) {
  try {
    const json = parseGlbJsonChunk(prefixes[0])
    return validSourceBytes(json?.scenes?.[0]?.extras?.[BLDRS_SOURCE_BYTES_EXTRAS_KEY])
  } catch {
    return null
  }
}


/**
 * Swap the loader tuple from IFC to GLB. Used by the GLB cache skip-path
 * once we've confirmed a cached artifact exists for the source.
 *
 * @param {object} viewer
 * @return {[object, boolean, boolean, boolean, Function]} loader tuple
 *   matching findLoader's return: [loader, isLoaderAsync, isFormatText,
 *   isIfc, fixupCb].
 */
function swapToGlbLoader(viewer) {
  const loader = newGltfLoader()
  loader.type = 'glb'
  // Element-level picking on cache-hit GLB is now handled by the
  // capability-driven path in `ShareViewer#setSelection` /
  // `#highlightIfcItem`: `inferModelCapabilities` promotes
  // `expressIdPicking` on the loaded model (it has per-vertex
  // `expressID` from the IFC→GLB cache round-trip), and
  // `attachElementSubsets` gives the model a `createSubset` method
  // that synthesises the selection / preselection meshes directly
  // from the per-vertex attribute. No need to fake `viewer.IFC.type`, which
  // nothing reads, and which a load must not write: the viewer outlives its
  // models under one viewer for the page (loadersWriteNoViewer.test.js).
  return [loader, false /* isLoaderAsync */, false /* isFormatText */, false /* isIfc */, glbToThree]
}


/**
 * Parse a Bldrs GLB container (see `glbContainer.js`) into the shape
 * GLTFLoader normally returns: `{scenes: [Group]}` so the downstream
 * `glbToThree` fixupCb extracts the single merged Group as the model.
 *
 * Each container chunk is itself a valid GLB; we parse them one at a time
 * with the supplied GLTFLoader and add each chunk's scene to a shared
 * parent Group. Complex IFCs typically split into multiple chunks
 * because conway's GeometryConvertor segments output by buffer-size
 * budget; without this we'd render only the first chunk.
 *
 * @param {GLTFLoader} loader
 * @param {ArrayBuffer|Uint8Array} containerBytes
 * @return {Promise<{scenes: object[]}>}
 */
async function parseBldrsGlbContainer(loader, containerBytes) {
  const {chunks, mode, version} = await unpackGlbContainer(containerBytes)
  glbInfo(
    `reader: unpacked Bldrs container v${version} — ${chunks.length} GLB chunk(s), ` +
    `mode=${mode || 'none'}`)
  const merged = new Group()
  // What each chunk's own glTF says it was compressed with, OR-ed across the
  // chunks. Belt to the header's braces: the header records what the WRITER
  // applied, the extension list records what the FILE needs, and it is the
  // file that the per-vertex-id trust decision is really about (#1847).
  let chunkCodecMode = null
  for (let i = 0; i < chunks.length; i++) {
    const chunkAb = chunks[i]
    const gltf = await new Promise((resolve, reject) => {
      try {
        loader.parse(chunkAb, './', (m) => resolve(m), (err) => {
          reject(new Error(`Loader error parsing chunk ${i}: ${err}`))
        })
      } catch (e) {
        reject(new Error(`Unhandled error parsing chunk ${i}: ${e}`))
      }
    })
    // Bubble extension data parked on the chunk's scene by GLTFLoader
    // plugins (`bldrsSpatialTree`, `bldrsPayload`, …) up to the merged
    // wrapper. Otherwise `convertToShareModel` and
    // `inferModelCapabilities` — which inspect `model.userData` on the
    // root we return — would miss it. With multiple chunks the last
    // one wins (per-chunk extensions clobber the merged userData in
    // load order); today the writer only emits one chunk.
    if (gltf.scene?.userData) {
      Object.assign(merged.userData, gltf.scene.userData)
    }
    chunkCodecMode = chunkCodecMode || glbCompressionModeFromExtensions(gltf.parser?.json?.extensionsUsed)
    if (gltf.scenes && gltf.scenes.length > 0) {
      for (const s of gltf.scenes) {
        merged.add(s)
      }
    } else if (gltf.scene) {
      merged.add(gltf.scene)
    }
  }
  // Stash the compression mode on the merged userData so downstream
  // decoration (`convertToShareModel`) can decide whether per-vertex
  // `_EXPRESSID` / `_INSTANCEID` is trustworthy. DRACO quantises
  // integer attributes (16-bit ceiling) and Meshopt welds shared
  // vertices — both silently corrupt per-vertex IDs. The face_ids
  // path bypasses both, but the legacy per-vertex fallback must NOT
  // run on compressed artifacts.
  //
  // Written AFTER the chunk loop, because the `Object.assign` above bubbles
  // each chunk scene's userData onto this same object and would otherwise be
  // free to clobber it.
  merged.userData.bldrsCompressionMode = mode || chunkCodecMode
  return {scenes: [merged]}
}


/**
 * Record the codec a freshly-parsed bare GLB declares, on every scene it
 * produced, so `restoreCacheHitPicking` can see it exactly as it sees a
 * container's header-derived mode.
 *
 * This is the arrival path a downloaded export takes — no container, so no
 * header, so no mode, so per-vertex ids read as trustworthy on a file the
 * user compressed themselves (#1847). `glbToThree` hands the caller
 * `scenes[0]`, but stamping all of them keeps the two in step should that
 * ever pick a different one.
 *
 * @param {object} gltf The GLTFLoader parse result
 */
function stampGlbCompressionMode(gltf) {
  const mode = glbCompressionModeFromExtensions(gltf?.parser?.json?.extensionsUsed)
  if (mode === null) {
    return
  }
  for (const scene of gltf.scenes || []) {
    scene.userData.bldrsCompressionMode = mode
  }
}


/**
 * Walk a Three.js scene and return a one-shot summary: node count, mesh
 * count, vertex count, world-space bounds, and the magnitude of the offset
 * between the bounds center and the world origin. Used post-parse to
 * diagnose why a cached GLB might not appear in the viewport.
 *
 * @param {object} root Three.js Object3D / Group / Scene
 * @return {{nodes:number, meshes:number, vertices:number, boundsStr:string, centerOffsetStr:string, centerOffsetMag:number}}
 */
function summarizeGlbScene(root) {
  let nodes = 0
  let meshes = 0
  let vertices = 0
  const bounds = new Box3()
  bounds.makeEmpty()
  root.traverse((obj) => {
    nodes++
    if (obj instanceof Mesh) {
      meshes++
      const posAttr = obj.geometry?.attributes?.position
      if (posAttr) {
        vertices += posAttr.count
        const meshBounds = new Box3().setFromObject(obj)
        if (!meshBounds.isEmpty()) {
          bounds.union(meshBounds)
        }
      }
    }
  })
  const center = new Vector3()
  if (!bounds.isEmpty()) {
    bounds.getCenter(center)
  }
  const size = new Vector3()
  if (!bounds.isEmpty()) {
    bounds.getSize(size)
  }
  const fmt = (v) => v.toExponential(2)
  const boundsStr = bounds.isEmpty() ?
    'empty' :
    `size=(${fmt(size.x)},${fmt(size.y)},${fmt(size.z)})`
  const centerOffsetMag = center.length()
  const centerOffsetStr = bounds.isEmpty() ?
    'n/a' :
    `(${fmt(center.x)},${fmt(center.y)},${fmt(center.z)})`
  return {nodes, meshes, vertices, boundsStr, centerOffsetStr, centerOffsetMag}
}


/**
 * Build the cacheKeyArgs for a non-GitHub source kind after we've computed
 * the content sha. Returns null for an unrecognised kindLabel so the caller
 * can skip the lookup cleanly.
 *
 * @param {string} kindLabel 'local' | 'upload' | 'external'
 * @param {string} path The path/URL the loader was invoked with.
 * @param {string} contentSha Hex digest of the source bytes.
 * @return {object|null}
 */
function buildNonGitHubCacheArgs(kindLabel, path, contentSha) {
  if (kindLabel === 'local') {
    // Locally-hosted files use the path as-is for OPFS (with leading slash
    // stripped). Fallback name avoids an empty sourcePath for `/`.
    const filePath = path.replace(/^\//, '') || 'model'
    return localCacheKey({filePath, contentSha})
  }
  if (kindLabel === 'upload') {
    // Uploads carry a UUID in the path; reuse the path tail as the file name.
    const tail = path.split('/').pop() || 'upload'
    return uploadCacheKey({filePath: tail, contentSha})
  }
  if (kindLabel === 'external') {
    let pathUrl
    try {
      pathUrl = new URL(path)
    } catch (e) {
      return null
    }
    const filePath = pathUrl.pathname.replace(/^\//, '') || 'model'
    return externalCacheKey({filePath, contentSha})
  }
  return null
}
