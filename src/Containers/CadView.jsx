import React, {ReactElement, useEffect, useRef, useState} from 'react'
import {useNavigate, useSearchParams, useLocation} from 'react-router-dom'
import {Box} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {captureException} from '@sentry/react'
import {fileSuffixBoundaryRegex} from '../Filetype'
import {useAuth0} from '../Auth0/Auth0Proxy'
import {gtagEvent, isHostedDemoModel, isRealModelOpen} from '../privacy/analytics'
import {getRenderMode} from '../privacy/preferences'
import {applyCutPlaneTerms, resetPlanes as resetCutPlaneState} from '../Components/CutPlane/cutPlaneActions'
import useClipperBinding from '../Components/CutPlane/useClipperBinding'
import {useIsMobile} from '../Components/Hooks'
import {load} from '../loader/Loader'
import {loadFailureInfoOf} from '../loader/loadProgress'
import {omitUndefined} from '../loader/loadAnalytics'
import {hasInMemoryUpload} from '../loader/inMemoryUploads'
import {isVolumeModel} from '../loader/nrrd'
import {InMemoryUploadGoneError} from '../OPFS/messages'
import {getBrowser} from '../connections/registry'
import {installEngineDevHook} from '../app/engineDevHook'
import modelIdentity from '../routes/modelIdentity'
import {SEARCH_QUERY_PARAM, readSearchTerms} from '../routes/pageQuery'
import useExistInFeature from '../hooks/useExistInFeature'
import useDirectLinkQuota from '../quota/useDirectLinkQuota'
import {gateAnonRemoteLoad, isAnonMeteringEnabled, mayBeAnonRemoteLoad} from '../quota/anonMeter'
import useStore from '../store/useStore'
import {forgetIndexedTreeInStore, forgetModelState} from '../store/modelState'
import {selectReadModel} from '../store/IFCSlice'
import {useModelSwitch} from '../store/modelSwitch'
import {
  expandedIdsForSelection,
  getDescendantExpressIds,
  getParentPathIdsForElement,
  setupLookupAndParentLinks,
} from '../utils/TreeUtils'
import {areDefinedAndNotNull, assertDefined} from '../utils/assert'
import debug from '../utils/debug'
import {disablePageReloadApprovalCheck} from '../utils/event'
import {groupElementsByTypes} from '../utils/ifc'
import {navWith} from '../app/navigate'
import {SESSION_EVENTS, reportSessionEvent} from '../app/sessionEvent'
import {labelForGeometryId} from '../utils/geometryLabels'
import {
  findRootLevelOwnerNode,
  findRootLevelProductNode,
  occurrenceElementPathIds,
  occurrencePathKey,
  occurrencePathKeySetForTree,
  occurrencePathsEqual,
  occurrenceRowKeySet,
  resolveElementPathOccurrence,
  resolvePickedOccurrenceNode,
  resolveRootOnlyElementPath,
  rootLevelInstancesOfProduct,
  rootLevelInstancesWithDescendants,
  rootLevelSelectionForAnchors,
  selectedOccurrences,
  toggleRootLevelInstanceSelection,
  trimToTreeOccurrencePath,
} from '../utils/occurrencePaths'
import {isOutOfMemoryError} from '../utils/oom'
import {LoadAbortedError, isAborted, raceLoadAbort} from '../utils/loadAbort'
import {hasParams} from '../utils/location'
import {onLocation as onCameraLocation} from '../Components/Camera/CameraControl'
import {HASH_PREFIX_CAMERA} from '../Components/Camera/hashState'
import {modelOpenKind, tagModelOpen} from '../utils/reportModelOpen'
import {isSingleViewerOn} from '../utils/singleViewerMode'
import {isSpaModelNavOn} from '../utils/spaModelNavMode'
import {setKeydownListeners} from '../app/shortcutKeys'
import Picker from '../viewer/three/Picker'
import {isOnControl} from '../viewer/three/pickControls'
import {loadPreviewGroups, pickPreviewExpressId, previewOccurrencePickOf} from '../model/previewSelection'
import {streamingBatchRoots, streamingPickOf} from '../model/streamingBatchPick'
import {USER_CAMERA_EVENT} from '../viewer/three/renderDemand'
import {DEFAULT_LOOK} from '../model/looks'
import {installAssistDevHook} from '../tools/assistHost'
import {registerModelNavigator} from '../app/openGeneratedModel'
import {registerSelectionFunnel} from '../tools/selectionFunnel'
import {createdElementProperties, editedSpatialTree} from '../session/edit/editedTree'
import {noteEditLogKey} from '../session/edit/editLogKey'
import ViewCube from '../Components/ViewCube/ViewCube'
import {applyVisibilityHash} from '../Components/Residency/visibilityHash'
import LiveDisplayLink from '../Components/Residency/LiveDisplayLink'
import EditSession from '../Components/Edit/EditSession'
import SelectionHashWriter from './SelectionHashWriter'
import {
  readSelectionHash, resolveSelection, selectionCount, selectionFitsLink,
} from './selectionHash'
import ShellSwitch from './Shell/ShellSwitch'
import {isPrefixSearch, searchSelection} from './Shell/pathDropdownState'
import ViewerContainer from './ViewerContainer'
import {
  AUTH_SETTLE_GRACE_MS,
  AUTH_SETTLE_RETRY_MS,
  isAuthShapedLoadError,
  waitForAuthSettled,
} from './authLoadGate'
import {elementSelection} from './selection'
import {partsToPath} from './urls'
import {initViewer, keptViewer} from './viewer'
import {applySelectionMaterials, applyThemeInPlace, sceneBackgroundOf} from './viewerTheme'
import {NO_BINDING, RootBinding} from './rootBinding'
import {reportLoadFailure} from './loadFailure'
import {reportModelOpened, trackModelInteraction} from './modelOpenEvents'
import {placeModelInScene, reapplyHiddenElements} from './modelPlacement'
import useModelSessionHost from './useModelSessionHost'
import {LoadState, ReturnKind, isRunDropped} from '../session/modelSession'
import {applyDisplayOverrides} from '../viewer/display/DisplayController'
import {modelPathFromPathname} from '../workspace/modelPath'
import {installDebugPanelsShortcut} from '../viewer/debugPanels'
import {isWebGLUnavailableError} from '../viewer/webglUnavailable'
import {hasKeptVisibility, restoreKeptVisibility, restorePlanes} from '../viewer/rootAttachment'
import WebglUnavailable from '../Components/WebglUnavailable'
import {reportClientCapability} from '../privacy/clientCapabilities'


let count = 0

/**
 * Whether a `#c:` permalink pins the camera (see bindRoot). At module scope,
 * not made in the render: a closure made there shares the render's context,
 * so the attachment holding it kept that render's store reads alive, and a
 * mesh model's tree root is the model itself. With one viewer for the page
 * the attachment outlives the render, which kept the model left reachable
 * until the next switch (open-t200 slice 2d, review of #2437).
 *
 * @return {boolean}
 */
function isCameraPinnedByLink() {
  return hasParams(HASH_PREFIX_CAMERA)
}


/**
 * The theme listener CadView registers: it calls the latest render's handler
 * through `ref`, and closes over nothing else (see `themeChangeRef`).
 *
 * @param {object} ref `{current}`: the latest render's handler, or null
 * @return {Function} `(mode, theme) => void`
 */
function themeListenerOver(ref) {
  return (mode, themeArg) => ref.current?.(mode, themeArg)
}


/**
 * Only container for the app.  Hosts the IfcViewer as well as nav components.
 *
 * @return {ReactElement}
 */
export default function CadView({
  installPrefix,
  appPrefix,
  pathPrefix,
}) {
  assertDefined(...arguments)
  debug().log('CadView#init: count: ', count++)

  // Begin useStore //

  const accessToken = useStore((state) => state.accessToken)
  const isAuthResolved = useStore((state) => state.isAuthResolved)
  const connections = useStore((state) => state.connections)
  const isViewCubeVisible = useStore((state) => state.isViewCubeVisible)
  const walkMode = useStore((state) => state.walkMode)
  const isTempIsolationModeOn = useStore((state) => state.isTempIsolationModeOn)
  const elementTypesMap = useStore((state) => state.elementTypesMap)
  const preselectedElementIds = useStore((state) => state.preselectedElementIds)
  const searchIndex = useStore((state) => state.searchIndex)
  const selectedElements = useStore((state) => state.selectedElements)
  const selectedInstanceIds = useStore((state) => state.selectedInstanceIds)
  const selectedOccurrencePath = useStore((state) => state.selectedOccurrencePath)
  const setSelectedInstanceIds = useStore((state) => state.setSelectedInstanceIds)
  const setSelectedOccurrencePath = useStore((state) => state.setSelectedOccurrencePath)
  const setSelectedSolidExpressId = useStore((state) => state.setSelectedSolidExpressId)
  const setSelectionLocation = useStore((state) => state.setSelectionLocation)
  const setCutPlaneDirections = useStore((state) => state.setCutPlaneDirections)
  const setIsNavTreeVisible = useStore((state) => state.setIsNavTreeVisible)
  const setIsNotesVisible = useStore((state) => state.setIsNotesVisible)
  const setIsPropertiesVisible = useStore((state) => state.setIsPropertiesVisible)
  const setIsSearchBarVisible = useStore((state) => state.setIsSearchBarVisible)
  const setLevelInstance = useStore((state) => state.setLevelInstance)
  const rootElement = useStore((state) => state.rootElement)
  const setSelectedElement = useStore((state) => state.setSelectedElement)
  const setSelectedElements = useStore((state) => state.setSelectedElements)
  const setSelectedAnchorIds = useStore((state) => state.setSelectedAnchorIds)
  const selectedAnchorIds = useStore((state) => state.selectedAnchorIds)
  const setViewer = useStore((state) => state.setViewer)
  const viewer = useStore((state) => state.viewer)

  // AppSlice
  const isOpfsAvailable = useStore((state) => state.isOpfsAvailable)
  const setAppPrefix = useStore((state) => state.setAppPrefix)

  // This render's theme handler, set on every render, and the one listener
  // this CadView registers with the theme for its life (the theme-listener
  // effect below), which calls through it. The listener is made at module
  // scope (themeListenerOver) so it closes over the ref alone: a listener
  // made in a render shares that render's context, and the render that runs
  // a switch still reads the model left (its tree root, which for a mesh
  // model is the model itself). It was re-made per model in onModelPath, so
  // it held that render until the next switch, and with one viewer for the
  // page nothing else lets go of it (open-t200 slice 2d, review of #2437).
  // The theme's registry is keyed by the function's source text, so two
  // CadViews share one entry, as they did before; a remount's cleanup runs
  // before the new view's effect re-adds it.
  const themeChangeRef = useRef(null)
  const [themeListener] = useState(() => themeListenerOver(themeChangeRef))
  // Bumped to start the next model's load into a kept viewer (one viewer for
  // the page, slice 2d): the [viewer] effect runs on it, from the render after
  // the switch has reset the store, as it does after a viewer build. Started
  // straight from onModelPath, the load's closures (the window handlers it
  // binds among them) would hold the switch's render, and with it the model
  // left, for the next model's whole life.
  const [keptViewerRun, setKeptViewerRun] = useState(0)
  // Set when three got no WebGL context: no viewer exists, so nothing the
  // viewer gates renders, and Components/WebglUnavailable takes its place.
  const [isWebglUnavailable, setIsWebglUnavailable] = useState(false)
  // The `modelPath` the viewer was last built for (see that effect). Its
  // dependency changes only when a new viewer is wanted, so the only run that
  // sees the same path again is StrictMode's dev-only repeat of a mount
  // effect. That repeat used to build a second ShareViewer and WebGL context
  // on every dev and Playwright page load, disposing the first ~80 ms later.
  // Prod builds never ran it.
  const viewerBuiltForRef = useRef(null)
  // The active session's root as shown in the viewer, with the window
  // handlers bound while it is (Containers/rootBinding.js; layering.md §4.6).
  // Bound at each run's start (bindRoot), unbound by the session's `closing`
  // and before the viewer it shows in is rebuilt (initViewerCb).
  const rootBindingRef = useRef(null)
  const stopModelEngagementRef = useRef(null)
  // The path and tree the location watcher last selected from (see there).
  const lastPathSelectionRef = useRef(null)
  // Whether a commit came with a model switch, for the effects below that
  // react to the URL (store/modelSwitch.js, "Effects across a model switch").
  // Recorded by CadView's LAST effect.
  const modelSwitch = useModelSwitch()
  // The clipper's binding to the model and a dragged plane's `#cp:` write,
  // whichever controls are mounted (CutPlane/useClipperBinding.js).
  useClipperBinding()

  // Two useEffects below can each trigger `onViewer()` — the
  // [viewer]-dep effect fires when `onModelPath` sets a new viewer, and the
  // [isAuthLoading, …]-dep effect fires (with an `!isViewerLoaded` guard) so
  // a model whose initial `onViewer` returned early on OPFS-status-unknown
  // retries once availability lands, and again on auth-state changes. If
  // auth settles WHILE the first onViewer is mid-`loadModel`,
  // `isViewerLoaded` is still false (it's only set at the end), so both
  // fire end-to-end → double load. This in-flight ref dedupes overlapping
  // calls; whichever effect tick wins, the other skips.
  const onViewerInFlightRef = useRef(false)
  // The model the in-flight onViewer is loading, and whether a call for a
  // DIFFERENT model arrived meanwhile. That is not a duplicate: dropping it
  // left the URL on the new model while nothing ever loaded it. It became
  // reachable once a no-OPFS local open switched models by an in-app
  // navigation instead of a page load (navigateToInMemoryModel, #1906; codex
  // review on #1957). Such a call is replayed, through `latestOnViewerRef` so
  // it sees that render's viewer and modelPath, once the in-flight one ends.
  // Keyed by model identity, not by viewer: the viewer is also re-created
  // for the SAME model during mount, and those calls must stay deduped (the
  // Safari double-load above).
  const inFlightModelKeyRef = useRef(null)
  const isViewerReloadPendingRef = useRef(false)
  const latestOnViewerRef = useRef(null)
  // Whether this view is mounted, for the replay above (onViewer's finally).
  // Set in an effect, so StrictMode's simulated unmount and remount leave it
  // true.
  const isMountedRef = useRef(false)
  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])
  // The viewer the load in flight streams into: under the in-app switch a
  // viewer re-created for the SAME model (a theme change) gives that load up
  // too, and onViewer reloads the model into the new one.
  const inFlightViewerRef = useRef(null)
  // open-205 #2019 (Phase 1b step 1): the model sessions this view binds to
  // (session/modelSession.js; design/new/in-app-model-switch.md §4.9).
  // The active session owns the model shown: its load job (the run's abort
  // controller, under the in-app switch), its engine and its window
  // handlers, and only its current job writes the model's state. A load the
  // user has left belongs to a closed session, so whatever it does next
  // writes nothing: this replaced step A's identity guard
  // (`isLoadSuperseded`), its replay-time reset and alert restore, and
  // `forgetLoadedModelState`'s field list. Step 1 holds one session, so a
  // switch still closes the old one. Closed when this CadView unmounts
  // (useModelSessionHost.js).
  const sessionHost = useModelSessionHost(forgetLoadedModel)
  // The model a schema refusal was last counted for (in GA, by AlertDialog;
  // the alert is marked `repeat` after that). The auth-state effect
  // below can re-run onViewer for the SAME route after a refusal —
  // isViewerLoaded stays false on failure — and each re-run would count
  // the refusal again, inflating the demand numbers the report exists for
  // (codex review of Share#1899). Keyed by model identity and cleared when
  // the identity changes (a new model session, forgetLoadedModel), not on
  // every run of it: that effect re-runs for the same model, and clearing
  // there let one model count twice (codex review of Share#1961). The
  // upload-not-in-browser count (#1955) is gated by the same ref, under its
  // own key prefix, and so is the no-geometry alert (#1962), which is shown
  // once per model rather than counted.
  const reportedRefusalRef = useRef(null)
  // This render's `selectItemsInScene`, for the funnel registered with
  // `tools/selectionFunnel.js` (see the effect near the end).
  const selectItemsInSceneRef = useRef(null)
  // Set by selectItemsInScene when the element-path navigation it is about
  // to make drops the URL's `?q=`; consumed by the [searchParams] effect,
  // which must not read that as the user taking the query away (#2476).
  const isQueryDroppedBySelectionRef = useRef(false)
  // open-205 #2043: a double-click during the load, made before the model's
  // index — on a parse-time preview mesh (selectFromPreviewPick: the element
  // id) or on a durable batch still streaming in (selectFromStreamingPick:
  // its row's `{parentExpressId, instanceId, occurrencePath, geometryId}`).
  // Held until the tree is up to resolve it against
  // (resolvePendingPreviewPick); null when no such pick is waiting.
  const pendingPreviewPickRef = useRef(null)
  // Whether the load in flight took a preview pick at all, before or after
  // its index: its selection has to be painted onto the finished model, and
  // taken down if the user leaves or the load fails, like a selection made at
  // the index (#2029). Reset as each load begins.
  const previewPickedRef = useRef(false)
  // Whether the user drove the camera during the load in flight. If so the
  // end-of-load auto-fit is skipped: the user is looking at something
  // (design/new/in-app-model-switch.md §4.2a).
  const isCameraTakenDuringLoadRef = useRef(false)
  // How loadModel last downloaded a Drive file: `{fileId, connection}`, with
  // connection null for the API-key path. The direct-link quota meter reads
  // it to tell a link-shared (public, unmetered) file from a private one
  // (quota/useDirectLinkQuota.js, design/new/quotas.md §"Drive visibility").
  const driveDownloadRef = useRef(null)
  // The model a `load_failed` was last sent for, for the same reason and
  // with the same keying as reportedRefusalRef: the auth-state effect
  // re-runs onViewer for the SAME route after any failure (isViewerLoaded
  // stays false), and without this each re-run would send another
  // load_failed for one user open (codex review of Share#1961).
  const reportedLoadFailureRef = useRef(null)
  // The open (routes/modelOpen.ts) the open events below were last sent for:
  // real_model_open, model_view, the engagement count and the load
  // diagnostics. A theme toggle re-runs the load for the SAME open, and is
  // not an open of the model (open-205, #2022; design/new/in-app-model-switch.md
  // §5), so it sends none of them again; an in-app return to a model is a
  // new open and sends them.
  const reportedOpenRef = useRef(0)

  // IFCSlice
  const model = useStore((state) => state.model)
  const isModelReady = useStore((state) => state.isModelReady)

  // NavTreeSlice
  const expandedTypes = useStore((state) => state.expandedTypes)
  const setDefaultExpandedElements = useStore((state) => state.setDefaultExpandedElements)
  const setDefaultExpandedTypes = useStore((state) => state.setDefaultExpandedTypes)
  const setExpandedElements = useStore((state) => state.setExpandedElements)
  const setExpandedTypes = useStore((state) => state.setExpandedTypes)

  // RepositorySlice
  const modelPath = useStore((state) => state.modelPath)

  // UISlice
  const setAlert = useStore((state) => state.setAlert)
  const setIsCutPlaneActive = useStore((state) => state.setIsCutPlaneActive)
  const setVh = useStore((state) => state.setVh)
  const vh = useStore((state) => state.vh)

  // Begin useState //
  // IFC
  const [elementsById] = useState({})
  const [isViewerLoaded, setIsViewerLoaded] = useState(false)
  // UI elts
  const theme = useTheme()

  // Drag and Drop
  // Add a new state for drag over effect

  // Begin Hooks //
  const isMobile = useIsMobile()
  const location = useLocation()
  // The location the latest render shows, for the apply step
  // (applyViewTerms), which runs from a load's or a return's async closure
  // and marks the location it applied (store `selectionLocation`).
  const locationRef = useRef(location)
  locationRef.current = location
  // Auth
  const {isLoading: isAuthLoading, isAuthenticated} = useAuth0()
  // The latest auth state, for model_view's tier, which is read after auth
  // settles rather than when the load that sends it began (see the
  // trackModelActionWhenAuthSettled call in loadModel), and by loadModel
  // itself, which runs from a closure that may predate auth settling.
  // Synced in an effect: CadView's effects run before BaseRoutes' (a parent)
  // sets isAuthResolved, so once waitForAuthSettled returns this already
  // holds the settled value.
  const isAuthenticatedRef = useRef(isAuthenticated)
  useEffect(() => {
    isAuthenticatedRef.current = isAuthenticated
  }, [isAuthenticated])
  // Whether this URL arrived through ShareRoutes#LegacyUploadRedirect (the
  // pre-#1959 `/v/new/` form), for local_link_missing's legacy_route. A ref
  // for the same closure reason as isAuthenticatedRef.
  const isLegacyUploadRouteRef = useRef(false)
  isLegacyUploadRouteRef.current = location.state?.legacyUploadRoute === true
  // Soft quota gate for models opened straight from a URL (codex P1 on
  // Share#1971): records the load, never blocks it. Called after each
  // successful load below.
  const meterDirectLinkLoad = useDirectLinkQuota(appPrefix)
  const navigate = useNavigate()
  // TODO(pablo): Removing this setter leads to a very strange stack overflow
  const [searchParams] = useSearchParams()
  const isAssistEnabled = useExistInFeature('assist')
  const isEditEnabled = useExistInFeature('edit')
  // The engine dev hook installs only when the URL names `engineWorker`
  // itself: the flag is on for everyone since engine-worker.md §7 step 9, and
  // the hook is for Playwright and the console, not every visitor's window.
  const isEngineDevHookAsked = (searchParams.get('feature') ?? '')
    .split(',').some((f) => f.trim().toLowerCase() === 'engineworker')

  // Begin helpers //
  /**
   * Build the viewer for this view (Containers/viewer.js#initViewer), with
   * the theme's background and the persisted look, and set it in the store,
   * where the [viewer] effect loads the model into it.
   *
   * @param {*} any unused (a theme listener's mode)
   * @param {object} themeArg the MUI theme
   */
  function initViewerCb(any, themeArg) {
    // Before the viewer it loads into is disposed (initViewer, below): a
    // load given up first unwinds as aborted, rather than failing against
    // a torn-down viewer (open-205 #2011 step A). The identity-change
    // effect and a theme change both come through here.
    abortLoadInFlight()
    // The viewer goes, the session's root stays (a theme change runs again
    // into the same session): take it down first, so the viewer it leaves
    // frees only its own things. The next run binds it in the new viewer.
    rootBindingRef.current?.unbind()
    rootBindingRef.current = null
    let initializedViewer
    try {
      initializedViewer = initViewer(pathPrefix, sceneBackgroundOf(themeArg))
    } catch (e) {
      if (!isWebGLUnavailableError(e)) {
        throw e
      }
      // No WebGL context (SHARE-1DZ): a property of this browser, not a
      // Share defect. Count it as a client capability (its one sink) and
      // tell the user what to try, rather than letting the throw take the
      // app down into the error boundary. With no viewer set, nothing tries
      // to load (viewer/webglUnavailable.js). The report dedupes itself, so
      // a re-init that fails the same way (a theme change) sends nothing.
      // initViewer disposed any previous viewer before it threw, so the
      // store must not keep pointing at it.
      reportClientCapability('webgl_unavailable')
      setViewer(null)
      setIsWebglUnavailable(true)
      // initViewer disposed the viewer the active session's model was in,
      // and no next run will begin (beginLoad is what releases the previous
      // run's engines), so release them here: the viewer owns no engine
      // since open-t200 slice 1b, and nothing else would free the model's
      // worker while the page shows this notice (Codex on #2417). The run is
      // left first, so a lease its acquire is still waiting on (a run that
      // is not abortable, under the kill switch) is released as it lands
      // instead of being recorded (review of #2417, round 2). Likewise the
      // root's content, which the binder took out of the disposed viewer
      // (above): no next run frees it either (review of #2427).
      // `ModelSession#dropScene` does all of it, in that order.
      sessionHost.active?.dropScene()
      return
    }
    // Apply the persisted §6e render look (profile-menu toggle). Runs on
    // every (re)init — including theme changes, which re-create the viewer
    // unless the page keeps one (onThemeChange, below) — so the chosen look
    // survives re-creation.
    initializedViewer.applyLook?.(getRenderMode() ?? DEFAULT_LOOK)
    setViewer(initializedViewer)
  }


  /**
   * Begin setup for new model. Turn off nav, search and item and init
   * new viewer.
   */
  function onModelPath() {
    // A return to a session kept in the background (slice 3b): its selection
    // and its run are its own, kept, so neither is reset nor aborted here.
    const isReturn = (sessionHost.active?.pendingReturn ?? null) !== null
    // Don't call first time since component states get set from permalinks
    if (isModelReady) {
      resetState({keepSelection: isReturn})
    }
    // One viewer for the page (open-t200 slice 2d): the model switch the
    // [modelPath] effect just made closed the model left, and its root went
    // with that session's `closing` (the binder detached it, the session
    // freed its content), so the viewer is kept and the next model's load
    // binds its root into it. The store's viewer does not change, so the
    // [viewer] effect is run by `keptViewerRun` instead, from the next render.
    const kept = isSingleViewerOn() ? keptViewer() : null
    if (kept) {
      // As initViewerCb does: a CadView remounted for the same model gives up
      // the run the previous view started, and its root is shown again.
      if (!isReturn) {
        abortLoadInFlight()
      }
      // And that run may be this view's own, started by the auth-state effect
      // a moment ago on mount: then the `keptViewerRun` start below meets it
      // still in flight for the same model, which onViewer drops as a
      // duplicate. Replay once it unwinds, whichever lands first (review of
      // #2437, round 2; a rebuilt viewer gets the same from onViewer's
      // "viewer replaced mid-load").
      if (onViewerInFlightRef.current) {
        isViewerReloadPendingRef.current = true
      }
      rootBindingRef.current?.unbind()
      rootBindingRef.current = null
      // The theme may have changed while no CadView was mounted.
      applyThemeInPlace(kept, theme)
      if (useStore.getState().viewer === kept) {
        setKeptViewerRun((run) => run + 1)
      } else {
        setViewer(kept)
      }
    } else {
      initViewerCb(undefined, theme)
    }
  }


  /**
   * A theme change. With one viewer for the page (utils/singleViewerMode.js,
   * open-t200 slice 2c) it sets the theme's colours on the live viewer and
   * nothing else happens: the load in flight goes on, the root stays bound,
   * no engine is released and the model is not reloaded. Otherwise, and when
   * there is no live viewer to set them on (WebGL unavailable), it rebuilds
   * the viewer (initViewerCb), and the [viewer] effect reloads the model into
   * it. Read at each change, like every `?feature=`.
   *
   * @param {string} mode the theme's mode
   * @param {object} themeArg the new MUI theme
   */
  function onThemeChange(mode, themeArg) {
    if (isSingleViewerOn() && applyThemeInPlace(useStore.getState().viewer, themeArg)) {
      return
    }
    initViewerCb(mode, themeArg)
  }
  themeChangeRef.current = onThemeChange


  /**
   * Show the run's session root in this render's viewer, or answer the
   * binding already showing it (Containers/rootBinding.js): a run binds at
   * its start and again at its end, and an authed retry is the same run.
   *
   * @param {object} job the run (see onViewerInternal)
   * @param {object} [options]
   * @param {object|null} [options.viewState] for a root attached filled
   *   (resumeSession)
   * @return {RootBinding|object} the binding, or NO_BINDING when this
   *   render's viewer has been disposed
   */
  function bindRoot(job, {viewState = null} = {}) {
    const current = rootBindingRef.current
    if (current?.isFor(job.session, viewer)) {
      return current
    }
    if (viewer.isDisposed) {
      return NO_BINDING
    }
    current?.unbind()
    rootBindingRef.current = new RootBinding(job.session, viewer, {
      // A `#c:` permalink pins the camera to an exact pose — the user asked
      // for THAT view, not an auto-frame. The load-time camera follow then
      // leaves the camera where the permalink put it, so streaming geometry
      // can't drag it off the pinned pose (the follow's last portrait fit was
      // overriding the permalink on uncached mobile loads, where a desktop
      // cache-hit — which runs no progressive session — showed it correctly).
      // The preview meshes still render; only the camera stays put.
      isCameraPinned: isCameraPinnedByLink,
      viewState,
    })
    // The camera's half of the step, for the run's end (loadModel's
    // placement): a root shown with a kept pose has its camera, which the
    // placement leaves as it leaves one the user took while the model loaded
    // (watchCameraTakenDuringLoad); a root shown afresh has none yet, and is
    // framed. Decided here, as the root is shown, for every way it is: a
    // load's run (a return to a session at rest shows it with the pose its
    // leave kept), a rejoin, and a resume, which runs no placement. A rejoin
    // shows the root mid-run, while that run's camera watch has been
    // listening to the camera of the model shown in between: the user's orbit
    // of that model is not this one's. A pose the leave kept is a framed one
    // or the user's (rootBinding.js `isFramed`); a root left before its
    // framing kept none, so its return is framed at the run's end.
    isCameraTakenDuringLoadRef.current = Boolean(viewState?.camera)
    // The camera's half of the switch step: a `#c:` link's pose, applied as
    // the root is bound, a load's or a return's, which is after the left
    // model's leave kept its camera. CameraControl applies a `#c:` only
    // within a model (store/modelSwitch.js; codex on #2445, round 6). A no-op
    // for the token already applied (a cold open's, at CameraControl's mount
    // or here, once).
    if (isCameraPinnedByLink()) {
      onCameraLocation(window.location, viewer.context.getCameraControls())
    }
    return rootBindingRef.current
  }


  /**
   * Give up the active session's load, under the in-app switch (open-205
   * #2011 step A; utils/spaModelNavMode.js): the viewer it loads into is
   * being re-created (initViewerCb). Its run unwinds at its next await
   * without writing (it is no longer its session's current job,
   * modelSession.js), and onViewer then starts the next one. A load that has
   * already ended is aborted too, which only stops its idle GLB writer if
   * that has not run yet (Loader.js#load). With the kill switch on there is
   * no controller, and nothing changes. A switch to another model closes the
   * session instead (the [modelPath] effect), which aborts it the same way.
   */
  function abortLoadInFlight() {
    sessionHost.active?.abortLoad()
  }


  /**
   * The end of a load run that was aborted (onViewerInternal, wherever the
   * abort reached it). Takes down the run's loading UI, which an early return
   * skips, and counts the abort in GA: expected and self-healing (the next
   * model loads), so never Sentry (CLAUDE.md §"Reported Conditions"). Closed
   * params only, like `load_failed`'s: the stage the load stopped in and the
   * format from the file's suffix, never its name or URL. Only for a real
   * open, so the homepage demo never reports. Each run ends here at most
   * once: every caller returns straight after.
   *
   * @param {object} job the run (see onViewerInternal). Its loading UI goes
   *   down only if it is still the one up (LoadJob#endLoading): after a
   *   remount the next view's load may already have put up its own. Where
   *   it stopped is its latest attempt's reporter's (LoadJob#report).
   * @param {object} [options]
   * @param {boolean} [options.isInAuthWait] aborted before an attempt began
   */
  function endAbortedLoad(job, {isInAuthWait = false} = {}) {
    job.endLoading()
    if (!isRealModelOpen(modelPath)) {
      return
    }
    const {phase, format} = isInAuthWait ?
      {phase: 'auth', format: undefined} :
      loadFailureInfoOf(job.report)
    gtagEvent('model_load_aborted', omitUndefined({phase, format, open_kind: modelOpenKind(modelPath)}))
  }


  /** When viewer is ready, load IFC model. */
  async function onViewer() {
    if (isOpfsAvailable === null) {
      debug().warn('Do not have opfs status yet, waiting.')
      return
    }

    if (viewer === null) {
      debug().warn('CadView#onViewer, viewer is null')
      return
    }

    // NB: no auth precondition here. onViewerInternal itself waits a bounded
    // grace for auth to settle (GitHub loads only) and retries authed when an
    // anonymous attempt fails auth-shaped — so a slow Auth0 exchange can no
    // longer hold the load (and its progress UI) hostage.

    // Past the early returns — we're actually going to load. The in-flight
    // guard sits HERE (not at the effect-callback level) so two effect ticks
    // whose onViewer would both return early — e.g. initial mount in
    // Playwright where viewer is still null at the [auth]-effect's render —
    // don't accidentally claim the slot and starve the eventual successful
    // load from the [viewer] effect.
    const isSpaModelNav = isSpaModelNavOn()
    if (onViewerInFlightRef.current) {
      if (inFlightModelKeyRef.current !== modelIdentity(modelPath, installPrefix)) {
        // Under the in-app switch the load in flight was aborted when the model
        // changed (initViewerCb), so "once it ends" is its next await.
        debug().warn('CadView#onViewer: model changed mid-load; loading it once the current load ends')
        isViewerReloadPendingRef.current = true
        return
      }
      if (isSpaModelNav && inFlightViewerRef.current !== useStore.getState().viewer) {
        // The same model, in a viewer re-created mid-load (a theme change):
        // the load in flight streams into the disposed one and was aborted
        // with it, so load it again here. With the kill switch on this stays a
        // duplicate, as before. Compared with the store's viewer, not this
        // render's: the auth-state effect can run a render older than the
        // one that started the load, and that call is still a duplicate.
        debug().warn('CadView#onViewer: viewer replaced mid-load; reloading once the aborted load unwinds')
        isViewerReloadPendingRef.current = true
        return
      }
      debug().warn('CadView#onViewer: already in flight; skipping duplicate')
      return
    }
    onViewerInFlightRef.current = true
    const modelKey = modelIdentity(modelPath, installPrefix)
    inFlightModelKeyRef.current = modelKey
    inFlightViewerRef.current = viewer
    // The model's session (opened by the [modelPath] effect, or here when the
    // auth effect's call comes first on mount) and this run of it. Beginning
    // the run supersedes the session's previous one, so from here only this
    // run writes the model's state (modelSession.js). Under the in-app switch
    // the run is abortable: leaving the model aborts it, so the next model's
    // load starts as soon as this one unwinds. With the kill switch on it
    // runs to its end, its writes dropped once it is not current, and a
    // switch waits behind it, as before.
    //
    // A return to a session kept in the background (slice 3b, under
    // `?feature=workspace`) is no run: its scene and state are shown again as
    // they are (resumeSession), its run kept, so a GLB writer of its still
    // running writes on.
    //
    // Under the same feature a session left while it loads is kept too (slice
    // 3b-ii, decision 12): its run goes on in the background, finishing its
    // load and GLB write, then the session rests. This view stops waiting on
    // that run when the session leaves (`whenLeftView`), so the next model's
    // load is not held behind it; the run's own view code waits for a return
    // (LoadJob#whenShown), when the view joins it again (rejoinSession). A
    // return to a session at rest is a run of it, a GLB cache hit, with its
    // state kept (`ReturnKind.RELOAD`). A session closed at its leave (every
    // switch outside `workspace`) is waited on until its run unwinds, as
    // before.
    const session = sessionHost.open(modelKey, {path: modelPathFromPathname(location.pathname)})
    reportSessionRestart(session)
    const returnKind = session.takeReturn()
    let job
    let run
    if (returnKind === ReturnKind.RESUME) {
      job = session.job
      run = resumeSession(job)
    } else if (returnKind === ReturnKind.REJOIN) {
      job = session.job
      run = rejoinSession(job)
    } else {
      job = session.beginLoad({isAbortable: isSpaModelNav})
      run = job.runView((viewJob) => onViewerInternal(viewJob, {isReturn: returnKind === ReturnKind.RELOAD}))
    }
    const left = session.whenLeftView().then(() => (session.isClosed ? run : undefined))
    try {
      await Promise.race([run, left])
    } finally {
      onViewerInFlightRef.current = false
      inFlightModelKeyRef.current = null
      inFlightViewerRef.current = null
      if (isViewerReloadPendingRef.current) {
        isViewerReloadPendingRef.current = false
        // The load that just ended was superseded: by another model, whose
        // session closed its own (the switch), or by a viewer re-created for
        // this one. Either way it wrote nothing after that, an alert
        // included, because it was no longer its session's current job. The
        // replay's beginLoad forgets what a run given up mid-load had
        // brought up (A → B → A, a theme change mid-load). Only while this
        // view is mounted: the session host is the page's (open-t200 slice
        // 3a), so a view unmounted mid-load (a remount across route
        // families) would replay its own model there and close the session
        // the next view opened (round 2 of review on #2442).
        if (isMountedRef.current) {
          await latestOnViewerRef.current()
        }
      }
    }
  }
  latestOnViewerRef.current = onViewer


  /**
   * Show again a session left while it loaded (slice 3b-ii): its root, with
   * the view state its leave kept, then wait on the run it has had in flight
   * since (`LoadJob#viewRun`), whose own view code goes on from where it
   * waited for the session to be shown (LoadJob#whenShown): the geometry
   * still streaming, or the end of the load (the placement, the tree, the
   * model made ready). Should that code have ended without the model on
   * screen, the view loads it again in a new run.
   *
   * @param {object} job the session's run in flight
   */
  async function rejoinSession(job) {
    const session = job.session
    const binding = bindRoot(job, {viewState: session.viewState})
    if (binding === NO_BINDING) {
      return
    }
    binding.bindWindowHandler('ondblclick', canvasDoubleClickHandler)
    applySelectionMaterials(viewer, theme)
    job.joinView()
    await job.viewRun
    if (job.isCurrent() && !job.isComplete && session.loadState === LoadState.LOADING) {
      const next = session.beginLoad({isAbortable: isSpaModelNavOn()})
      await next.runView(onViewerInternal)
    }
  }


  /**
   * The end of a run whose view code stopped waiting for its session to be
   * shown again (LoadJob#whenShown answered false): if the session rested,
   * went dormant, or was paused or evicted in the background
   * (`isRunDropped`), that is the run's end, not an abort; else it was left,
   * as before.
   *
   * @param {object} job
   */
  function endUnshownRun(job) {
    if (isRunDropped(job.session.loadState)) {
      job.endLoading()
      return
    }
    endAbortedLoad(job)
  }


  /**
   * Show a session kept in the background again (open-t200 slice 3b; under
   * `?feature=workspace`, utils/backgroundSessionsMode.js): no load. The
   * store shows its state already (the host's bind at the switch), its
   * selection, hidden elements and display overrides among them
   * (session/modelStateFields.js). Here, the view's half: the root attached
   * filled, with the camera, planes and visibility its leave kept
   * (`session.viewState`; viewer/rootAttachment.js binds the isolator and
   * paints the selection from the state), the window handlers, and the
   * element lookup and search index, which are the view's and were forgotten
   * at the switch (forgetLoadedModel). Then the same view-terms step a load
   * ends with (applyViewTerms), given the kept view state. Nothing is placed
   * or framed, and no open is counted: the model was opened when it first
   * loaded.
   *
   * @param {object} job the session's kept run (its last LoadJob), current
   *   again now the session is active
   */
  async function resumeSession(job) {
    const session = job.session
    const keptModel = session.state.get('model')
    const rootElt = session.state.get('rootElement')
    // Not ready for the view until the root is shown, as a load's run begins
    // (onViewerInternal): what waits for `isModelReady` (the `#sel:` and
    // `#d:` writers) then sees it rise once the isolator has the model.
    job.set({isModelReady: false})
    const viewState = session.viewState
    const binding = bindRoot(job, {viewState})
    if (binding === NO_BINDING) {
      return
    }
    binding.bindWindowHandler('ondblclick', canvasDoubleClickHandler)
    applySelectionMaterials(viewer, theme)
    job.joinView()
    if (keptModel?.ifcManager) {
      setKeydownListeners(viewer, selectItemsInScene)
      binding.bindWindowHandler('onkeydown', window.onkeydown)
    }
    if (rootElt) {
      setupLookupAndParentLinks(rootElt, elementsById)
      buildSearchIndex(keptModel, rootElt)
    }
    await binding.attached
    if (!job.isCurrent()) {
      return
    }
    applyViewTerms({viewState})
    setIsViewerLoaded(true)
    job.set({isModelReady: true})
  }


  /**
   * Put the model's view terms up, the URL's over what it was left with: the
   * ONE step a load ends with (onViewerInternal) and a return to a model kept
   * in the background resumes with (resumeSession), so a shared link opened
   * cold and a return through it show the same thing, and a term added for
   * one reaches the other (owner on #2445; `viewTermsSeam.test.js` holds both
   * callers to it). Nothing in it is gated on `workspace` or on a kept
   * session: a return differs only by its inputs, each named below with why.
   *
   * In order, as a load has always applied them:
   *
   * 1. The search query (`?q=`): its matches selected, over the index the
   *    caller has built, only those under its scope's element where it has
   *    one (`&in=`, #2519; applySearchQuery reads both). A query only: a URL without one leaves the selection
   *    (a return's kept one; a load's, which is new and empty or a replay's),
   *    where the [searchParams] effect's `onSearchParams` clears it, which is
   *    the user taking a query away within a model; not when the selection
   *    funnel's own element link dropped the query, whose selection replaces
   *    the search's (selectItemsInScene's flag, #2476). That effect does nothing
   *    across a switch (store/modelSwitch.js), so a query that comes with one
   *    is applied here, over this model's index (codex on #2445, rounds 3
   *    and 5).
   * 2. The route's element path (`.../model.ifc/<root>/<id>`).
   * 3. A pick made on the load's preview, and a selection made while it
   *    streamed, painted onto the finished model. Nothing on a return:
   *    forgetLoadedModel cleared the preview pick, and the attach painted the
   *    kept selection (`isSelectionUnpainted` false).
   * 4. The hides the state holds, put on the model. Not on a return, whose
   *    attach put them back from `viewState.visibility` already, keeping the
   *    selection that a hide through the isolator would drop
   *    (rootAttachment#bindModel_). A load whose state was kept from an
   *    earlier load of the model (`hasKeptModelState`) puts its selection,
   *    hides, display overrides and the view state's planes back on the
   *    model the load brought up (putKeptStateOnModel), as that attach does
   *    on a filled root: the load's root was attached empty.
   * 5. `#sel:`, then `#d:`'s hides and isolation (`hide=`, `iso=`): a
   *    selection link wins over the path's, and isolating leaves the
   *    selection it finds unpainted, as it does live. Before `isModelReady`
   *    rises, so the `#sel:` and `#d:` writers write what the link said (the
   *    round-2 rule, codex on #2445: a return's link terms beat its kept
   *    state).
   * 6. `#cp:`, else a return's kept planes, in the scene and the store
   *    together (cutPlaneActions#applyCutPlaneTerms).
   *
   * Not here, and the same for a load and a return all the same: the
   * camera's `#c:`, which CameraControl applies as the URL changes, with
   * `isCameraPinnedByLink` keeping a load's follow and fit off it and a
   * return's attach from putting the kept pose over it (the kept pose is
   * put back by the attach, before the root's first paint, not after the
   * isolator's bind that this step waits for); `#d:`'s model axes, which
   * ResidencyControl applies as the store's model changes; and `#w:`, which
   * WalkSession applies as `isModelReady` rises.
   *
   * @param {object} [options]
   * @param {object|null} [options.viewState] a return's kept view state
   *   (`session.viewState`): a resume's, or a return from rest's, whose load
   *   ran into a root shown with it; null for any other load
   * @param {boolean} [options.isSelectionUnpainted] the load brought its tree
   *   up at the index, so a selection made while it streamed is not on the
   *   finished model yet (step 3)
   * @param {boolean} [options.hasKeptModelState] the state is the one a load
   *   of this model was left with, not a new one: a return to a session at
   *   rest or evicted in the background (slice 3b-ii, `ReturnKind.RELOAD`),
   *   whose root was shown empty, so no attach put its state on the model
   *   (step 4)
   */
  function applyViewTerms({viewState = null, isSelectionUnpainted = false, hasKeptModelState = false} = {}) {
    const {rootElement: rootElt, model: shownModel} = useStore.getState()
    if (rootElt) {
      applySearchQuery()
    }
    selectElementBasedOnFilepath(modelPath.srcUrl || modelPath.gitpath || (installPrefix + modelPath.filepath))
    // A pick on the preview (#2043) whose tree came up only now, in onModel —
    // the index delivered none — resolves against it here.
    const wasPickedInPreview = previewPickedRef.current
    resolvePendingPreviewPick()
    if (isSelectionUnpainted || wasPickedInPreview) {
      // Selected while geometry streamed, it highlighted nothing on the
      // model, there being none in the scene to highlight; the preview it was
      // painted on is gone now: paint it on the finished model.
      reapplySelectionToGeometry()
    }
    previewPickedRef.current = false
    if (hasKeptModelState) {
      putKeptStateOnModel(shownModel, viewState)
    } else if (viewState === null) {
      reapplyHiddenElements(viewer)
    }
    // A link's hide / isolate terms win over the above: on a cold load there
    // is nothing above, and on a re-init the live view link has kept the
    // terms current once the user changed them (Residency/LiveDisplayLink.jsx).
    // After the tree is up, which STEP occurrence refs resolve against.
    if (viewer.isolator?.ifcModel) {
      selectFromSelectionHash()
      applyVisibilityHash(window.location, viewer, rootElt)
    }
    applyCutPlaneTerms(viewer, shownModel, {location: window.location, keptPlanes: viewState?.planes ?? null})
    // The selection is this location's now, so the `#sel:` writer may
    // follow it (SelectionHashWriter.jsx, #2479).
    setSelectionLocation(locationRef.current)
  }


  /**
   * Count a model loaded again where a kept session could not be shown
   * again (its engine was evicted; ModelSessionHost#open), once:
   * `model_session_restarted`, with the eviction's reason, through the
   * cookieless session-event report (app/sessionEvent.js; browser GA is off
   * since #2354). Expected and self-healing (the model loads), so never
   * Sentry (CLAUDE.md §"Reported Conditions").
   *
   * @param {object} session the session opened
   */
  function reportSessionRestart(session) {
    const reason = session.takeRestartReason()
    if (reason !== null) {
      reportSessionEvent(SESSION_EVENTS.SESSION_RESTARTED, {reason, open_kind: modelOpenKind(modelPath)})
    }
  }


  /**
   * Forget the model this CadView last showed, as a page load would start
   * without it: the model session host's `onForget` (modelSession.js), so it
   * runs when the active session changes (`isSwitch`: the [modelPath]
   * effect's identity change, including the first) and when a run of the
   * active session was given up mid-load and is about to be replayed (a
   * theme change mid-load). Nothing the left load does afterwards can write
   * any of this back: it is no longer its session's current job.
   *
   * - `isViewerLoaded`, which gates the auth/OPFS retry effect. Left true from
   *   the previous model, it kept that effect from ever retrying a later one
   *   (open-205, #2015).
   * - The element lookup, that model's tree (#2016). Cleared in place: it is
   *   one object for the life of this CadView, and the handlers that read it
   *   hold that object. onModel refills it.
   * - The preview pick of the left load (#2043), and on a switch, a
   *   selection made in the left model while it was at its index or on its
   *   preview (forgetIndexedSelection says why that one needs clearing).
   * - The store's per-model state, under the in-app switch: every field the
   *   slices declare as the model's (store/modelState.js), so the page reads
   *   as a fresh page load does before the model arrives. Before step A the
   *   store's `model` stayed the left model until the next load's own write,
   *   so everything that rendered during that load (and any closure such a
   *   render made) still held it, and its tree, load report and export
   *   artifact stayed up under the new model's URL. The NavTree's expansion
   *   is in it too: left in place, the next model's tree came up with
   *   whichever of its own ids collided expanded (step F's burn-in,
   *   exportGlb.spec.ts).
   *
   * With the kill switch or the rollback on, only the first mesh and a tree
   * brought up at the index go from the store, as before step A: there every
   * open is a page load, and the in-app opens that remain (an in-memory
   * upload, the alert's Reset, a search-bar URL) keep the behaviour they had.
   *
   * @param {object} options
   * @param {boolean} options.isSwitch
   * @param {object|null} [options.left] the session left at a switch
   *   (ModelSessionHost#open), null on the first open and on a restart
   * @param {boolean} [options.isReturn] the switch is to a session kept in the
   *   background (slice 3b): the store shows its state, which is kept, and
   *   only the view's half goes (resumeSession brings it back up)
   */
  function forgetLoadedModel({isSwitch, left = null, isReturn = false}) {
    // At a switch the store already shows the next session (open-t200 slice
    // 3a, store/modelProjection.js), so whether the left model was up at its
    // index is read off the left session's own state.
    const wasIndexed = (left !== null ? left.state.get('indexedModel') : useStore.getState().indexedModel) !== null
    const wasPickedInPreview = previewPickedRef.current
    if (isSwitch) {
      // A different model starts a new open, so its failures count again
      // even when the model in between never touched the dedupe refs (A
      // fails, B loads, A fails). Reruns of the SAME model (the auth-state
      // effect, a theme change) keep the session, and so these. Share#1961
      // codex review.
      reportedRefusalRef.current = null
      reportedLoadFailureRef.current = null
    }
    setIsViewerLoaded(false)
    for (const id of Object.keys(elementsById)) {
      delete elementsById[id]
    }
    pendingPreviewPickRef.current = null
    previewPickedRef.current = false
    if (isReturn) {
      return
    }
    forgetModelState({isFullReset: isSpaModelNavOn()})
    if (isSwitch && (wasIndexed || wasPickedInPreview)) {
      forgetIndexedSelection()
    }
  }


  /**
   * Inner load body — preconditions checked + in-flight flag managed by `onViewer`.
   *
   * Every write of the model's state goes through `job` (modelSession.js):
   * a store field through `job.set`, anything else (the scene, the viewer,
   * a window handler, an analytics send) after `job.isCurrent()` or
   * `job.throwIfLeft()`. The user can leave the model at any await below,
   * before or after the next model's load begins; from then the job is not
   * current and writes nothing (#2019). With A → B → A the return is a new
   * session, so a run of the first A never reads as current again.
   *
   * @param {object} job this run (a LoadJob of the active session)
   * @param {object} [options]
   * @param {boolean} [options.isReturn] a return to a session at rest or
   *   evicted in the background (slice 3b-ii, `ReturnKind.RELOAD`): its
   *   state is kept, its selection, hides, display and camera put back on
   *   the model this run brings up
   */
  async function onViewerInternal(job, {isReturn = false} = {}) {
    // This run's abort signal under the in-app switch, undefined with the
    // kill switch on (open-205 #2011 step A).
    const loadSignal = job.signal
    // Whether this open is the page's first or one switched to in-app, and
    // the page's nav mode, as Sentry scope tags from here on, so this load's
    // failure capture and any later exception on the model say which it was
    // (utils/reportModelOpen.js, open-205 step F). The GA events below take
    // the same `open_kind`. And whether this viewer is one kept from an
    // earlier open (open-t200 slice 2e), read before bindRoot below shows
    // this run's root in it.
    tagModelOpen(modelPath, {isViewerKept: viewer.isKeptFor?.(job.session.root) === true})
    job.set({isModelReady: false})
    // open-205 #2043: the canvas is live from the load's first preview mesh,
    // during the parse, so scene picks are too: the handler takes picks on
    // the preview (canvasDoubleClickHandler) until the finished model is in.
    // onModel installs it again at the end, as before.
    pendingPreviewPickRef.current = null
    previewPickedRef.current = false
    // The run's root (ctx.root, layering.md §4.3) is shown from here, empty:
    // everything the load adds goes under it, and the viewer follows the
    // load's events on it (viewer/loadFollow.js). A return to a session at
    // rest shows it with the camera its leave kept (unless a `#c:` link pins
    // one), which the load's placement then leaves (bindRoot decides it).
    const keptViewState = isReturn ? job.session.viewState : null
    bindRoot(job, {viewState: keptViewState}).bindWindowHandler('ondblclick', canvasDoubleClickHandler)

    // The theme's highlight on the selection and hover materials. A theme
    // change mid-load under one viewer sets their colour in place
    // (viewerTheme.js#applyThemeInPlace).
    applySelectionMaterials(viewer, theme)

    debug().log('CadView#onViewer: modelPath:', modelPath)

    // Progress overlay up BEFORE any auth/token waiting. Previously the
    // overlay only appeared once loadModel ran, and loadModel sat behind
    // full auth resolution — a slow Auth0 exchange meant ~10s of frozen
    // screen with no feedback. loadModel refines the message once it runs.
    // The homepage model gets the overlay but no snackbar line: its load is
    // quiet (owner, 2026-11-25; AlertDialogAndSnackbar.jsx hides its live and
    // "Loaded" lines, and this is the plain line before them).
    job.showLoading(isHostedDemoModel(modelPath) ? null : 'Loading model...')

    // Only GitHub-hosted models use the Auth0-brokered token; local files,
    // other external URLs, and Drive (its own connection tokens) shouldn't
    // wait on it at all. Mirror Loader#load's own detection
    // (`pathUrl.host === 'github.com'`) rather than testing `gitpath`:
    // /share/v/gh routes carry a github.com downloadUrl AND a gitpath, but a
    // generic /share/v/u route can point at github.com too and has no
    // gitpath — it still goes through the token-authed Contents API in the
    // loader, so it needs the same grace + authed retry. Non-URL targets
    // (local paths, upload UUIDs) throw in the URL constructor → not GitHub.
    let needsGithubAuth = false
    try {
      needsGithubAuth = new URL(modelPath.downloadUrl || modelPath.filepath).host.toLowerCase() === 'github.com'
    } catch {
      // Relative/local path — not GitHub-hosted.
    }
    // A Drive route with a Drive connection waits too: loadModel uses the
    // connection only for a signed-in user (a private model needs a Bldrs
    // sign-in AND the provider's authorization, design/new/quotas.md §"What
    // counts"), so it has to know which this user is. Without a connection
    // there is nothing to decide; the API-key path is public files only.
    const needsDriveAuth = modelPath.kind === 'provider' && modelPath.provider === 'google' &&
      connections.some((c) => c.providerId === 'google-drive')
    // A remote model (GitHub, Drive, a URL) is metered for a signed-out
    // visitor (quota/anonMeter.js, design/new/quotas.md §"Anonymous
    // metering"), so it waits for sign-in to settle too: a signed-in user
    // read as signed out in Auth0's first moment must not be metered, or
    // gated, as anonymous.
    const needsAnonMeter = isAnonMeteringEnabled() && mayBeAnonRemoteLoad(modelPath)
    let isAuthSettledBeforeLoad = true
    if (needsGithubAuth || needsDriveAuth || needsAnonMeter) {
      try {
        isAuthSettledBeforeLoad = await raceLoadAbort(waitForAuthSettled(AUTH_SETTLE_GRACE_MS), loadSignal)
      } catch (e) {
        // Only the abort rejects here (waitForAuthSettled never does).
        endAbortedLoad(job, {isInAuthWait: true})
        return
      }
    }

    // The anonymous remote-load gate, before anything is downloaded: a
    // refused model doesn't open, and the sign-in gate shows over the empty
    // viewer. Only once sign-in has settled signed out; an unsettled one
    // (past the grace) loads unmetered, as every meter here fails open.
    let lastFreeNotice = null
    if (needsAnonMeter && isAuthSettledBeforeLoad && !isAuthenticatedRef.current) {
      let decision
      try {
        decision = await raceLoadAbort(gateAnonRemoteLoad(modelPath, appPrefix), loadSignal)
      } catch (e) {
        // Only the abort rejects here (gateAnonRemoteLoad never does).
        endAbortedLoad(job)
        return
      }
      if (!decision.open) {
        job.endLoading()
        useStore.getState().setAnonMeterGate(decision.gate)
        return
      }
      // Shown once the model is on screen (below), not over the loading view.
      lastFreeNotice = decision.notice ? {periodEnd: decision.periodEnd ?? null} : null
    }

    // Hidden state belongs to one model: a different path drops it, a viewer
    // re-init of the same path (a theme change) keeps it for the reapply after
    // the load. Before the load, since `loadModel` hands the model to the
    // isolator, whose `setModel` may seed it (scene-graph loader defaults).
    useStore.getState().claimHiddenElementsForModel(modelIdentity(modelPath, installPrefix))

    // open-205 #2029: bring the tree, properties and search up from the
    // model's index, while geometry still streams, instead of after the last
    // mesh. The loader calls onIndexed between the deferred open and the
    // geometry pump and does NOT wait for it (engine/engineModelLoad.js
    // #parse says why): the tree walk runs beside the pump and
    // its tree installs whenever the walk finishes, which on a small or
    // resident model can be after the geometry. Only for Conway (IFC/STEP)
    // cache misses on the streaming path; every other load brings the tree up
    // in onModel, as before.
    //
    // One install path: the end-of-load code below waits for this delivery
    // and onModel reuses its tree (`indexedTree`), walking the finished model
    // only when the index delivered none. `indexedHandle` is this load's
    // handle, cleared from the store once the finished model is in.
    let indexedTree = null
    let indexedHandle = null
    let indexedDelivery = null
    // A walk can settle after the load has failed, as well as after the user
    // has left: neither may install its tree.
    let hasLoadFailed = false
    // Why the index's walk failed, for the load's end to report once.
    let indexedWalkError = null
    const isIndexedTreeStale = () => !job.isCurrent() || hasLoadFailed
    const deliverIndexedTree = async (indexedModel) => {
      if (isIndexedTreeStale()) {
        return
      }
      const rootElt = await readModelTree(indexedModel, {
        isIndexed: true,
        onIndexedFailure: (e) => {
          indexedWalkError = e
        },
      })
      if (rootElt === null || isIndexedTreeStale()) {
        return
      }
      if (await installModelTree(job, indexedModel, rootElt, {isStale: isIndexedTreeStale, indexedModel})) {
        indexedTree = rootElt
        // A pick made on the preview before this tree existed (#2043) can now
        // be resolved against it: its row, its URL path, its properties.
        resolvePendingPreviewPick()
      }
    }
    const onIndexed = (indexedModel) => {
      indexedHandle = indexedModel
      indexedDelivery = deliverIndexedTree(indexedModel).catch((e) => {
        // The end-of-load path reads the tree from the finished model then.
        console.warn('CadView#onIndexed: tree not installed at the index:', e)
      })
      return indexedDelivery
    }

    let tmpModelRef
    let isOOM = false
    const stopWatchingCamera = watchCameraTakenDuringLoad()
    // Paint on demand for the whole load, not only the progressive session's
    // part of it (three/renderDemand.js): before the session begins, the
    // download and the OPFS staging run under the overlay with nothing new
    // to draw, and on software GL sixty paints a second of the empty scene
    // took PSB's `Opening model` from 13 s to 48 s after navigation
    // (design/new/in-app-model-switch.md §4.2a). The session opens its own
    // scope for the parse, which its finish or abort closes without closing
    // this one (renderDemand.js: scopes nest), so a retried attempt stays on
    // demand; the finally below closes this one on every path, so a load
    // can't leave the loop on demand.
    const endOnDemand = viewer.context.getRenderDemand?.()?.begin(viewer.context.getCameraControls?.())
    // open-205 #2043: the loading overlay lifts at the load's first mesh, but
    // only for the load that is still shown. A load the user has left can
    // still put its first mesh into a viewer since disposed (a mesh loader
    // cannot be stopped), and that must not lift the overlay over the next
    // model's empty one (codex review on #2052).
    const onFirstMesh = () => {
      job.set({isFirstMeshShown: true})
    }
    try {
      tmpModelRef = await loadModelWithAuthRetry(modelPath, isAuthSettledBeforeLoad,
        {onIndexed, onFirstMesh, job})
    } catch (e) {
      if (!job.isCurrent()) {
        // Given up or left, not failed (open-205 #2011 step A, #2019):
        // whatever the abort made the load throw is its consequence, and a
        // failure of a load the user has left is not the shown model's. No
        // alert, no load_failed, no Sentry; the store's per-model state was
        // forgotten when the user left (forgetLoadedModel). A session kept in
        // the background that rested meanwhile ends here too, quietly
        // (endUnshownRun); one that failed is closed (LoadJob#runView)
        // and a return loads it again in the open.
        pendingPreviewPickRef.current = null
        endUnshownRun(job)
        return
      }
      // A tree that came up at the index belongs to a model that then never
      // loaded: take it down with the load, so the panels don't offer rows of
      // a model that isn't there, and with it any selection made in it, which
      // Properties and the TopBar would otherwise keep showing (codex review
      // on #2037). A walk still running stays out: isIndexedTreeStale.
      hasLoadFailed = true
      job.markFailed()
      if (indexedTree !== null) {
        forgetIndexedTree(job)
        forgetIndexedSelection()
      } else if (previewPickedRef.current) {
        // The same for a pick on the preview of a load that never indexed
        // (#2043): its element is in no model that is coming.
        forgetIndexedSelection()
      }
      pendingPreviewPickRef.current = null
      // The alert, GA's load_failed and the Sentry capture: loadFailure.js.
      isOOM = reportLoadFailure(e, {
        modelPath,
        installPrefix,
        report: job.report,
        reported: {loadFailure: reportedLoadFailureRef, refusal: reportedRefusalRef},
        setAlert,
        isLegacyUploadRoute: isLegacyUploadRouteRef.current,
        getIsAuthenticated: () => isAuthenticatedRef.current,
      }).isOOM
      return
    } finally {
      // Whatever the outcome, this load attempt is over. The overlay/snack
      // may still be up (set before the grace wait above, or re-set by the
      // authed-retry path after loadModel's own finally cleared it) — a
      // load that ends in an alert must not leave the LoadingBackdrop
      // blocking the error dialog.
      job.endLoading()
      stopWatchingCamera()
      endOnDemand?.()
    }
    if (!tmpModelRef && !isOOM) {
      setAlert('Failed to parse model')
      return
    }

    debug().log('CadView#onViewer: pathToLoad(${pathToLoad}), tmpModelRef: ', tmpModelRef)
    // The index's tree walk runs beside the pump and can outlast it. Wait for
    // it, so the tree installs once — from the index, or else in onModel —
    // and never twice in a race. The model is not ready until its tree is,
    // as before: prod walks the tree here too.
    if (indexedDelivery !== null) {
      await indexedDelivery
    }
    if (!(await job.whenShown())) {
      // Left after the load resolved, while its tree was still being walked
      // (or kept in the background and rested since: endUnshownRun).
      endUnshownRun(job)
      return
    }
    // Reuse the index's tree only while it is still the one shown: an
    // auth retry (loadModelWithAuthRetry) may have replaced the attempt
    // that delivered it.
    const earlyTree = indexedTree !== null && useStore.getState().rootElement === indexedTree ?
      indexedTree : null
    // At most one walk of this model's tree (codex review on #2037): on PSB a
    // walk was ~86 s before conway#753 and is still seconds after it, and
    // this load holds the next one back until it ends. So none when the
    // index's walk failed (report that failure instead); the job is current
    // here (checked just above, nothing awaited since). A walk that came up
    // with a tree has delivered it (earlyTree).
    if (indexedWalkError !== null) {
      reportTreeReadFailure(indexedWalkError)
    }
    const mayWalk = indexedWalkError === null
    await onModel(job, tmpModelRef, earlyTree, {mayWalk})
    if (!(await job.whenShown())) {
      // Left during onModel's tree walk: nothing below (ready, metering, the
      // selection and visibility links, the camera listener) is this model's
      // to write any more. Everything below runs in one synchronous stretch,
      // so this one check covers it. Kept in the background, it waits for a
      // return as loadModel's checks do.
      endUnshownRun(job)
      return
    }
    // The finished model now answers everything the indexed one did, and it
    // is what readers should hold from here (store/IFCSlice.js
    // #selectReadModel). Only this load's own handle: an auth retry may have
    // replaced the attempt that published it.
    if (indexedHandle !== null && useStore.getState().indexedModel === indexedHandle) {
      job.set({indexedModel: null})
    }

    // The view terms, the URL's over what the state holds: the one step a
    // return to a kept model runs too (applyViewTerms). A tree brought up at
    // the index (earlyTree) had a model behind it only now, so anything
    // selected while geometry streamed — a tree row, a search, a link's
    // element path applied as the tree came up — highlighted nothing yet. A
    // return to a session at rest brings back the state and the view it was
    // left with (its kept view state, which the run's root was shown with).
    applyViewTerms({viewState: keptViewState, isSelectionUnpainted: earlyTree !== null, hasKeptModelState: isReturn})

    modelPath.title = tmpModelRef.name // maybe undefined
    setIsViewerLoaded(true)
    job.set({isModelReady: true})
    job.markReady()
    if (lastFreeNotice && job.isCurrent()) {
      // The anonymous meter's non-blocking notice: this open was the
      // period's last free remote model (quota/anonMeter.js). Its own
      // snackbar (AnonLastFreeNotice), since the shared one is the load
      // report's for the next few seconds.
      useStore.getState().setAnonMeterNotice(lastFreeNotice)
    }
    // After the model is on screen, never before: a direct link is metered
    // but not gated (quota/useDirectLinkQuota.js). The Open dialog already
    // recorded what it opened, which the hook sees as alreadyCounted. For
    // Drive, only a download of THIS file says how it was fetched; anything
    // else is left undefined, which the meter counts as private.
    const driveDownload = driveDownloadRef.current?.fileId === modelPath.fileId ?
      driveDownloadRef.current : undefined
    meterDirectLinkLoad(modelPath, driveDownload)
    // Removed when the session closes, as well as with the viewer's camera:
    // the single-viewer step keeps the viewer past a session (§4.10). Kept
    // in the background with its session, counting only while it is shown.
    const session = job.session
    session.bindCloser(trackModelInteraction(viewer, {isShown: () => session.isActive()}))
  }


  /**
   * Step 4 of applyViewTerms for a load whose state was kept from an earlier
   * load of the model (a return to a session at rest, slice 3b-ii,
   * `ReturnKind.RELOAD`): put its selection, hides, isolation and display
   * on the model this load brought up; the URL's `#sel:` and `#d:` terms win over them
   * (the step's next), as on any load. A pick's exact instance ids are the
   * last load's, which a cache hit's batches need not number alike, so the
   * selection goes back by its rows. Residency comes back by itself:
   * ResidencyControl pushes the overrides at the new model's controller.
   * Written to the store, which writes the shown session's state with it
   * (store/modelProjection.js), as the rest of the step does. The cut planes
   * the leave kept go back in the scene too, which the attach puts back on a
   * filled root (rootAttachment.js#restorePlanes), for the step's last term
   * to put in the store, or a `#cp:` link to replace: without them a return
   * from rest came back uncut.
   *
   * @param {object} loadedModel the model the load brought up
   * @param {object|null} viewState the view state the leave kept
   */
  function putKeptStateOnModel(loadedModel, viewState) {
    if (useStore.getState().selectedInstancesExact === true) {
      useStore.setState({selectedInstancesExact: false, selectedInstanceIds: []})
    }
    reapplySelectionToGeometry()
    // A hide takes the element out of the selection (IfcIsolator), but one
    // hidden while selected stays selected, as it was left: put the selection
    // back after the hides, and its paint (as rootAttachment#attach does).
    const selection = useStore.getState().selectedElements
    reapplyHiddenElements(viewer)
    // The leave's snapshot of the hides and the isolation, as the attach puts
    // it on a filled root: the state's hides alone left a model isolated when
    // it was left whole on return (codex on #2448, round 2). The state's
    // hides above stay for a run left before its model was in (an empty
    // snapshot), whose hides were made on its tree at the index. A `#d:`
    // link's hide and iso still win, in the step's next term.
    if (viewer.isolator?.ifcModel && hasKeptVisibility(viewState?.visibility)) {
      restoreKeptVisibility(viewer.isolator, viewState.visibility, {
        get: () => useStore.getState(),
        set: (partial) => useStore.setState(partial),
      })
    }
    if (Array.isArray(selection) && selection.length > 0 && viewer.isolator?.ifcModel) {
      useStore.setState({selectedElements: selection})
      viewer.isolator.paintSelectionFromState()
    }
    const overrides = Object.values(useStore.getState().displayOverrides ?? {})
    if (overrides.length > 0) {
      applyDisplayOverrides(loadedModel, overrides)
    }
    restorePlanes(viewer, loadedModel, viewState?.planes)
  }


  /**
   * loadModel wrapper for the auth-slow path: when the attempt went out
   * before auth settled (grace window in onViewerInternal expired), wait for
   * auth and retry once with what it brings. Per provider:
   *
   * - GitHub: only a failure that is auth-shaped — GitHub masks private
   *   repos as 404 to anonymous callers and rate-limits anonymous IPs with
   *   403 — and only once a GitHub token has landed.
   * - Drive: the attempt read as signed out, so it took the API-key path,
   *   which only serves link-shared files (loadModel never uses a Drive
   *   connection while signed out). If auth then settles signed in and a
   *   Drive connection is saved, retry through the connection. Any failure
   *   qualifies: the API-key download's error has no reliable status, and
   *   this is one retry. Without it a Google-only user's restricted link
   *   stayed failed until a reload, because the auth-state effect's
   *   onViewer is dropped while this load is in flight (codex review on
   *   Share#1977).
   *
   * Everything else rethrows to onViewerInternal's catch unchanged.
   *
   * @param {object} routeResult
   * @param {boolean} isAuthSettledBeforeLoad
   * @param {object} loadOptions passed to every attempt's loadModel; its
   *   `job` is the run's (onViewerInternal)
   * @return {object} loaded model
   */
  async function loadModelWithAuthRetry(routeResult, isAuthSettledBeforeLoad, loadOptions) {
    const {job} = loadOptions
    try {
      return await loadModel(routeResult, loadOptions)
    } catch (error) {
      if (isAuthSettledBeforeLoad || !job.isCurrent()) {
        throw error
      }
      if (routeResult.kind === 'provider' && routeResult.provider === 'google') {
        job.showLoading()
        await raceLoadAbort(waitForAuthSettled(AUTH_SETTLE_RETRY_MS), job.signal)
        // Without a signal (the kill switch) the wait is not raced: a run
        // left meanwhile stops here rather than download again.
        job.throwIfLeft()
        const hasDriveConnection = useStore.getState().connections.some((c) => c.providerId === 'google-drive')
        if (!isAuthenticatedRef.current || !hasDriveConnection) {
          // Settled signed out (or nothing to retry with): the API-key
          // failure was the real answer.
          throw error
        }
        debug().log('CadView#loadModelWithAuthRetry: Drive load ran before sign-in settled; retrying via connection')
        return await loadModel(routeResult, loadOptions)
      }
      if (!isAuthShapedLoadError(error)) {
        throw error
      }
      // loadModel's finally just cleared the overlay; keep it up while we
      // wait for the token — to the user this is still the same load.
      job.showLoading()
      await raceLoadAbort(waitForAuthSettled(AUTH_SETTLE_RETRY_MS), job.signal)
      job.throwIfLeft()
      if (!useStore.getState().accessToken) {
        // Auth settled without a GitHub token (logged out, Google-only) —
        // the anonymous failure was the real answer.
        throw error
      }
      debug().log('CadView#loadModelWithAuthRetry: anonymous load failed auth-shaped; retrying with token')
      return await loadModel(routeResult, loadOptions)
    }
  }


  /**
   * Load IFC helper used by 1) useEffect on path change and 2) upload button
   *
   * @param {object} routeResult
   * @param {object} [options]
   * @param {Function} [options.onIndexed] handed the model at its index while
   *   geometry still streams (open-205 #2029); see onViewerInternal
   * @param {Function} [options.onFirstMesh] called when a progressive load's
   *   first geometry is on screen (open-205 #2043); see onViewerInternal
   * @param {object} options.job the run (onViewerInternal; modelSession.js).
   *   Its signal, under the in-app switch, goes to the Loader (open-205 #2011
   *   step A); it is checked after each await here, so a load the user has
   *   left writes nothing (the model, the scene, the isolator, the open's
   *   analytics), whether or not its work could be stopped (#2019)
   * @return {object} loaded model
   */
  async function loadModel(routeResult, {onIndexed, onFirstMesh, job}) {
    const signal = job.signal
    const isGoogleResult = routeResult.kind === 'provider' && routeResult.provider === 'google'
    const filepath = isGoogleResult ? routeResult.downloadUrl : (routeResult.downloadUrl || routeResult.filepath)
    const gitpath = routeResult.gitpath
    // Without OPFS a local file lives only in the memory of the page that
    // opened it (loader/inMemoryUploads.js, #1906). A /v/local-only/ URL this page
    // doesn't hold — a reload, or the link opened anywhere else — can't load,
    // so say that rather than let the Loader fetch a blob URL that never
    // existed here. The route, not the Loader's `testUuid` heuristic, decides
    // what is an upload: a Drive blob URL and a hosted `<uuid>.ifc` pass that
    // test too.
    if (routeResult.isUploadedFile === true && isOpfsAvailable === false) {
      const storageId = routeResult.filepath.split('/').pop()
      if (!hasInMemoryUpload(storageId)) {
        throw new InMemoryUploadGoneError(storageId)
      }
    }
    const loadingMessageBase = `Loading ${isGoogleResult ? routeResult.fileId : filepath}`
    // Quiet for the homepage model, as above. The stall watchdog below still
    // speaks for it: a homepage load that stalls is a problem worth seeing.
    job.showLoading(isHostedDemoModel(routeResult) ? null : loadingMessageBase)

    // Per-load progress reporter (conway #301): accumulates the normalized
    // load-log report (status-bar expando + post-load dialog + console
    // mirror), Sentry breadcrumbs, and the stall watchdog. Ended in the
    // finally below. Live progress renders in the snackbar (AlertDialogAndSnackbar),
    // so the snackbar keeps only the base "Loading <file>" message.
    // This attempt's own reporter (LoadJob#beginReport): it writes the
    // store only while the run is current, so a load the user has left,
    // unwinding after the next one began, can't write into or end the next
    // one's.
    const report = job.beginReport({
      fileInfo: isGoogleResult ? `gdrive:${routeResult.fileId}` : filepath,
      onStall: (lastEvent) => {
        const where = lastEvent?.phase ? ` on ${lastEvent.phase}` : ''
        job.updateLoadingMessage(`${loadingMessageBase}: still working${where}…`)
      },
    })

    // This attempt's load context (layering.md §4.3), from its run: the run's
    // signal and engine port (every engine this load parses into is a lease
    // the session records and releases, never the viewer's), the session's
    // root (shown since the run began, bindRoot in onViewerInternal), the run
    // as the state writer (the OPFS file the model was read from, its GLB
    // artifact and its report are the model's state, which a load the user
    // has left writes nowhere), and the page's environment. Its progress goes
    // to `report`.
    const loadContext = (isOpfsAvailableForLoad) => job.loadContext({
      report, viewer, hooks: {onIndexed, onFirstMesh}, env: {isOpfsAvailable: isOpfsAvailableForLoad},
    })
    let loadedModel
    // Captured in the catch so the finally can tell the report's end whether
    // the load succeeded (success grace line) or failed (error grace line),
    // even though the error is re-raised to onViewerInternal's handler.
    let loadError = null
    try {
      if (isGoogleResult) {
        // Never a Drive connection while signed out: its token may outlive the
        // Bldrs session (it is in localStorage), and using it would open a
        // restricted file to someone the quota can't meter. Signed out takes
        // the API-key path below, which only serves link-shared files, so a
        // restricted one fails with the usual alert. Sign-out also clears the
        // connection outright (connections/useSignedOutDriveCleanup.js); this
        // covers a load that starts before that runs. If auth hadn't settled
        // within onViewerInternal's grace, this attempt reads as signed out,
        // and loadModelWithAuthRetry retries through the connection once auth
        // settles signed in.
        const connection = isAuthenticatedRef.current ?
          connections.find((c) => c.providerId === 'google-drive') :
          undefined
        driveDownloadRef.current = {fileId: routeResult.fileId, connection: connection || null}
        // The same record for the export side (quota/driveExportVisibility.js),
        // which classifies a Drive file's sharing from it as the meter does.
        useStore.getState().setModelDriveDownload(driveDownloadRef.current)
        if (connection) {
          // OAuth path: authenticated download for private files
          const browser = getBrowser('google-drive')
          const download = await raceLoadAbort(browser.getFileDownload(connection, null, routeResult.fileId), signal)
          const blobUrl = URL.createObjectURL(download.blob)
          try {
            loadedModel = await load({url: blobUrl}, loadContext(false))
          } finally {
            // The URL pins the whole download for the life of the page, and
            // each load mints a new one (a theme toggle reloads the model).
            // `load` has read the bytes into memory by the time it settles,
            // and a retry downloads again, so nothing needs this URL after
            // (open-205, #2018).
            URL.revokeObjectURL(blobUrl)
          }
        } else {
          // API key fallback: works for public files and route tests without a
          // connection. Only a file shared "Anyone with the link" (or
          // published) downloads this way, which is why the quota meter
          // treats a Drive file loaded here as public.
          loadedModel = await load({url: routeResult.downloadUrl}, loadContext(false))
        }
      } else {
        // Read the token at call time, not from the render closure — the
        // auth grace/retry flow in onViewerInternal can land a token
        // mid-flight, and the closure would still hold the pre-resolution
        // (usually empty) value.
        const tokenNow = useStore.getState().accessToken
        loadedModel = await load({
          url: filepath,
          accessToken: tokenNow,
          // Route provenance, which the loader can't recover from `filepath`
          // alone: /v/local-only/<id> and /v/p/<id> give the same URL (#1956).
          isUploadedRoute: routeResult.isUploadedFile === true,
        }, loadContext((gitpath && gitpath === 'external') ? false : isOpfsAvailable))
      }
    } catch (error) {
      loadError = error
      if (isOutOfMemoryError(error)) {
        error.isOutOfMemory = true
      }
      // Bubble every loader error up to onViewerInternal's catch so it can
      // (1) set the alert once with the actual Error and (2) capture it
      // once via its captureException call. Previously generic errors
      // were swallowed here with setAlert(error)+return — and then the
      // outer `if (!tmpModelRef && !isOOM)` branch overwrote the alert
      // with the string "Failed to parse model", producing a second
      // Sentry issue (SHARE-N5) for every real loader failure already
      // tracked as SHARE-RS. The previous code already re-threw the
      // typed OOM and NeedsReconnect cases for the same reason; this
      // generalises that pattern to every loader error.
      throw error
    } finally {
      // Freeze the report (Total line) + stall watchdog off. The
      // reporter's last-event state stays queryable after end —
      // onViewerInternal's catch stamps it onto Sentry via
      // attachFailureContext before capturing. The captured error (or
      // null on success) drives the end-of-load grace snackbar.
      report.end(loadError, {isAborted: isAborted(signal)})
      job.hideLoading()
    }
    // `load` checks the signal itself, up to its last await; this is the
    // step from there to the store, and the check for a load that could not
    // be stopped (a mesh parse) or had no signal (the kill switch) but whose
    // session the user has left meanwhile. A session kept in the background
    // (slice 3b-ii) has its model now, and its GLB writer is scheduled: it
    // rests once that is done, unless the user comes back first, when this
    // goes on (LoadJob#whenShown).
    job.markLoaded()
    if (!(await job.whenShown())) {
      throw new LoadAbortedError()
    }


    // Fix for https://github.com/bldrs-ai/Share/issues/91
    //
    // TODO(pablo): huge hack. Somehow this is getting incremented to
    // 1 even though we have a new IfcViewer instance for each file
    // load.  That modelID is used in the IFCjs code as [modelID] and
    // leads to undefined refs e.g. in prePickIfcItem.  The id should
    // always be 0.
    loadedModel.modelID = 0
    // Before the store shows the model: the edit session saves its edits under
    // this key (session/edit/editLogKey.js says why not under `modelPath`).
    noteEditLogKey(loadedModel, job.session.modelKey)
    job.set({
      model: loadedModel,
      // A volume (a CT/MR scan, `loader/nrrd.js`) has no elements and no
      // properties, so its Properties panel would only ever be empty. Set on
      // every load, so the next model gets it back.
      isPropertiesEnabled: !isVolumeModel(loadedModel),
    })
    // For App API.  TODO(pablo): doublecheck this method still works with this
    // arg.. expected a url
    updateLoadedFileInfo(job)

    // Read once, for this load: loadModel is also called outside
    // onViewerInternal's watch (an upload), which must not see this load's.
    const isCameraTakenDuringLoad = isCameraTakenDuringLoadRef.current
    isCameraTakenDuringLoadRef.current = false
    placeModelInScene(viewer, loadedModel, {location, isCameraTakenDuringLoad, report})
    // From here the camera is a pose to keep at a leave (rootBinding.js
    // `isFramed`): before it, a leave keeps none and the return is framed.
    if (rootBindingRef.current?.isFor(job.session, viewer)) {
      rootBindingRef.current.markFramed()
    }

    // TODO(pablo): centralize capability check somewhere
    if (loadedModel.ifcManager) {
      await viewer.isolator.setModel(loadedModel)
      // Left while the isolator took the model: not an open to count. Kept
      // in the background, it waits for a return as above.
      if (!(await job.whenShown())) {
        throw new LoadAbortedError()
      }
    } else {
      console.warn('CadView#loadedModel: model without manager:', loadedModel)
    }

    // The engagement window, the no-geometry alert and the open's analytics:
    // modelOpenEvents.js.
    reportModelOpened(routeResult, loadedModel, {
      installPrefix,
      report,
      refs: {engagementStop: stopModelEngagementRef, refusal: reportedRefusalRef, open: reportedOpenRef},
      setAlert,
      getIsAuthenticated: () => isAuthenticatedRef.current,
    })

    return loadedModel
  }


  /**
   * Analyze loaded IFC model to configure UI elements.
   *
   * @param {object} job the run (see onViewerInternal)
   * @param {object} m IFCjs loaded model.
   * @param {object|null} [earlyTree] The tree already brought up from this
   *   load's index (open-205 #2029), or null to read it from `m` now.
   * @param {object} [options]
   * @param {boolean} [options.mayWalk] False when `m`'s tree must not be read
   *   here: its index's walk failed, so the load's end reports that instead
   *   (onViewerInternal).
   */
  async function onModel(job, m, earlyTree = null, {mayWalk = true} = {}) {
    assertDefined(m)
    debug().log('CadView#onModel', m)
    // TODO(pablo): centralize capability check somewhere
    if (!m.ifcManager) {
      console.warn('CadView#onModel, model without manager:', m)
      return
    }
    // Bound for this session: closing it unbinds them, so they never reach
    // the next model's page through this render's viewer (modelSession.js).
    job.ifCurrent(() => {
      const binding = bindRoot(job)
      if (binding === NO_BINDING) {
        // A disposed viewer's: no handler of its may reach the window.
        return
      }
      binding.bindWindowHandler('ondblclick', canvasDoubleClickHandler)
      setKeydownListeners(viewer, selectItemsInScene)
      binding.bindWindowHandler('onkeydown', window.onkeydown)
    })
    // Everything below here needs the rootElt, which may not be available
    // if we can't read the full model structure.
    if (earlyTree === null) {
      if (!mayWalk) {
        return
      }
      const rootElt = await readModelTree(m, {isIndexed: false})
      if (rootElt === null) {
        return
      }
      await installModelTree(job, m, rootElt)
    }
    // Load-time property reads are done: drop Conway's materialised
    // entity/descriptor caches (the 'names' walk + type sweep touched
    // O(products) entities). Entities rematerialise transparently on the
    // next property access (Properties panel, GLB cache writer), so this
    // only bounds memory. Conway extension — optional-chained so older
    // conway versions no-op. The IsModelOpen gate keeps cache-hit GLB
    // loads silent: they carry no `model.engine` (they share the viewer's
    // `viewer.IFC.loader.ifcManager`, which never opens model 0), and an
    // ungated release would log a spurious model-undefined error.
    // Released here at the load's end even when the tree came up at the
    // index: the walk's entities are what the tree's first property reads
    // hit while the geometry streamed.
    const engine = m.engine
    if (engine && !engine.closed) {
      engine.release?.({entityCache: true})?.catch?.(() => null)
    }
  }


  /**
   * Tell the user the model's tree couldn't be read, and Sentry why.
   *
   * @param {Error} e
   */
  function reportTreeReadFailure(e) {
    setAlert('Could not read full model structure.  Only model geometry will be available.')
    captureException(e, 'Could not read full model structure')
    console.error(e)
  }


  /**
   * Read the spatial tree from `m`, writing nothing to the store. Split from installModelTree so the index path (open-205 #2029) can
   * read the tree, check the load is still current, and only then show it.
   *
   * @param {object} m a loaded model, or the model at its index
   *   (makeIndexedModelHandle): both carry the same spatial surface
   * @param {object} options
   * @param {boolean} options.isIndexed True at the index. A failure there is
   *   logged, handed to `onIndexedFailure` and answers null; the load's end
   *   raises the alert for it, once, and does not walk the tree again.
   * @param {Function} [options.onIndexedFailure] `(error) => void`, at the index
   * @return {Promise<object|null>} the tree root, or null when it can't be read
   */
  async function readModelTree(m, {isIndexed, onIndexedFailure}) {
    let rootElt
    try {
      // Three sources, in preference order:
      //   1. Model's own `getSpatialStructure` (instance method) — attached
      //      by `decorateConwayDirectIfcModel` on cache-miss Conway-direct
      //      parses (routes to `engine.tree`),
      //      by `makeIndexedModelHandle` on the same parses at their index,
      //      or by `convertToShareModel` on cache-hit GLBs that carry the
      //      `BLDRS_spatial_tree` extension (closure returning the cached
      //      tree). `hasOwnProperty` discriminates this from wit-three's
      //      `IFCModel.prototype.getSpatialStructure` which takes no args
      //      and would silently drop `withProperties=true`.
      //   2. Wit-three's `m.ifcManager.getSpatialStructure(0, ...)` —
      //      legacy fallback. Post-Slice-5b this won't work for IFC
      //      parses (wit-three's `state.models[modelID]` is empty
      //      because we skipped its parse), but the branch stays as a
      //      defensive fallback for non-IFC models that decorated with
      //      `ifcManager` shims via `convertToShareModel`.
      //
      // `'names'` (Conway extension) fetches the tree with only the
      // Name/LongName/GlobalId handles each load-time consumer here
      // actually reads (setupLookupAndParentLinks: expressID;
      // SearchIndex + reifyName: Name/LongName/GlobalId/type;
      // groupElementsByTypes: Name/LongName/type) instead of the old
      // `true`, which flattened and retained every spatial node's FULL
      // attribute record — O(products) memory pinned for the session
      // that the Properties panel re-fetches on demand anyway. The
      // cache-hit GLB closure ignores the flag (tree pre-serialised);
      // wit-three's legacy shim treats any truthy value as `true`.
      const hasOwnSpatialStructure =
        Object.prototype.hasOwnProperty.call(m, 'getSpatialStructure')
      if (hasOwnSpatialStructure) {
        rootElt = await m.getSpatialStructure(0, 'names')
      } else {
        rootElt = await m.ifcManager.getSpatialStructure(0, 'names')
      }
    } catch (e) {
      if (isIndexed) {
        // Reported at the load's end instead (onViewerInternal), once, so a
        // model whose tree can't be read raises one alert.
        console.warn('CadView#readModelTree: tree not readable at the index:', e)
        onIndexedFailure?.(e)
        return null
      }
      reportTreeReadFailure(e)
      return null
    }
    debug().log('CadView#readModelTree: rootElt: ', rootElt)
    if (rootElt.expressID === undefined) {
      if (isIndexed) {
        console.warn('CadView#readModelTree: tree at the index has no root express ID')
        onIndexedFailure?.(new Error('Model has undefined root express ID'))
        return null
      }
      throw new Error('Model has undefined root express ID')
    }
    return rootElt
  }


  /**
   * Bring up a read tree: the element lookup, the search index, the root's
   * display name, the NavTree root and the types view.
   *
   * Writes nothing once the user has moved to another model. The check sits
   * after the one await and before the first write, so every write then lands
   * in one synchronous run and none can republish this model's tree under the
   * next (codex review on #2037). The store's half is one `job.set`, so the
   * panels see the tree and its model together.
   *
   * @param {object} job the run (see onViewerInternal)
   * @param {object} m the model the tree was read from
   * @param {object} rootElt from readModelTree
   * @param {object} [options]
   * @param {Function} [options.isStale] True when the tree must not go up for
   *   another reason than the job (the load has failed; onViewerInternal)
   * @param {object} [options.indexedModel] The model at its index, published
   *   with the tree it was read from (open-205 #2029), so the panels never
   *   pair this tree with the model shown before it
   *   (store/IFCSlice.js#selectReadModel).
   * @return {Promise<boolean>} whether the tree was installed
   */
  async function installModelTree(job, m, rootElt, {isStale = () => false, indexedModel = null} = {}) {
    // Root display name, in preference order: real properties from the
    // parser (IFC project Name/LongName), then whatever the tree root
    // already carries (convertToShareModel's composed
    // "<sceneName> (<fileName>)" for plain GLB/OBJ — see #1595), then
    // the generic 'Model' placeholder. The previous unconditional
    // overwrite stamped 'Model' over every non-IFC root because
    // getProperties has nothing for unstructured models. Read before
    // anything is written; applied after the search index is built, which
    // indexes the root under the name it came with, as it always has.
    const tmpProps = await viewer.getProperties(0, rootElt.expressID)
    if (!job.isCurrent() || isStale()) {
      return false
    }
    setupLookupAndParentLinks(rootElt, elementsById)
    buildSearchIndex(m, rootElt)
    if (tmpProps && (tmpProps.Name || tmpProps.LongName)) {
      rootElt.Name = tmpProps.Name ?? rootElt.Name
      rootElt.LongName = tmpProps.LongName ?? rootElt.LongName
    } else if (!rootElt.Name && !rootElt.LongName) {
      rootElt.Name = {value: 'Model'}
      rootElt.LongName = {value: 'Model'}
    }
    // Ids are only unique within one file — transient anonymous-geometry
    // rows from the previous model must not leak into this tree.
    useStore.getState().clearTransientTreeNodes()
    job.set({
      ...(indexedModel !== null ? {indexedModel} : {}),
      rootElement: rootElt,
      elementTypesMap: groupElementsByTypes(rootElt),
    })
    return true
  }


  /**
   * Take down a tree brought up at the index of a load that then failed
   * (open-205 #2029): with no model behind it, its rows would select, search
   * and show properties for a model that never arrived. Only while the run
   * is current: otherwise the tree up is another model's.
   *
   * @param {object} job the run whose tree it is (see onViewerInternal)
   */
  function forgetIndexedTree(job) {
    if (job.isCurrent()) {
      forgetIndexedTreeState()
    }
  }


  /**
   * The writes of forgetIndexedTree: the store's (store/modelState.js) and
   * the view's element lookup.
   */
  function forgetIndexedTreeState() {
    forgetIndexedTreeInStore()
    for (const id of Object.keys(elementsById)) {
      delete elementsById[id]
    }
  }


  /**
   * Drop a selection made in the tree of a model the user has left while it
   * was still at its index, or whose load failed after it (open-205 #2029;
   * codex review on #2037): the rows,
   * anchors, instances, occurrence and the Properties element. A model that
   * finished loading has its selection reset by onModelPath's resetState; one
   * left at its index never reached isModelReady, so nothing else would, and
   * if the next model then failed before its own index, the left model's
   * selection and properties stayed up under its URL. Clearing the selection
   * also re-runs the selection effect, whose cleanup marks a property lookup
   * still in flight for the left model stale, so it can't land afterwards.
   *
   * Only on the identity change, never before a replay: the replay is for the
   * model the URL shows, whose `#sel:` link (selectFromSelectionHash) applies
   * once its tree is up, and that selection must stand. The URL is not
   * touched here. #2019's sessions turn this clear into restoring each
   * model's own selection when the user returns to it.
   */
  function forgetIndexedSelection() {
    selectItemsInScene([], false)
    setSelectedElement(null)
  }


  /**
   * Re-run the current selection against the scene, for a selection made
   * while geometry was still streaming (open-205 #2029). At the time, the
   * scene half of it found nothing: `setSelection` had no model to paint, and
   * a STEP row resolved to no instances. The logical selection — the rows,
   * the anchors, the occurrence — is in the store, so this goes back through
   * the same funnel a tree click takes, without touching the URL.
   */
  function reapplySelectionToGeometry() {
    const state = useStore.getState()
    const selected = state.selectedElements
    if (!Array.isArray(selected) || selected.length === 0) {
      return
    }
    const occurrencePath = Array.isArray(state.selectedOccurrencePath) &&
      state.selectedOccurrencePath.length > 0 ? state.selectedOccurrencePath : null
    const solidExpressId = state.selectedSolidExpressId ?? null
    // A tree row's occurrence resolves to its instances only now there are any;
    // with no occurrence, selectItemsInScene resolves the anchors itself. A
    // scene pick's exact instances are kept as they are: the finished model
    // narrows a pick to the instance it hit.
    let isExact = state.selectedInstancesExact === true &&
      Array.isArray(state.selectedInstanceIds) && state.selectedInstanceIds.length > 0
    let instanceIds = isExact ? state.selectedInstanceIds :
      (occurrencePath === null ? [] : occurrenceInstanceIds(occurrencePath, true, solidExpressId))
    const anchors = Array.isArray(state.selectedAnchorIds) && state.selectedAnchorIds.length > 0 ?
      state.selectedAnchorIds.map(Number) : null
    const rootGeometryId = state.selectedRootGeometryId ?? null
    // A root-level pick made before its shell's durable instance existed (a
    // STEP preview pick, #2089) is the product's row plus the shell's
    // geometry. Now there are instances: the shell it hit, as a pick on the
    // finished model selects it (#1909), not the whole product the row means.
    if (!isExact && occurrencePath === null && rootGeometryId !== null) {
      const shells = rootLevelShellInstances(selected, rootGeometryId)
      if (shells.length > 0) {
        instanceIds = shells
        isExact = true
      }
    }
    selectItemsInScene(selected.map(Number), false, instanceIds, occurrencePath, solidExpressId, anchors, false,
      {occurrenceRows: state.selectedOccurrenceRows ?? null})
    useStore.getState().setSelectedInstancesExact(isExact)
    useStore.getState().setSelectedRootGeometryId(rootGeometryId)
  }


  /**
   * Restore a link's multi-selection (`#sel:`, selectionHash.js) over the
   * single one its path carries, as a shift-click selection would hold it:
   * the rows as anchors, with their descendants for the scene highlight
   * (`elementSelection`). Rows the tree doesn't have are dropped; nothing
   * resolving leaves the path's selection.
   */
  function selectFromSelectionHash() {
    const refs = readSelectionHash(window.location)
    if (!refs) {
      return
    }
    // STEP occurrences (`o` refs, #2531) keep which copy of a reused part was
    // selected; their ids join the anchors in the token's order, each once
    // (`resolveSelection`: the last anchor is the active element).
    const {anchors, occurrenceRows} = resolveSelection(
      refs, viewer, useStore.getState().rootElement, (id) => Boolean(elementsById[id]))
    if (anchors.length === 0) {
      return
    }
    // Already the selection (the token was written from it): leave it, with
    // its per-instance highlight.
    const state = useStore.getState()
    const current = new Set((state.selectedAnchorIds ?? []).map(String))
    const heldKeys = occurrenceRowKeySet(state.selectedOccurrenceRows)
    const wantedKeys = occurrenceRowKeySet(occurrenceRows)
    const isSameRows = (heldKeys?.size ?? 0) === (wantedKeys?.size ?? 0) &&
      [...(wantedKeys ?? [])].every((key) => heldKeys.has(key))
    if (isSameRows && current.size === anchors.length && anchors.every((id) => current.has(String(id)))) {
      return
    }
    const ids = new Set()
    for (const id of anchors) {
      ids.add(id)
      getDescendantExpressIds(elementsById[id]).forEach((descendant) => ids.add(descendant))
    }
    selectItemsInScene([...ids], false, [], null, null, anchors, false,
      {occurrenceRows: occurrenceRows.length > 0 ? occurrenceRows : null})
  }


  /**
   * Select the element of a preview mesh the user double-clicked during a
   * Conway load (open-205 #2043).
   *
   * Once the tree is up (the index, #2029) this is the finished model's pick:
   * `elementSelection`, the same funnel, which writes the URL path and takes
   * the element's descendants for the highlight. Before it there is nothing
   * to resolve the id against, so the bare id is selected — the preview
   * paints it (`ShareViewer#setPreviewSelection`) and the URL is left alone —
   * and the pick waits in `pendingPreviewPickRef` for the tree. Shift is not
   * a multi-select then: a toggle needs the rows it would toggle.
   *
   * @param {number} expressId the picked element
   * @param {boolean} isShiftKeyDown
   */
  function selectFromPreviewPick(expressId, isShiftKeyDown) {
    previewPickedRef.current = true
    if (useStore.getState().rootElement === null) {
      pendingPreviewPickRef.current = expressId
      selectItemsInScene([expressId], false)
      return
    }
    pendingPreviewPickRef.current = null
    if (elementsById[expressId] !== undefined) {
      elementSelection(viewer, elementsById, selectItemsInScene, isShiftKeyDown, expressId)
    } else {
      // A product the tree doesn't list: selected by id, as the finished
      // model's own picks fall back to when the tree has no row for them.
      selectItemsInScene([expressId], false)
    }
  }


  /**
   * Select the row of a durable batch the user double-clicked while it is
   * still streaming in. Once the tree is up this is the finished model's
   * per-instance pick (`selectFromInstancePick`), from the same row, so the
   * selection — element or occurrence, and the instance that narrows its
   * highlight — is the one the finished model will have. Before the tree,
   * like a preview pick: the bare owner id is selected, and the row waits in
   * `pendingPreviewPickRef` for the tree.
   *
   * @param {object} pick `{parentExpressId, instanceId, occurrencePath,
   *   geometryId}` (`streamingPickOf`)
   * @param {boolean} isShiftKeyDown
   */
  function selectFromStreamingPick(pick, isShiftKeyDown) {
    previewPickedRef.current = true
    if (useStore.getState().rootElement === null) {
      pendingPreviewPickRef.current = pick
      // A durable row's instance is the pick's exact narrowing; a STEP
      // preview mesh has no instance yet, only its occurrence, which the
      // preview and the streaming rows are painted by.
      const isRowPick = pick.instanceId !== null && pick.instanceId !== undefined
      selectItemsInScene([pick.parentExpressId], false, isRowPick ? [pick.instanceId] : [],
        pick.occurrencePath?.length > 0 ? pick.occurrencePath : null)
      useStore.getState().setSelectedInstancesExact(isRowPick)
      // A root-level shell (`[]`): no path tells it from the product's other
      // shells, which share its owner; its geometry does.
      const isRootLevel = Array.isArray(pick.occurrencePath) && pick.occurrencePath.length === 0
      useStore.getState().setSelectedRootGeometryId(isRootLevel ? (pick.geometryId ?? null) : null)
      return
    }
    pendingPreviewPickRef.current = null
    selectFromInstancePickRow(pick, isShiftKeyDown)
  }


  /**
   * The per-instance pick funnel for a row read off a durable batch, while
   * it streams (`streamingPickOf`) or once decorated: one translation of a
   * row into `selectFromInstancePick`'s arguments.
   *
   * @param {object} pick `{parentExpressId, instanceId, occurrencePath,
   *   geometryId}`
   * @param {boolean} isShiftKeyDown
   */
  function selectFromInstancePickRow(pick, isShiftKeyDown) {
    selectFromInstancePick({
      parentExpressId: pick.parentExpressId,
      instanceId: pick.instanceId,
      rawOccurrencePath: pick.occurrencePath ?? null,
      isRootLevel: Array.isArray(pick.occurrencePath) && pick.occurrencePath.length === 0,
      pickedGeometryId: pick.geometryId ?? null,
      isShiftKeyDown,
    })
  }


  /**
   * Resolve a preview pick made before the index, now that the tree is up
   * (open-205 #2043): re-select it through the finished model's funnel, which
   * writes its URL path and expands the tree to it, and so re-runs the
   * selection effect, which reads its properties from the model at its index.
   * A pick something has since replaced (the assistant's selection funnel,
   * say) is dropped, and the selection that replaced it is re-run instead:
   * the selection effect held its properties back for the index too. An
   * element the tree doesn't have keeps its bare-id selection, re-run only
   * for its properties.
   */
  function resolvePendingPreviewPick() {
    const pending = pendingPreviewPickRef.current
    pendingPreviewPickRef.current = null
    if (pending === null) {
      return
    }
    // A durable-batch row (selectFromStreamingPick) or a preview's element id.
    const isRow = typeof pending === 'object'
    const expressId = isRow ? pending.parentExpressId : pending
    const anchors = useStore.getState().selectedAnchorIds ?? []
    if (anchors.length !== 1 || Number(anchors[0]) !== expressId) {
      reapplySelectionToGeometry()
      return
    }
    if (isRow) {
      selectFromInstancePickRow(pending, false)
    } else if (elementsById[expressId] !== undefined) {
      elementSelection(viewer, elementsById, selectItemsInScene, false, expressId)
    } else {
      selectItemsInScene([expressId], false)
    }
  }


  /**
   * Note whether the user drives the camera while a model loads, for the
   * end-of-load fit (loadModel). camera-controls sends `controlstart` for a
   * drag and only `control` for a wheel zoom, and our camera UIs send
   * USER_CAMERA_EVENT (renderDemand.js#noteUserCamera); all are the user.
   * It starts from what bindRoot decided as the run's root was shown (a kept
   * pose is taken), which onViewerInternal does before this.
   *
   * @return {Function} stops watching
   */
  function watchCameraTakenDuringLoad() {
    const controls = viewer?.context?.getCameraControls?.()
    if (typeof controls?.addEventListener !== 'function') {
      return () => undefined
    }
    const onTake = () => {
      isCameraTakenDuringLoadRef.current = true
    }
    controls.addEventListener('controlstart', onTake)
    controls.addEventListener('control', onTake)
    controls.addEventListener(USER_CAMERA_EVENT, onTake)
    return () => {
      controls.removeEventListener?.('controlstart', onTake)
      controls.removeEventListener?.('control', onTake)
      controls.removeEventListener?.(USER_CAMERA_EVENT, onTake)
    }
  }


  /**
   * Handle double click event on canvas.
   *
   * @param {Event} event - The double click event
   */
  function canvasDoubleClickHandler(event) {
    try {
      if (!event.target || event.target.tagName !== 'CANVAS') {
        return
      }

      const picker = new Picker(viewer.context)
      // open-205 #2043: while a Conway load streams in, the scene's pickable
      // geometry is its preview, whose meshes say which element they are. The
      // durable batches streaming beside it carry no pick tables until the
      // load's end (incrementalBatchedBuilder#finalize), so they are not
      // raycast: a pick in a spot only they cover selects nothing yet.
      //
      // Beside it, the durable batches themselves, which are pickable from the
      // row they are written (model/streamingBatchPick.js): the builder keeps
      // the very tables finalize stamps. The nearest hit on either wins; where
      // they overlap (IFC: the preview and the durable instance of one element)
      // both name the same element.
      const root = viewer.context.getModelRoot()
      const loadTargets = [...loadPreviewGroups(root), ...streamingBatchRoots(root)]
      if (loadTargets.length > 0) {
        // The loop may be painting on demand (three/renderDemand.js), which
        // leaves a mesh added since the last paint without its world matrix.
        loadTargets.forEach((target) => target.updateMatrixWorld(true))
        for (const hit of picker.castRay(loadTargets)) {
          // A STEP preview mesh knows its occurrence: the same funnel as a
          // durable row, with no instance yet.
          const occurrencePick = previewOccurrencePickOf(hit)
          if (occurrencePick !== null) {
            selectFromStreamingPick(occurrencePick, event.shiftKey)
            return
          }
          const previewId = pickPreviewExpressId([hit])
          if (previewId !== null) {
            selectFromPreviewPick(previewId, event.shiftKey)
            return
          }
          const streamingPick = streamingPickOf(hit)
          if (streamingPick !== null) {
            if (viewer.isolator.canBePickedInScene(streamingPick.parentExpressId)) {
              selectFromStreamingPick(streamingPick, event.shiftKey)
            }
            return
          }
          // An AABB imposter or a fallback mesh: stands in front of nothing
          // the user can select, so look past it.
        }
        return
      }
      const pickedAll = picker.castRay(viewer.context.getScene().children)
      if (pickedAll.length === 0) {
        return
      }
      const picked = pickedAll[0]
      // A double-click on the cut-plane gizmo is on the gizmo: it selects
      // nothing, and it must not outline the arrow either. The Picker has
      // already dropped every model hit behind it (pickControls.js).
      if (isOnControl(picked)) {
        return
      }
      const mesh = picked.object
      // TODO(pablo): obsolete? needed this in h3 at some point.
      // Two pick targets must NOT reach the OutlineEffect:
      // - A BatchedMesh: three auto-enables `USE_BATCHING` for it, but
      //   postprocessing's outline ShaderMaterial (DepthComparisonMaterial)
      //   predates BatchedMesh and omits the batching shader chunks, so its
      //   program fails to compile (`batchingMatrix` undeclared) and blanks
      //   the frame. The batched path highlights by recoloring instances
      //   (batchedHighlight) instead, so clear the outline rather than feed
      //   it the batch.
      // - A geometry-less non-Mesh (Spark SplatMesh, #1726): the
      //   OutlineEffect's per-frame update toggles its selection's
      //   `.visible` off around an extra depth-pass scene render; the
      //   scene-level SparkRenderer re-gathers splats during that pass and
      //   sees the mesh hidden, so its async sort alternates between the
      //   full and the empty splat set — the whole model flickers at the
      //   sort cadence. An outline of a gaussian cloud carries no signal
      //   anyway; store/NavTree selection below still applies.
      const outlineable = !mesh.isBatchedMesh && mesh.isMesh === true
      viewer.setHighlighted(outlineable ? [mesh] : null)
      // Per-instance picking path (Conway-direct):
      //   no-shift = just this PlacedGeometry (a STEP pick: its occurrence)
      //   shift    = add it to (or drop it from) the selection, as a
      //              shift-click does in the NavTree and on every other
      //              model. Shift used to mean "the whole IFC element",
      //              which left IFC and STEP the only models without
      //              multi-select from the scene.
      // BatchedMesh render path (`?feature=batchedMesh` / demandGeometry):
      // the raycast sets `batchId` (the per-instance id); resolve it to the
      // parent IFC product, its global occurrence id (the batched "instance
      // id" `setInstanceSelection` narrows the recolor with), and its STEP
      // occurrence path / solid geometry id through the per-batch tables
      // `assembleBatchedModel` attached — the same per-instance pick the
      // merged path resolves through `mesh.instanceMap`.
      if (mesh.isBatchedMesh && mesh.instanceParents) {
        const batchId = picked.batchId
        if (batchId === undefined || batchId < 0) {
          return
        }
        const parentExpressId = mesh.instanceParents[batchId]
        if (parentExpressId === undefined || !viewer.isolator.canBePickedInScene(parentExpressId)) {
          return
        }
        const instanceId = mesh.instanceOccurrenceIds?.[batchId]
        if (instanceId === undefined) {
          // Undecorated batch (no occurrence table): parent-level only.
          selectItemsInScene([parentExpressId], true, [])
          return
        }
        selectFromInstancePick({
          parentExpressId,
          instanceId,
          rawOccurrencePath: mesh.instanceOccurrencePaths?.[batchId] ?? null,
          isRootLevel: mesh.instanceOccurrencePaths?.[batchId]?.length === 0,
          pickedGeometryId: mesh.instanceGeometryIds?.[batchId] ?? null,
          isShiftKeyDown: event.shiftKey,
        })
        return
      }
      if (mesh.instanceMap) {
        const faceIdx = picked.faceIndex
        const instanceId = mesh.instanceMap.getInstanceIdByTriangle(faceIdx)
        if (instanceId === null) {
          return
        }
        const parentExpressId = mesh.instanceMap.getParentExpressIdByInstance(instanceId)
        if (parentExpressId === null) {
          return
        }
        if (!viewer.isolator.canBePickedInScene(parentExpressId)) {
          return
        }
        selectFromInstancePick({
          parentExpressId,
          instanceId,
          rawOccurrencePath: mesh.instanceMap.getOccurrencePathByInstance?.(instanceId) ?? null,
          isRootLevel: mesh.instanceMap.hasEmptyOccurrencePath?.(instanceId) ?? false,
          pickedGeometryId: mesh.instanceMap.getGeometryExpressIdByInstance?.(instanceId) ?? null,
          isShiftKeyDown: event.shiftKey,
        })
        return
      }
      // Non-instance branch: elementSelection funnels through
      // selectItemsInScene, which resets selectedInstanceIds, so a
      // Conway pick followed by a click on a non-Conway mesh no longer
      // leaves the old single-instance subset stuck on the OutlineEffect.
      if (mesh.expressID !== undefined) {
        elementSelection(viewer, elementsById, selectItemsInScene, event.shiftKey, mesh.expressID)
      } else {
        const geom = mesh.geometry
        if (!areDefinedAndNotNull(geom, geom.index)) {
          // throw new Error('Geometry does not have index information.')
          return
        }
        const geoIndex = geom.index.array
        const IdAttrName = 'expressID'
        const eid = geom.attributes[IdAttrName].getX(geoIndex[3 * picked.faceIndex])
        elementSelection(viewer, elementsById, selectItemsInScene, event.shiftKey, eid)
      }
    } catch (e) {
      console.error(e)
    }
  }


  /**
   * Shared tail of the per-instance scene-pick funnel — used by both the
   * merged (`mesh.instanceMap`) and batched (per-batch tables) double-click
   * branches so the two can't drift on the selection contract.
   *
   * Routes through selectItemsInScene (the single selection funnel) so a
   * scene pick gets the same treatment as every other source: store update
   * + element-path permalink in the URL. The parent expressID is always the
   * "selection" so the properties panel / nav tree / search respond
   * normally; `instanceIds` only narrows what the scene highlight draws.
   * No-shift = just this PlacedGeometry; shift = toggle the picked row in a
   * multi-selection (`elementSelection`).
   *
   * STEP: the picked instance's occurrence path makes the NavTree highlight
   * the one occurrence, not every reuse of the part type (null on shift and
   * for IFC / single-occurrence parts). The geometry path can be deeper
   * than any tree node's — Conway appends a segment per child
   * shape_representation level, and an SRR-attached brep (Alibre exports)
   * adds a non-NAUO id below the leaf — so trim to the deepest tree-known
   * prefix or the NavTree's exact-key matches (row highlight, scroll) find
   * nothing. The store is read imperatively: the click handler is installed
   * once from `onModel`, before that render's `rootElement` is set.
   *
   * Ephemeral solid resolution: when the tree surfaces the picked body as a
   * `type:'solid'` node — since conway#628 the trimmed path lands on it
   * directly (a body's path ends with its own express id), before that as a
   * child of the node at this path — select THAT node, so the NavTree
   * highlights the one body, not the whole part. `resolvePickedOccurrenceNode`
   * owns those cases; it falls back to the part-level selection when the tree
   * has no matching solid (single-solid parts, suppressed anonymous dumps).
   *
   * @param {object} pick
   * @param {number} pick.parentExpressId the geometry-owner product id
   * @param {number} pick.instanceId synthetic per-instance id (IfcInstanceMap
   *   id on the merged path; global occurrence id on the batched path)
   * @param {Array<number>|null} pick.rawOccurrencePath untrimmed STEP path
   * @param {boolean} pick.isRootLevel the instance carries an occurrence path
   *   and it is EMPTY (the root product's own geometry), as opposed to no
   *   occurrence data at all (IFC, undecorated model)
   * @param {number|null} pick.pickedGeometryId the instance's own geometry
   *   (solid) express id
   * @param {boolean} pick.isShiftKeyDown
   */
  function selectFromInstancePick({
    parentExpressId, instanceId, rawOccurrencePath, isRootLevel, pickedGeometryId, isShiftKeyDown,
  }) {
    const rootEltForPick = useStore.getState().rootElement
    const trimmedPath = rawOccurrencePath ?
      trimToTreeOccurrencePath(rawOccurrencePath, occurrencePathKeySetForTree(rootEltForPick)) :
      null
    // `occurrencePath` is the selected node's own path, which is longer than
    // the trimmed one when a body resolves below a part its geometry path
    // drifted from (Share#2544): the selection carries the body row's path,
    // as a click on that row does.
    const {targetId, solidExpressId, transientGeometryId, occurrencePath} = resolvePickedOccurrenceNode({
      rootNode: rootEltForPick,
      occurrencePath: trimmedPath,
      pickedGeometryId,
      parentExpressId,
      instanceCountAtPath: (path) => occurrenceInstanceIds(path, false).length,
    })
    // A root-level STEP placement (empty occurrence path) has no path to
    // highlight a row by, and its owner id is the product_definition_shape
    // where the row is the product_definition, so the NavTree matched nothing
    // (#1909). The (empty path, owner) join names the top-level product that
    // owns it — the one part of a multi-root file whose owner list holds the
    // pick's owner (#1901) — and falls back to the sole root of a one-product
    // file (`findRootLevelOwnerNode`). Hand that row to the funnel as the
    // anchor: the row highlight, Properties, crumb and permalink follow
    // anchors, while the scene keeps selecting by the owner id (hide, the
    // per-instance narrowing). A multi-root tree without owner lists stays as
    // it was, unless a placement reports a part's own product_definition as
    // its owner (direct SDR), which names that part whatever lists the tree
    // carries. Resolved before the shift branch, which needs it too.
    const rootRow = (isRootLevel && occurrencePath === null) ?
      findRootLevelOwnerNode(rootEltForPick, parentExpressId) : null
    // A STEP preview mesh carries no instance. At the root, where no path
    // tells its shell from the product's others, its owner and geometry name
    // the durable instance it previews, once that has streamed in; so the
    // pick narrows to the shell clicked, as a durable pick does (#1909),
    // instead of reading as a click on the product's row.
    const hasInstance = (id) => id !== null && id !== undefined
    const pickedInstanceId = (!hasInstance(instanceId) && rootRow && pickedGeometryId !== null) ?
      rootLevelInstanceOf(parentExpressId, pickedGeometryId) : instanceId
    if (isShiftKeyDown && rootRow && hasInstance(pickedInstanceId)) {
      toggleRootLevelInstance(rootRow, targetId, pickedInstanceId)
      return
    }
    if (isShiftKeyDown) {
      // Multi-select: toggle the picked row's id, exactly as a shift-click on
      // that NavTree row does. `selectItemsInScene` resolves a STEP
      // multi-selection's rows back to their instances for the highlight.
      // An anonymous piece has no row to add, so it doesn't join.
      // A STEP part-level pick's target is its geometry's product id, which is
      // no row; the row is the occurrence's own node. A root-level pick with
      // no instance to toggle (a preview whose shell hasn't streamed in)
      // toggles the product's row, which its owner id is not (#1909).
      const rowId = rootRow ? rootRow.expressID :
        (occurrencePath && occurrencePath.length > 0) ?
          (solidExpressId ?? occurrencePath[occurrencePath.length - 1]) : targetId
      // The picked occurrence goes with its row, so the toggle is that
      // occurrence's, not every reuse of the part's (#2531).
      if (transientGeometryId === null) {
        elementSelection(viewer, elementsById, selectItemsInScene, true, rowId,
          (!rootRow && occurrencePath && occurrencePath.length > 0) ? {occurrencePath, solidExpressId} : null)
      }
      return
    }
    if (transientGeometryId !== null) {
      materializeTransientNode(occurrencePath, transientGeometryId)
    }
    selectItemsInScene(
      [targetId], true, hasInstance(pickedInstanceId) ? [pickedInstanceId] : [],
      occurrencePath, solidExpressId, rootRow ? [rootRow.expressID] : null)
    // The instance a ray hit is the selection's exact narrowing: it keeps to
    // that instance while siblings stream in, and through the end-of-load
    // repaint (reapplySelectionToGeometry), as a pick on the finished model.
    useStore.getState().setSelectedInstancesExact(hasInstance(pickedInstanceId))
    // The shell a root-level pick hit, for the load-time paint (NavTreeSlice
    // #selectedRootGeometryId).
    useStore.getState().setSelectedRootGeometryId(rootRow ? pickedGeometryId : null)
  }


  /**
   * Shift-pick of a root-level STEP shell in a one-product file (#1909): add
   * the clicked instance to the scene selection, or drop it if it is already
   * in. The toggled unit is the INSTANCE. The row every such shell shares is
   * the product's, so toggling it (what `elementSelection` does for any other
   * row) would drop the product on the second shell, and the shell's owner id
   * is no row at all, so the pick did nothing.
   *
   * The root row stays an anchor while any root-level instance is selected, and
   * leaves with the last. Other rows already selected keep their anchors and
   * instances; `selectedElements` only ever gains the owner ids, since the
   * instance narrowing, not the owners, decides what is lit.
   *
   * @param {object} rootRow the top-level product's row: the tree's root, or
   *   in a multi-root file the part that owns the shell
   * @param {number} ownerId the shell's owner (`product_definition_shape`)
   * @param {number} instanceId the clicked instance
   */
  function toggleRootLevelInstance(rootRow, ownerId, instanceId) {
    const state = useStore.getState()
    // Only this product's own shells: in a multi-root file the other parts'
    // root-level shells are theirs, and must neither keep this row anchored
    // nor leave with it.
    const rootLevel = rootLevelInstancesOfProduct(state.rootElement, rootRow, rootLevelInstances())
    const path = state.selectedOccurrencePath
    const occurrenceRow = (Array.isArray(path) && path.length > 0) ?
      (state.selectedSolidExpressId ?? path[path.length - 1]) : null
    const next = toggleRootLevelInstanceSelection({
      occurrenceRow,
      selection: {
        elements: state.selectedElements,
        anchors: state.selectedAnchorIds,
        instances: state.selectedInstanceIds,
      },
      rootId: rootRow.expressID,
      ownerId,
      instanceId,
      rootInstanceIds: rootLevel.instanceIds,
      rootOwnerIds: rootLevel.ownerIds,
    })
    // The selection's other occurrences keep their own rows (#2531), as they
    // keep their anchors and instances: a single occurrence becomes its row,
    // as `occurrenceRow` re-expresses its anchor.
    const heldRows = Array.isArray(state.selectedOccurrenceRows) && state.selectedOccurrenceRows.length > 0 ?
      state.selectedOccurrenceRows :
      (occurrenceRow === null ? null :
        [{nodeId: Number(occurrenceRow), occurrencePath: path, solidExpressId: state.selectedSolidExpressId ?? null}])
    selectItemsInScene(next.elements, false, next.instances, null, null, next.anchors, false,
      {occurrenceRows: heldRows})
    useStore.getState().setSelectedInstancesExact(next.instances.length > 0)
  }


  /**
   * Index `rootElt`'s tree for search, clearing the last model's. The URL's
   * query is applied over it at the end of the load or the return
   * (applyViewTerms), not here: a load brings its tree up at the index, long
   * before that end, and a return has its selection already, which
   * onSearchParams with no query would clear.
   *
   * @param {object} m
   * @param {object} rootElt
   */
  function buildSearchIndex(m, rootElt) {
    searchIndex.clearIndex()
    debug().log('CadView#buildSearchIndex: ', m, rootElt)
    debug().time('build searchIndex')
    searchIndex.indexElement({properties: m}, rootElt)
    debug().timeEnd('build searchIndex')
  }


  /**
   * Search for the query in the index and select matching items in UI elts.
   */
  function onSearchParams() {
    if (!applySearchQuery()) {
      resetSelection()
    }
  }


  /**
   * Select the URL's search query's matches (`?q=`), if it has one: the
   * whole model's, or with a scope (`&in=`, the new shell's element crumb,
   * #2519) only those under that element, as the path dropdown lists them
   * (Shell/pathDropdownState.js#searchSelection, whose `scopeKey`
   * defaults to the whole model). Both terms are read here, the one place
   * a load, a return and a search within the model all reach
   * (applyViewTerms, onSearchParams), so no path applies one without the
   * other.
   *
   * @return {boolean} whether the URL had a query
   */
  function applySearchQuery() {
    const sp = new URLSearchParams(window.location.search)
    let query = sp.get(SEARCH_QUERY_PARAM)
    if (!query) {
      return false
    }
    query = query.trim()
    if (query === '') {
      throw new Error('IllegalState: empty search query')
    }
    const {scopeKey} = readSearchTerms(sp)
    const {ids: resultIDs, occurrenceRows} = searchSelection({
      searchIndex,
      query,
      rootElement: useStore.getState().rootElement,
      scopeKey,
      // The new shell's search matches by prefix (#2532), and its list and
      // filtered tree ask the same isPrefixSearch, so Enter and a link
      // select what they showed. The old shell's stays exact, as before,
      // until the owner flips it. Read from this URL, as the query is.
      isPrefix: isPrefixSearch(window.location.search),
    })
    // In an element's scope on a STEP tree, the hits' own occurrences: a
    // reused part's id also names its occurrences outside the scope, which
    // the list doesn't show and Enter must not select (#2531).
    selectItemsInScene(resultIDs, false, [], null, null, null, false, {occurrenceRows})
    setDefaultExpandedElements(resultIDs.map((id) => `${id}`))
    // The store's, not this render's: a load's end and a return run from a
    // render before the model's types went up. A Set, not `includes`: a
    // prefix search's one letter can match most of a model (#2532), and
    // the list scan made this elements × hits.
    const resultIdSet = new Set(resultIDs)
    const types = useStore.getState().elementTypesMap
      .filter((t) => t.elements.some((e) => resultIdSet.has(e.expressID)))
      .map((t) => t.name)
    if (types.length > 0) {
      setDefaultExpandedTypes(types)
    }
    gtagEvent('search', {
      search_term: query,
    })
    return true
  }


  /** Clear current selection. */
  function resetSelection() {
    if (selectedElements?.length !== 0) {
      selectItemsInScene([])
    }
  }


  /**
   * Reset global state
   *
   * @param {object} [options]
   * @param {boolean} [options.keepSelection] leave the selection: a return to
   *   a session kept in the background, whose own selection the store shows
   *   (slice 3b)
   */
  function resetState({keepSelection = false} = {}) {
    // TODO(pablo): use or remove level code
    setLevelInstance(null)

    if (!keepSelection) {
      resetSelection()
    }
    // Scene and store only. This call once passed `location` first, which
    // landed in the viewer slot, so its guard failed and nothing reset: after
    // Clear (deselectItems, which deletes the planes itself) the store still
    // reported the planes and the menu showed them checked (open-205, #2014).
    // The `cp:` hash term is left alone: on a model change it
    // already belongs to the destination, and Clear's navigation drops it.
    resetCutPlaneState(viewer, setCutPlaneDirections, setIsCutPlaneActive)
    setIsSearchBarVisible(false)
    setIsNavTreeVisible(false)
    setIsPropertiesVisible(false)
    setIsNotesVisible(false)
  }


  /** Deselect active scene elts and remove clip planes. */
  function deselectItems() {
    if (viewer) {
      viewer.clipper.deleteAllPlanes()
    }
    resetState()
    let repoFilePath = modelPath.gitpath ? modelPath.getRepoPath() : modelPath.filepath
    disablePageReloadApprovalCheck()
    // TODO(pablo): repoFilePath is getting prefixed with a slash, need to remove it
    if (repoFilePath.startsWith('/')) {
      repoFilePath = repoFilePath.substring(1)
    }
    navWith(navigate, `${pathPrefix}/${repoFilePath}`, {search: '', hash: ''})
  }


  /**
   * Pick the given items in the scene. This is the single funnel for
   * EVERY selection source — scene pick, NavTree click, search,
   * keyboard, and URL/permalink — so it owns the full store-side
   * selection contract: the parent-level `selectedElements`, the
   * Conway-direct per-instance `selectedInstanceIds`, and (optionally)
   * the element-path permalink in the URL. Routing every source
   * through here is what keeps the scene and NavTree in sync in both
   * directions.
   *
   * @param {Array} resultIDs Array of expressIDs
   * @param {boolean} updateNavigation Whether to update navigation
   * @param {Array<number>} instanceIds Conway-direct per-instance highlight
   *   restriction. Empty (the default) clears any prior per-instance
   *   highlight — required so a selection arriving from a non-scene
   *   source (NavTree, search, permalink) doesn't inherit the instance
   *   subset left behind by an earlier scene pick. Only the Conway
   *   scene-pick path passes a non-empty value.
   * @param {Array<number>} occurrencePath STEP occurrence path (NAUO express
   *   ids) of the selected occurrence, or null. Disambiguates which NavTree
   *   node highlights when a reused part's occurrences share one expressID;
   *   null (the default) clears it for IFC and non-occurrence sources.
   * @param {number} solidExpressId Express id of the selected ephemeral solid
   *   (a multibody STEP part's named body), or null when the selection is a
   *   whole product/occurrence. Since conway#628 it is also the last segment
   *   of `occurrencePath` for a body with a tree node; carried separately
   *   because it's what tells "the part" from "one piece inside it" wherever
   *   the two share a path — an anonymous piece (conway#387) has no node and
   *   no segment of its own — and because NavTree row highlight, per-solid
   *   hide and the permalink all read it.
   * @param {Array} anchorIds The ids the user actually picked, when the
   *   caller expanded them into descendants for the scene highlight
   *   (`elementSelection` does). Null (the default) means every result is
   *   its own anchor. NavTree row highlight, Properties and the TopBar
   *   crumb follow the anchors; only the scene uses the expanded set.
   * @param {boolean} keepRootNarrowing a shift-click: when the instances are
   *   resolved from the anchors, keep the root-level instances already
   *   selected rather than widen them to the whole product.
   * @param {object} [options]
   * @param {Array<object>|null} [options.occurrenceRows] a STEP
   *   multi-selection's own occurrences, `{nodeId, occurrencePath,
   *   solidExpressId}` each (store `selectedOccurrenceRows`, #2531), from a
   *   source that knew which occurrences it meant: a scoped search's hits, a
   *   shift-click, a `#sel:o…` link. When given, the scene highlight is
   *   resolved from exactly these rather than from every tree node sharing
   *   the rows' ids. Null (the default) clears them: IFC, a single selection
   *   (its occurrence is `occurrencePath`) and every source that has only
   *   ids. An options object, so the positional list doesn't grow.
   */
  function selectItemsInScene(
    resultIDs, updateNavigation = true, instanceIds = [], occurrencePath = null,
    solidExpressId = null, anchorIds = null, keepRootNarrowing = false, {occurrenceRows = null} = {}) {
    // A single selection's occurrence is its path; rows are a multi-selection's.
    const rows = (occurrencePath === null && Array.isArray(occurrenceRows) && occurrenceRows.length > 0) ?
      occurrenceRows : null
    // NOTE: we might want to compare with previous selection to avoid unnecessary updates
    if (!viewer) {
      return
    }
    try {
      // A shift-click that took a top-level product's row out of the
      // selection takes the product's own geometry with it: its owner ids are
      // in the viewer's selected ids, not in the anchors, and would keep its
      // root-level shells lit by id once the row is gone.
      if (keepRootNarrowing) {
        const rootElt = useStore.getState().rootElement
        const held = (useStore.getState().selectedAnchorIds ?? []).map(Number)
        const kept = (anchorIds ?? resultIDs).map(Number)
        for (const id of held.filter((anchor) => !kept.includes(anchor))) {
          const product = findRootLevelProductNode(rootElt, id)
          if (product) {
            const owners = new Set(rootLevelInstancesOfProduct(rootElt, product, rootLevelInstances()).ownerIds.map(Number))
            resultIDs = resultIDs.filter((resultId) => !owners.has(Number(resultId)))
          }
        }
      }
      // STEP, selected by row rather than by pick (a shift-click
      // multi-selection, a search): the rows' ids are NAUOs and solids, which
      // own no geometry, so without instances the scene highlighted nothing.
      // Resolve the rows to their occurrences' instances: the ones the source
      // named when it passed them, else every node with each id. Empty for IFC.
      if (instanceIds.length === 0 && occurrencePath === null && resultIDs.length > 0) {
        const occurrences = selectedOccurrences({
          rootNode: useStore.getState().rootElement,
          anchorIds: anchorIds ?? resultIDs,
          rows,
        })
        if (occurrences.length > 0) {
          instanceIds = [...new Set(occurrences.flatMap(({occurrencePath: path, solidExpressId: solid}) =>
            occurrenceInstanceIds(path, true, solid)))]
        }
        // A top-level product has an empty occurrence path, so the lookup
        // above can't resolve it: its row means every one of its root-level
        // instances (#1909, #1901; `rootLevelSelectionForAnchors` has the rule).
        const rootLevel = rootLevelInstances()
        const root = rootLevelSelectionForAnchors({
          rootNode: useStore.getState().rootElement,
          anchorIds: anchorIds ?? resultIDs,
          rootLevel,
          current: {
            anchors: useStore.getState().selectedAnchorIds,
            instances: useStore.getState().selectedInstanceIds,
          },
          keepNarrowing: keepRootNarrowing,
        })
        if (root) {
          instanceIds = [...new Set([...instanceIds, ...root.instanceIds])]
          resultIDs = [...new Set([...resultIDs, ...root.ownerIds])]
        }
      }
      // Update The Component state
      const resIds = resultIDs.map((id) => `${id}`)
      setSelectedElements(resIds)
      // Callers that expand a pick into descendants (elementSelection)
      // pass the clicked ids explicitly; for everyone else every result
      // is its own anchor.
      setSelectedAnchorIds(anchorIds === null ? resIds : anchorIds.map((id) => `${id}`))
      setSelectedInstanceIds(instanceIds)
      // Derived, unless the pick funnel says otherwise once this returns.
      useStore.getState().setSelectedInstancesExact(false)
      useStore.getState().setSelectedRootGeometryId(null)
      // STEP per-occurrence key: a reused part's occurrences share one
      // expressID, so this disambiguates which NavTree node to highlight.
      // Every non-occurrence caller passes null, clearing any stale path.
      setSelectedOccurrencePath(occurrencePath)
      setSelectedSolidExpressId(solidExpressId)
      useStore.getState().setSelectedOccurrenceRows(rows)
      // Sets the url to the first selected element path.
      if (resultIDs.length > 0 && updateNavigation) {
        // The row the selection is anchored on, when the caller named one:
        // a scene pick's result id can be the geometry's owner, which is no
        // row, while its anchor is (a root-level STEP pick, #1909).
        const firstId = anchorIds !== null && anchorIds.length > 0 ?
          anchorIds.slice(0, 1) : resultIDs.slice(0, 1)
        // STEP: build the element path from the occurrence path, prepending
        // the root id (occurrence paths omit the root). The elementsById
        // lookup can't do it: a reused sub-assembly's duplicated subtrees
        // share expressIDs, so the table holds only the last-visited
        // duplicate and the permalink could encode a different occurrence
        // than the one selected. For a scene pick it misses entirely —
        // `firstId` is then the geometry-owner product_definition_shape id,
        // which is not a tree node. Store read is imperative because this
        // funnel is also called from the once-installed dblclick handler,
        // whose closure predates the render that set `rootElement`.
        //
        // Only tree-known paths are written: `trimToTreeOccurrencePath`
        // passes a RAW geometry path through unchanged when the tree carries
        // no occurrence keys (engine skew between geometry stamping and
        // getSpatialStructure, malformed capture), and minting that into the
        // URL would both share a dead link and — via the location effect
        // re-entering selectElementBasedOnFilepath one tick later — clobber
        // the pick's per-instance highlight. Non-tree paths fall back to the
        // legacy lookup, which fails into this try/catch for a scene pick's
        // PDS id, so no navigation happens (the pre-occurrence behavior).
        const rootElt = useStore.getState().rootElement
        const isTreeOccurrencePath = Boolean(
          occurrencePath && occurrencePath.length > 0 && rootElt &&
          occurrencePathKeySetForTree(rootElt)?.has(occurrencePathKey(occurrencePath)))
        // A selected solid appends its own express id below the occurrence
        // path when the path doesn't already carry it — see
        // `occurrenceElementPathIds`, whose inverse
        // `selectElementBasedOnFilepath` applies on load.
        const pathIds = isTreeOccurrencePath ?
          occurrenceElementPathIds(rootElt.expressID, occurrencePath, solidExpressId) :
          getParentPathIdsForElement(elementsById, parseInt(firstId))
        const repoFilePath = modelPath.gitpath ? modelPath.getRepoPath() : modelPath.filepath
        const enabledFeatures = searchParams.get('feature')
        const elementPath = pathIds.join('/')
        let path = partsToPath(pathPrefix, repoFilePath, elementPath)
        if (enabledFeatures) {
          path += `?feature=${enabledFeatures}`
        }
        // This selection replaces a search's: the element link carries no
        // `?q=`, and the [searchParams] effect that runs on it must leave
        // this selection alone rather than clear it as a query the user took
        // away (#2476). Last before the navigation, so nothing above that
        // throws into the catch below can leave the flag up unconsumed.
        if (new URLSearchParams(window.location.search).has(SEARCH_QUERY_PARAM)) {
          isQueryDroppedBySelectionRef.current = true
        }
        navWith(
          navigate,
          path,
          {
            search: '',
            hash: window.location.hash,
          })
      }
    } catch (e) {
      // IFCjs will throw a big stack trace if there is not a visual
      // element, e.g. for IfcSite, but we still want to proceed to
      // setup its properties.
      debug().log('TODO: no visual element for item ids: ', resultIDs)
    }
  }


  /**
   * Extracts the path to the element from the url and selects the element
   *
   * @param {string} filepath Part of the URL that is the file path, e.g. index.ifc/1/2/3/...
   * @param {boolean} [force] select it even if it's already among the selected
   */
  function selectElementBasedOnFilepath(filepath, force = false) {
    // Normalize to the element path BELOW the model file. The two callers
    // pass different shapes: the location watcher passes the already-split
    // element path ('/120010/.../2867' — no file suffix, split is a no-op),
    // while the post-load call passes the full source path (gitpath / srcUrl /
    // installPrefix+filepath) whose last '/'-segment is the model FILENAME.
    // Without this split, a filename with a digit prefix — an OPFS upload's
    // hex UUID (~62% start with a digit) or a numeric-named file like
    // 171210AISC_Sculpture_param.ifc — parseInt()s to a finite "element id"
    // and CLOBBERS the selection the permalink restore just made (#1639
    // follow-up: NavTree kept its highlight, the scene lost its own).
    const suffixSplit = filepath.split(fileSuffixBoundaryRegex)
    if (suffixSplit.length === 2) {
      filepath = suffixSplit[1]
    }
    if (filepath.startsWith('/')) {
      filepath = filepath.substring(1)
    }
    const parts = filepath.split(/\//)
    // A root-only path (`part.step/7`) is what a pick of a one-product STEP
    // part's own geometry writes (#1909); the multi-segment branch below
    // can't read it, having no occurrence path to resolve. Restore it as the
    // pick selects: the root row as the anchor, the scene on the root's
    // instances.
    // A part that claims no root-level instance is not resolved here (null),
    // so its `wrapper/part` link falls through to the branch below, as it did
    // before the multi-root parts were named (#1901).
    const rootOnly = resolveRootOnlyElementPath(useStore.getState().rootElement, parts, rootLevelInstances)
    if (rootOnly) {
      selectRootOnlyElement(rootOnly, force)
      return
    }
    if (parts.length > 1) {
      debug().log('CadView#selectElementBasedOnUrlPath: have path', parts)
      // Whole-segment numeric only: app-written element paths are pure ids,
      // and parseInt's prefix parsing would accept junk like '12abc'.
      const lastPart = parts[parts.length - 1]
      const targetId = /^\d+$/.test(lastPart) ? parseInt(lastPart, 10) : NaN
      if (!isFinite(targetId)) {
        return
      }
      const state = useStore.getState()
      // STEP: the element path's ids below the root ARE the selection's
      // occurrence path (selectItemsInScene writes the URL from
      // `selectedOccurrencePath`), so resolve it back rather than selecting
      // the bare trailing id — that id is a NAUO shared by every duplicate of
      // a reused sub-assembly (under-determined in the tree) and never equals
      // the product_definition_shape id that owns the geometry (unreachable
      // in the scene). See design/new/step-occurrence-selection.md.
      // `resolveElementPathOccurrence` is the single tree-membership gate (a
      // non-null occurrence path ⟺ the tree knows these ids) and its node
      // supplies `hasChildren` for the scene resolution below. Null for IFC
      // (nodes carry no occurrence paths) and for element paths the tree
      // doesn't know — those keep the plain scalar-id selection.
      //
      // The first segment must be the root id: every app-written element
      // path starts at the root (both the occurrence branch and
      // getParentPathIdsForElement), so a hand-trimmed URL whose tail
      // happens to also be a valid occurrence key must not silently
      // re-anchor to that different occurrence — it degrades to the
      // scalar-id selection instead.
      const eltPathIds = parts.slice(1).map((part) => parseInt(part))
      const startsAtRoot =
        state.rootElement && parseInt(parts[0]) === state.rootElement.expressID
      const {node, occurrencePath, solidExpressId, transientGeometryId} = startsAtRoot ?
        resolveElementPathOccurrence({
          rootNode: state.rootElement,
          eltPathIds,
          hasGeometryAtPath: (path, geometryExpressId) =>
            occurrenceInstanceIds(path, false, geometryExpressId).length > 0,
        }) :
        {node: null, occurrencePath: null, solidExpressId: null, transientGeometryId: null}
      if (transientGeometryId !== null) {
        materializeTransientNode(occurrencePath, transientGeometryId)
      }
      // An element the tree is up without names nothing to select. A path is
      // written only from a tree row, so this is an element an edit took
      // away (an edited tree, session/edit/editedTree.js, leaves a deleted
      // one out): its delete, or the undo of a duplicate or an added box,
      // cleared the selection (editActions.js#dropDeadSelection) without a
      // navigation, the path still names it, and the tree's swap re-runs the
      // location watcher. It was skipped only by accident before #2479, while
      // the viewer still held the deleted id a later effect would clear.
      // With no tree yet (an early apply) the scalar id is selected as before.
      if (occurrencePath === null && state.rootElement && !elementsById[targetId]) {
        return
      }
      // Skip re-selecting when this element is already the active
      // selection. We consult the store (selectItemsInScene updates it
      // synchronously) and not only viewer.getSelectedIds(), because this
      // also runs from the location-watch effect — which fires on the
      // SELF-INDUCED navigation a selection just made, and runs BEFORE
      // the selection effect has pushed the pick into the viewer, so
      // getSelectedIds() is still stale. Without the store check the
      // re-selection would funnel through selectItemsInScene again and
      // reset selectedInstanceIds, widening a Conway per-instance scene
      // pick to the whole element. When BOTH sides carry an occurrence
      // path, identity is the path, not the trailing id — duplicates share
      // the id, and a scene pick's selectedElements holds the PDS id, not
      // this NAUO, though its selection is the same occurrence. When the
      // store side has none (a shift multi-select or types-tree group
      // reset it to null while the pathname kept the occurrence), fall
      // back to id membership — otherwise any hash-only location change
      // (camera rest, panel close) would re-fire this and stomp the
      // accumulated multi-select back to the URL's single occurrence.
      // A root-level pick whose shell had not streamed in when it was made
      // (NavTreeSlice#selectedRootGeometryId) is anchored on this row while
      // its selected ids are the shell's owner, and its link is this row's
      // path: it is this selection, not a click on the row (#2089).
      const isRootPickOfRow = (state.selectedRootGeometryId ?? null) !== null &&
        (state.selectedAnchorIds ?? []).includes(`${targetId}`)
      // The viewer's ids only while the store holds a selection: the viewer
      // follows the store a later effect behind, never ahead, so with the
      // store empty its ids are the last selection's. A Forward from a
      // search to a hit's path cleared the store (onSearchParams), and the
      // hit, still among the viewer's search ids, was skipped and nothing
      // selected (#2479).
      const isStoreSelection = state.selectedElements.length > 0
      const idSelected =
        state.selectedElements.includes(`${targetId}`) ||
        (isStoreSelection && viewer.getSelectedIds().includes(targetId)) || isRootPickOfRow
      // Occurrence identity is the path — plus the solid id when the URL
      // addresses one piece of a multibody part. For a piece that shares its
      // part's path (an anonymous conway#387 piece, a pre-conway#628 solid)
      // path equality alone would treat "the part" and "one piece inside it"
      // as the same selection and skip the re-select.
      const alreadySelected = (occurrencePath && state.selectedOccurrencePath) ?
        (occurrencePathsEqual(occurrencePath, state.selectedOccurrencePath) &&
          state.selectedSolidExpressId === solidExpressId) :
        idSelected
      if (alreadySelected && !force) {
        return
      }
      // Mirror the NavTree occurrence-click funnel: resolve the path to the
      // exact instance ids so the scene highlights just this occurrence
      // (`includeDescendants` per the node's children — an assembly needs
      // the descendant scan, a leaf takes the exact-key path; a solid narrows
      // further by its geometry express id). Empty for the scalar-id
      // (IFC / unknown-path) case, where occurrencePath is null.
      const hasChildren = Boolean(node && Array.isArray(node.children) && node.children.length > 0)
      const instanceIds = occurrencePath ?
        occurrenceInstanceIds(
          occurrencePath, solidExpressId !== null ? false : hasChildren, solidExpressId) : []
      selectItemsInScene([targetId], false, instanceIds, occurrencePath, solidExpressId)
    }
  }


  /**
   * Select a top-level product from a root-only permalink, as a click on its
   * row does: the row is the anchor and the scene is on ALL its root-level
   * instances (a link can't say which shell was clicked; see
   * `rootLevelSelectionForAnchors`). Does nothing when the product has no
   * root-level geometry to select, which is how such a link behaved before.
   *
   * @param {object} rootRow the product's row: the tree's root, or one part
   *   of a multi-root file (`resolveRootOnlyElementPath`)
   * @param {boolean} force select it even if it's already the anchor
   */
  function selectRootOnlyElement(rootRow, force) {
    const rootLevel = rootLevelInstancesOfProduct(useStore.getState().rootElement, rootRow, rootLevelInstances())
    if (rootLevel.instanceIds.length === 0) {
      return
    }
    // The pick that wrote this URL has already selected it, narrowed to the
    // shell(s) clicked; re-selecting would widen that to every root-level
    // instance. Only a root-level instance in the selection proves that: a
    // row click on the root (anchor and URL, but no instances) comes through
    // here too, and still needs its geometry. So does the shell a root-level
    // pick named before its instance had streamed in (a STEP preview pick:
    // NavTreeSlice#selectedRootGeometryId, which a row click clears); the
    // end-of-load repaint narrows that to the shell (#2089).
    const held = useStore.getState()
    const anchors = held.selectedAnchorIds ?? []
    const isSelectedAlready = anchors.length === 1 && anchors[0] === `${rootRow.expressID}` &&
      ((held.selectedInstanceIds ?? []).some((id) => rootLevel.instanceIds.includes(id)) ||
        (held.selectedRootGeometryId ?? null) !== null)
    if (!force && isSelectedAlready) {
      return
    }
    // Resolved from the anchor, as for a click on the row: the whole product.
    selectItemsInScene([rootRow.expressID], false, [], null, null, [rootRow.expressID])
  }


  /**
   * The root-level instance with this owner and geometry: the durable
   * instance a root-level STEP preview mesh draws, which the mesh itself
   * can't name (its payload has no instance id).
   *
   * @param {number} ownerExpressId the preview mesh's owner (`expressID`)
   * @param {number} geometryExpressId its geometry (`geometryExpressID`)
   * @return {number|null} the instance id, or null until one has streamed in
   */
  function rootLevelInstanceOf(ownerExpressId, geometryExpressId) {
    return rootLevelShellInstances([ownerExpressId], geometryExpressId)[0] ?? null
  }


  /**
   * The root-level instances of `geometryExpressId` owned by any of
   * `ownerIds`: the shell a root-level pick hit, wherever it is placed at the
   * root.
   *
   * @param {Array<number|string>} ownerIds candidate owners (the selected ids)
   * @param {number} geometryExpressId the shell's geometry
   * @return {Array<number>} instance ids, empty until one has streamed in
   */
  function rootLevelShellInstances(ownerIds, geometryExpressId) {
    const owners = new Set(ownerIds.map(Number))
    const {instanceIds, instanceOwners, instanceGeometryIds = []} = rootLevelInstances()
    return instanceIds.filter((id, i) =>
      owners.has(Number(instanceOwners[i])) &&
      instanceGeometryIds[i] !== null && instanceGeometryIds[i] !== undefined &&
      Number(instanceGeometryIds[i]) === Number(geometryExpressId))
  }


  /**
   * The model's root-level instances (an empty path), the ids that own them
   * (per instance in `instanceOwners`) and their geometry ids
   * (`instanceGeometryIds`), and the instances of every occurrence below the
   * sole root, or below a given part of a multi-root file
   * (`descendantInstanceIdsOf`); empty where the viewer can't say.
   *
   * @return {{instanceIds: Array<number>, parentExpressIds: Array<number>,
   *   instanceOwners: Array<number>, instanceGeometryIds: Array<number|null>,
   *   descendantInstanceIds: Array<number>, descendantInstanceIdsOf: Function}}
   */
  function rootLevelInstances() {
    // Shared with the path dropdown's row preview, so a hover and a click
    // resolve a top-level product alike (occurrencePaths.js).
    return rootLevelInstancesWithDescendants(viewer, useStore.getState().rootElement)
  }


  /**
   * Resolve a STEP occurrence path to the exact IfcInstanceMap instance ids
   * to highlight — the single implementation shared by the NavTree click
   * funnel and the permalink resolver, so the two entry points can't drift
   * on the resolution contract (modelID, options, the feature-detect for
   * viewers without the method). Empty array when the viewer can't resolve
   * (legacy/IFC viewers) so callers fall back to parent-level selection.
   *
   * @param {Array<number>} occurrencePath NAUO express ids, root→leaf
   * @param {boolean} includeDescendants an assembly needs the descendant
   *   prefix scan; a leaf takes the O(1) exact-key path
   * @param {number} geometryExpressId for an ephemeral solid node, the
   *   solid's own express id — narrows the resolution to the one body of a
   *   multibody part; null keeps every instance at/under the path
   * @return {Array<number>} synthetic instance ids
   */
  function occurrenceInstanceIds(occurrencePath, includeDescendants, geometryExpressId = null) {
    return typeof viewer.getInstanceIdsForOccurrencePath === 'function' ?
      viewer.getInstanceIdsForOccurrencePath(
        0, occurrencePath, {includeDescendants, geometryExpressId}) : []
  }


  /**
   * Materialize a transient NavTree row for an anonymous geometry piece
   * (conway#387): resolve its label from Conway's arbitrary-id lookup
   * ("Face #6321" / "Solid #250", degrading to "Item #id" on older engines)
   * and add it to the session-only transient-node store, where NavTreePanel
   * injects it under its parent part's row. Fire-and-forget: the selection
   * itself never waits on the label, and the store dedups repeat arrivals
   * (pick then permalink of the same piece).
   *
   * @param {Array<number>} occurrencePath the parent part's NAUO path
   * @param {number} geometryExpressId the piece's own express id
   */
  function materializeTransientNode(occurrencePath, geometryExpressId) {
    const pathKey = occurrencePathKey(occurrencePath)
    labelForGeometryId(selectReadModel(useStore.getState()), geometryExpressId).then((label) => {
      useStore.getState().addTransientTreeNodes(
        pathKey, [{expressID: geometryExpressId, label}])
    })
  }


  /**
   * handles updating the stored file meta data for all cases except local files.
   *
   * @param {object} job the run whose model it is (see onViewerInternal)
   */
  function updateLoadedFileInfo(job) {
    job.set({
      loadedFileInfo: {
        source: 'share', info: {
          url: 'Foo',
        },
      },
    })
    /*
    const githubRegex = /(raw.githubusercontent|github.com)/gi
    if (modelUrlStr.indexOf('/') === 0) {
      setLoadedFileInfo({
        source: 'share', info: {
          url: `${window.location.protocol}//${window.location.host}${modelUrlStr}`,
        },
      })
    } else if (githubRegex.test(modelUrlStr)) {
      setLoadedFileInfo({source: 'github', info: {url: modelUrlStr}})
    }
    */
  }


  // Begin useEffect //
  useEffect(() => {
    setAppPrefix(appPrefix)
  }, [appPrefix, setAppPrefix])


  // The debug panels (Perf + Render) behind the backtick key, in prod too
  // (viewer/debugPanels.js; the dock is Components/DebugDock).
  useEffect(() => installDebugPanelsShortcut(), [])


  /* eslint-disable react-hooks/exhaustive-deps */
  useEffect(() => {
    if (!isViewerLoaded) {
      debug().log('Auth state changed. isAuthLoading:', isAuthLoading,
        'isAuthenticated:', isAuthenticated, 'isAuthResolved:', isAuthResolved)
      // No auth precondition — onViewerInternal waits (bounded) for auth
      // itself and retries authed on failure. This effect's remaining jobs:
      // kick onViewer once OPFS availability lands (the [viewer]-effect may
      // have fired while it was still null), and re-kick on auth-state
      // changes (deduped by onViewer's in-flight ref).
      if (isOpfsAvailable !== null) {
        (async () => {
          await onViewer()
        })()
      }
    }
  }, [isAuthLoading, isAuthenticated, isAuthResolved, accessToken, isOpfsAvailable])


  // The theme listener (see `themeChangeRef`), for this view's life. In an
  // effect of its own, not onModelPath, so StrictMode's simulated remount,
  // whose [modelPath] effect returns early, re-adds what its cleanup removed;
  // and a view that unmounts for good leaves no listener (and no last render)
  // behind.
  useEffect(() => {
    theme.addThemeChangeListener(themeListener)
    return () => theme.removeThemeChangeListener(themeListener)
  }, [])


  // ModelPath changes in parent (ShareRoutes) from user and
  // programmatic navigation (e.g. clicking element links).
  useEffect(() => {
    debug().log('CadView#useEffect1[modelPath], calling onModelPath, modelPath:', modelPath)
    const builtFor = viewerBuiltForRef.current
    if (builtFor !== null && builtFor.modelPath === modelPath) {
      return
    }
    viewerBuiltForRef.current = {modelPath}
    // The model's session. A different model closes the active one (step 1:
    // a switch is a close; its load is aborted under the in-app switch) and
    // forgets its state before anything renders with it (forgetLoadedModel).
    // The route it was opened from is recorded on a new session, for the
    // drawer's list (layering.md §4.5a): the key cannot give it back.
    sessionHost.open(modelIdentity(modelPath, installPrefix), {path: modelPathFromPathname(location.pathname)})
    onModelPath()
  }, [modelPath])


  // Viewer changes in onModelPath (above)
  useEffect(() => {
    (async () => {
      // onViewer's own in-flight guard dedupes when this races the
      // [auth]-state effect during a mid-load auth resolution.
      await onViewer()
    })()
  }, [viewer, keptViewerRun])


  // Under `?feature=renderOnDemand` (story #2055) a store change opens the
  // viewer's settle window: most of what the panels change reaches the scene
  // through an effect a frame or two after the store does, and a paint
  // before it lands would leave the old frame up (three/renderDemand.js,
  // layer 5). A no-op for a viewer that paints every frame between loads.
  useEffect(() => {
    const demand = viewer?.context?.getRenderDemand?.() ?? null
    if (demand?.isSession !== true) {
      return undefined
    }
    return useStore.subscribe(() => demand.invalidateSoon())
  }, [viewer])


  // searchParams changes in parent (ShareRoutes) from user and
  // programmatic navigation, and in SearchBar. Only within a model: a query
  // that comes or goes with a switch is the incoming model's view-terms
  // step's to apply (applyViewTerms), over its own index. This effect runs
  // first in the commit the URL becomes the next model's, with the left
  // model's session still shown (Share sets `modelPath` after it): a query
  // gone then cleared the selection the left model was being left with, in
  // its session, so a return to it showed none (codex on #2445, round 5); a
  // query arriving searched the left model's index.
  //
  // Nor when the query went with the selection funnel's own element link
  // (selectItemsInScene sets the flag): a row or pick that replaces a search
  // is the selection, and clearing it here left nothing selected, the path
  // watcher then skipping the re-select because the viewer, updated by a
  // later effect, still held the search's ids (#2476). Cleared on every run,
  // a switch's too, so a flag never outlives the navigation that set it and
  // swallows a later removal the user makes. The switch check stays the
  // effect's first statement (viewTermsSeam.test.js).
  useEffect(() => {
    if (modelSwitch.isSwitch()) {
      isQueryDroppedBySelectionRef.current = false
      return
    }
    const isQueryDroppedBySelection = isQueryDroppedBySelectionRef.current
    isQueryDroppedBySelectionRef.current = false
    if (isQueryDroppedBySelection && !new URLSearchParams(window.location.search).has(SEARCH_QUERY_PARAM)) {
      return
    }
    onSearchParams()
  }, [searchParams])


  useEffect(() => {
    (async () => {
      if (Array.isArray(preselectedElementIds) && preselectedElementIds.length && viewer) {
        await viewer.preselectElementsByIds(0, preselectedElementIds)
      }
    })()
  }, [preselectedElementIds])


  // Watch for path changes within the model.
  // TODO(pablo): would be nice to have more consistent handling of path parsing.
  useEffect(() => {
    // Within the model only: on a switch the incoming model's view-terms
    // step applies the path's element and `#sel:` (applyViewTerms), once its
    // element lookup is up. Here, the switch's first commit has the next
    // model's URL over the left model's tree and selection, whose session
    // the next model's `#sel:` would be written into; its second has a
    // return's kept tree without its lookup yet. What the URL names is
    // recorded, so the next change within the model is told from it.
    if (modelSwitch.isSwitch()) {
      lastPathSelectionRef.current = {pathname: location.pathname, rootElement}
      return
    }
    if (rootElement) {
      // Boundary-anchored suffix split: the bare `filetypeRegex` also matches
      // type names appearing as directory segments (".../main/step/nist/
      // as1.stp/1/2" splits on the "step" dir → 3 parts), which failed the
      // part-count check below and silently dropped element-path permalinks
      // for any model under such a directory.
      const parts = location.pathname.split(fileSuffixBoundaryRegex)
      const expectedPartCount = 2
      // A `#sel:` token owns the selection (the path names just its first
      // row), so a location carrying one applies it — which is also what makes
      // Back and Forward through multi-selections restore them. Its writer
      // keeps it in step with the selection, so it's a no-op for a change made
      // here.
      if (readSelectionHash(window.location)) {
        selectFromSelectionHash()
      } else if (parts.length === expectedPartCount && parts[1] !== '') {
        // No token, yet several rows selected that would have written one (not
        // a search, and not too many for a link): the location went Back to
        // before the multi-selection, so the path's single element is the
        // selection again. Forced, because that element is still among the
        // selected and would otherwise be skipped.
        const anchors = useStore.getState().selectedAnchorIds ?? []
        const rows = useStore.getState().selectedOccurrenceRows ?? null
        const isMultiBack = selectionCount(anchors, rows) > 1 &&
          !new URLSearchParams(window.location.search).has(SEARCH_QUERY_PARAM) &&
          selectionFitsLink(anchors, viewer, rows)
        // Otherwise only a new path (or tree) selects. A hash-only change —
        // a panel toggled, a hide, the `#sel:` token dropped as a shift-click
        // emptied the selection — leaves the selection as it is: re-selecting
        // the path's element then brought back one just deselected.
        const isNewPath = lastPathSelectionRef.current?.pathname !== location.pathname ||
          lastPathSelectionRef.current?.rootElement !== rootElement
        if (isNewPath || isMultiBack) {
          selectElementBasedOnFilepath(parts[1], isMultiBack)
        }
      }
      lastPathSelectionRef.current = {pathname: location.pathname, rootElement}
    }
    // The selection now holds what this location says, with the
    // [searchParams] effect's run above (a query taken away or added), so
    // the `#sel:` writer may follow it. Until here, on a Back or Forward,
    // the store held the left entry's selection, and the writer, a child
    // whose effects run before these, wrote it into the entry reached
    // (#2479). Not on a switch's commit (returned above): the incoming
    // model's apply step marks it, at the end of its load or return.
    setSelectionLocation(location)
  }, [location, model, rootElement])


  useEffect(() => {
    // Same staleness guard as the Properties panel: this effect awaits
    // the entity fetch before writing `selectedElement`, so a slow
    // earlier selection could otherwise resolve last and leave every
    // consumer (Properties, the TopBar crumb) showing the previous pick.
    let isStale = false
    ;(async () => {
      if (!Array.isArray(selectedElements) || !viewer) {
        return
      }
      // Update The selection on the scene pick/unpick
      const ids = selectedElements.map((id) => parseInt(id))
      await viewer.setSelection(0, ids)
      // While a Conway load runs there is no model for setSelection to
      // paint, only the preview meshes (open-205 #2043) and the durable
      // batches streaming in (streamingBatchPick.js); a no-op otherwise.
      viewer.setPreviewSelection?.(ids, {
        instanceIds: Array.isArray(selectedInstanceIds) ? selectedInstanceIds : [],
        occurrencePath: useStore.getState().selectedOccurrencePath ?? null,
        solidExpressId: useStore.getState().selectedSolidExpressId ?? null,
        instancesExact: useStore.getState().selectedInstancesExact === true,
        rootGeometryId: useStore.getState().selectedRootGeometryId ?? null,
      })
      // Per-instance highlight (Conway-direct): if the click handler
      // tagged us with a specific PlacedGeometry's synthetic ID,
      // restrict the visible highlight to just that instance. The
      // setSelection call above already rendered the full parent
      // element; setInstanceSelection replaces that with a one-
      // instance subset. Empty array = no override (Shift-click or
      // legacy path).
      //
      // `ids.length > 0` guard: setInstanceSelection re-creates the
      // Conway selection subset from scratch, so calling it when the
      // parent selection is empty would re-add a cyan overlay tied
      // to a stale instanceId — the regression spotted during
      // isolator review. The current hide path preserves selection
      // state (for H-toggle semantics) and clears the cyan visual
      // imperatively, so the dep-change path through this effect
      // doesn't normally hit; this guard still backstops any future
      // path that drops `selectedElements` without
      // `selectedInstanceIds`.
      if (ids.length > 0 &&
          Array.isArray(selectedInstanceIds) && selectedInstanceIds.length > 0 &&
          typeof viewer.setInstanceSelection === 'function') {
        viewer.setInstanceSelection(0, selectedInstanceIds)
      }
      // A pick on the preview before the index (#2043): nothing can say what
      // it is yet — the engine is still parsing, there is no tree to expand —
      // so Properties waits, and resolvePendingPreviewPick re-runs this once
      // the tree is up. Keyed on the index, not on selectReadModel: after an
      // in-app switch `model` is still the previous model, whose answer for
      // this id would be about something else.
      if (pendingPreviewPickRef.current !== null && useStore.getState().indexedModel === null) {
        if (!isStale) {
          setSelectedElement(null)
        }
        return
      }
      // If current selection is not empty
      if (selectedElements.length > 0) {
        // Properties follow the last *clicked* element. Reading
        // `selectedElements` here showed a descendant instead: picking
        // a container adds its whole subtree so the scene highlights,
        // and the deepest child landed last in that array.
        const anchors = (selectedAnchorIds && selectedAnchorIds.length > 0) ?
          selectedAnchorIds : selectedElements
        const lastId = anchors.slice(-1)[0]
        // Prefer the model-level `getItemProperties(id)` when present
        // — for cache-hit GLB it's the closure attached by
        // `Loader.js#convertToShareModel` from the
        // BLDRS_element_properties cache (works without a live IFC
        // parser); for cache-miss IFC it's wit-three's IFCModel
        // prototype method (delegates to the same ifcManager that
        // `viewer.getProperties` would hit). `viewer.getProperties`
        // stays as the fallback for non-IFC models / pre-decoration
        // ticks where the model-level method isn't attached yet.
        let props = null
        // While geometry streams the tree is up but `model` is not this load's
        // yet (open-205 #2029): read from the model at its index then.
        const propsModel = selectReadModel(useStore.getState())
        // An element the edit log created (create-300 L2, #1917): nothing in
        // the source describes it, so the backend's record is its properties.
        const createdElement = useStore.getState().editContext?.backend.createdElement(Number(lastId)) ?? null
        if (createdElement) {
          props = createdElementProperties(Number(lastId), createdElement)
        } else if (propsModel && typeof propsModel.getItemProperties === 'function') {
          props = await propsModel.getItemProperties(Number(lastId))
        }
        if (!props && typeof viewer.getProperties === 'function') {
          props = await viewer.getProperties(0, Number(lastId))
        }
        // STEP scene pick on a cache-hit GLB: `lastId` is the geometry's
        // shared product_definition_shape, which BLDRS_element_properties
        // never captured (it is seeded from spatial-tree nodes only, and a
        // shape is not one) — so both lookups above miss and the panel went
        // blank. The same pick also recorded which occurrence was clicked;
        // its leaf is the part's tree node, which IS captured — so resolve
        // the leaf, and only the leaf. Walking on up to an ancestor when the
        // leaf is missing would put a parent assembly's properties beside a
        // scene and NavTree that still select the part (codex on #1876);
        // the empty state is the honest answer then. A live parse answers
        // the shape id directly, so this only runs on the cached path.
        const occurrenceLeaf = Array.isArray(selectedOccurrencePath) ?
          selectedOccurrencePath[selectedOccurrencePath.length - 1] : undefined
        if (!props && occurrenceLeaf !== undefined && propsModel &&
            typeof propsModel.getItemProperties === 'function') {
          props = await propsModel.getItemProperties(Number(occurrenceLeaf))
        }
        if (isStale) {
          return
        }
        setSelectedElement(props)
        // Reveal the selection in the NavTree by opening the path to it, merged
        // into the current expansion (see `expandedIdsForSelection`). For a STEP
        // occurrence this keys off the occurrence path rather than `lastId` —
        // on a scene pick `lastId` is the geometry's shared
        // product_definition_shape, which isn't a tree node, so the old
        // parent-path lookup missed and deep/reused nodes never expanded.
        const pathIds = (selectedOccurrencePath && selectedOccurrencePath.length > 0) ?
          null : getParentPathIdsForElement(elementsById, parseInt(lastId))
        const nextExpanded = expandedIdsForSelection({
          prevExpanded: useStore.getState().expandedElements,
          occurrencePath: selectedOccurrencePath,
          rootExpressId: rootElement?.expressID,
          pathIds,
        })
        setExpandedElements(nextExpanded)
        const types = elementTypesMap.filter(
          (t) => t.elements.filter(
            (e) => ids.includes(e.expressID)).length > 0)
          .map((t) => t.name)
        if (types.length > 0) {
          setExpandedTypes([...new Set(types.concat(expandedTypes))])
        }
      } else {
        setSelectedElement(null)
      }
    })().catch((e) => {
      // Captured here, as a handled event, rather than left to reach Sentry
      // as an unhandled rejection: a property read from a spilled source can
      // throw NotReadableError when another tab replaced its OPFS entry
      // (engine/opfsSourceByteStore.js), and index/sentry.js drops unhandled
      // NotReadableErrors as a picked file gone unreadable (SHARE-1PZ). This
      // one may be Share's fault, so it stays in Sentry (codex on #2242).
      if (!isStale) {
        captureException(e, {tags: {subsystem: 'selection_properties'}})
      }
    })
    return () => {
      isStale = true
    }
  }, [selectedElements, selectedAnchorIds, selectedInstanceIds, selectedOccurrencePath])
  /* eslint-enable */


  // NOTE: Do not resize the 3D canvas when drawers open/resize.
  // Drawers should overlay the viewer without changing its dimensions.

  useEffect(() => {
    const setViewportHeight = () => {
      setVh(window.innerHeight)
    }
    window.addEventListener('resize', setViewportHeight)
    return () => {
      window.removeEventListener('resize', setViewportHeight)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => () => stopModelEngagementRef.current?.(), [])

  // Expose the selection funnel to non-React callers — the Assist view tools
  // (src/tools/, ai-workspace.md §9). `selectItemsInScene` is a fresh
  // closure every render, so the registered wrapper reads the ref, refreshed
  // each render: a tool call reaches the same funnel a NavTree click does,
  // with this render's viewer, element table and router. Registered once per
  // mount and cleared on unmount.
  selectItemsInSceneRef.current = selectItemsInScene
  useEffect(() => registerSelectionFunnel((...args) => selectItemsInSceneRef.current(...args)), [])
  // The tree follows the edit log (create-300 L2, #1917; model-edit.md
  // §6e): a deleted element's row goes, a created element gets one, and an
  // undo puts the source's tree back. Here, because the element lookup that
  // selection reads is this view's; and as a store subscription, not a
  // selector, so an edit doesn't re-render the whole view. With no edit
  // context (the flag off, a model that can't be edited) it does nothing.
  useEffect(() => useStore.subscribe((state, prev) => {
    const {editContext} = state
    if (!editContext?.sourceTree || (state.editLog === prev.editLog && editContext === prev.editContext)) {
      return
    }
    const tree = editedSpatialTree(editContext.sourceTree, editContext.backend)
    if (tree === state.rootElement) {
      return
    }
    for (const id of Object.keys(elementsById)) {
      delete elementsById[id]
    }
    setupLookupAndParentLinks(tree, elementsById)
    state.setRootElement(tree)
    state.setElementTypesMap(groupElementsByTypes(tree))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [])
  // `window.__bldrsAssistTools`, the tool registry's dev hook, under
  // `?feature=assist` only. Follows the URL, not just the mount: CadView
  // stays mounted across navigation, so the hook installs when the flag
  // appears and the cleanup uninstalls it when the flag goes.
  useEffect(() => (isAssistEnabled ? installAssistDevHook() : undefined), [isAssistEnabled])
  // Lets a tool outside React open a file Share made (the assistant's
  // `cad.buildPart`, app/openGeneratedModel.js) the way a drop opens one.
  useEffect(() => registerModelNavigator(navigate, appPrefix), [navigate, appPrefix])
  // `window.__bldrsEngine` (engine-worker.md §7 step 2): drives engine
  // sessions directly, for the E2E, before any load goes through them.
  // Same install-on-flag, uninstall-on-unflag shape as the assist hook.
  useEffect(() => (isEngineDevHookAsked ? installEngineDevHook() : undefined), [isEngineDevHookAsked])

  // LAST of CadView's effects, every commit: where this commit leaves the
  // page (the session shown and the URL's model route), which the next
  // commit's URL effects tell a switch from (store/modelSwitch.js).
  useEffect(() => modelSwitch.record())


  const abs = {position: 'absolute'}
  const absTop = {top: 0, ...abs}
  // TODO(pablo): need to set the height on the row stack below to keep them
  // from expanding
  return (
    <Box sx={{...absTop, left: 0, width: '100vw', height: isMobile ? `${vh}px` : '100vh', m: 0, p: 0}}>
      {<ViewerContainer/>}
      <LiveDisplayLink/>
      <SelectionHashWriter/>
      {/* The model's edit context and saved edits, for whichever shell
          draws the controls (Edit/useModelEditSession.js). */}
      {isEditEnabled && <EditSession/>}
      {/*
        * Unmounted during isolation, matching its toolbar toggle in
        * ElementsControl. The persisted visibility is left alone, so the
        * cube comes back when isolation ends.
        */}
      {!viewer && isWebglUnavailable && <WebglUnavailable/>}
      {/* Not while walking (view-250): camera-controls are off then, so
          its snaps and drags would do nothing (codex on #2435). */}
      {viewer && isViewCubeVisible && !isTempIsolationModeOn && walkMode === 'off' && <ViewCube/>}
      {/* RootLandscape, or the new shell under ?feature=shell2
          (design/new/interface-shell.md §5); same props. */}
      {viewer && (
        <ShellSwitch
          pathPrefix={pathPrefix}
          branch={modelPath.branch}
          selectWithShiftClickEvents={
            (isShiftKeyDown, expressIdOrIds, occurrencePath = null, hasChildren = false,
              isEphemeralSolid = false) => {
              // The element-types tree passes an array (every element of a
              // type) to select the group at once; the spatial tree and
              // the scene pass a single expressID. elementSelection is
              // single-id (shift toggle + descendants); the group case
              // replaces the selection wholesale, like a search result, so
              // it goes straight to the funnel with no permalink.
              if (Array.isArray(expressIdOrIds)) {
                selectItemsInScene(expressIdOrIds, false)
              } else if (occurrencePath && occurrencePath.length > 0 && !isShiftKeyDown) {
                // STEP occurrence node (non-shift). The tree node's id is its NAUO
                // express id, but the geometry is keyed by the shared
                // product_definition_shape, so parent-level selection
                // (elementSelection → setSelection) can't reach the mesh — the
                // occurrence path is the only shared key. Resolve it to the exact
                // instance ids and drive the per-instance highlight directly,
                // mirroring the scene-pick funnel. The node's expressID stays the
                // "selection" so properties / nav / the tree's per-occurrence
                // highlight (selectedOccurrencePath) all key off it.
                //
                // Shift-click falls through to elementSelection instead, which
                // toggles this occurrence in the multi-selection's own rows
                // (store `selectedOccurrenceRows`, #2531).
                // An ephemeral solid node's own express id
                // (= PlacedGeometry.geometryExpressID) narrows the resolution
                // to the one clicked body — necessary for a pre-conway#628
                // solid, which shares its part's path, and harmless for a
                // #628 body, whose path already names it alone.
                const solidExpressId = isEphemeralSolid ? parseInt(expressIdOrIds, 10) : null
                const instanceIds =
                  occurrenceInstanceIds(occurrencePath, hasChildren, solidExpressId)
                selectItemsInScene(
                  [expressIdOrIds], true, instanceIds, occurrencePath, solidExpressId)
              } else {
                // A shift-click on a STEP row toggles that occurrence, not
                // every node sharing its id (#2531).
                elementSelection(viewer, elementsById, selectItemsInScene, isShiftKeyDown, expressIdOrIds,
                  (occurrencePath && occurrencePath.length > 0) ?
                    {occurrencePath, solidExpressId: isEphemeralSolid ? parseInt(expressIdOrIds, 10) : null} : null)
              }
            }}
          deselectItems={deselectItems}
        />
      )}
    </Box>
  )
}
