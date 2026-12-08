import axios from 'axios'
import Cookies from 'js-cookie'
import React from 'react'
import * as reactRouting from 'react-router-dom'
import * as Ifc from '@bldrs-ai/ifclib'
import {render, renderHook, act, fireEvent, screen, waitFor, within} from '@testing-library/react'
import * as Filetype from '../Filetype'
import {useTheme} from '@mui/material/styles'
import ShareMock from '../ShareMock'
import {testId as aboutControlTestId} from '../Components/About/AboutControl'
import {HASH_PREFIX_CUT_PLANE} from '../Components/CutPlane/hashState'
import {HASH_PREFIX_CAMERA} from '../Components/Camera/hashState'
// Slice 5d.4: ShareViewer no longer self-imports the fork to trigger the
// Jest harness, so load it explicitly here — before the first import
// that pulls in ShareViewer (→ IfcContext / ShareIfc) — so the harness's
// jest.mock() registrations land first. The lazy
// `require('../../__mocks__/shareViewerTestHarness')` calls in the test
// bodies below read its singleton.
import '../../__mocks__/shareViewerTestHarness'
import {ShareViewer} from '../viewer/ShareViewer'
import {getSelectionFunnel} from '../tools/selectionFunnel'
import Clipper from '../viewer/three/Clipper'
import IfcIsolator from '../viewer/three/IfcIsolator'
import Picker from '../viewer/three/Picker'
import ThreeContext from '../viewer/three/ThreeContext'
import SearchIndex from '../search/SearchIndex'
import useStore from '../store/useStore'
import {Themes} from '../theme/Theme'
import * as Loader from '../loader/Loader'
import {EngineOpenFailureError} from '../engine/engineOpenFailure'
import {UnsupportedSchemaError} from '../engine/unsupportedSchema'
import {ZipArchiveError} from '../loader/zipArchive'
import {registerInMemoryUpload, resetInMemoryUploadsForTest} from '../loader/inMemoryUploads'
import {LoadAbortedError} from '../utils/loadAbort'
import {
  InMemoryUploadGoneError,
  UploadNotInBrowserError,
  inMemoryUploadGoneAlert,
} from '../OPFS/messages'
import {makeTestTree} from '../utils/TreeUtils.test'
import {resetModelOpenReportForTest} from '../utils/reportModelOpen'
import {actAsyncFlush, suppressActWarnings} from '../utils/tests'
import CadView from './CadView'
import * as viewerModule from './viewer'
import {LoadReporter} from '../loader/loadProgress'
import {GITHUB_NOT_FOUND_MESSAGE, NotFoundError} from '../loader/notFoundError'
import * as clientCapabilities from '../privacy/clientCapabilities'
import {EngineHost, setEngineHostForTests} from '../engine/EngineHost'
import {WEBGL_UNAVAILABLE_TITLE} from '../viewer/webglUnavailable'


window.HTMLElement.prototype.scrollIntoView = jest.fn()
const mockedUseNavigate = jest.fn()
const defaultLocationValue = {pathname: '/index.ifc', search: '', hash: '', state: null, key: 'default'}
// mock createObjectURL, and revokeObjectURL, which jsdom lacks too
global.URL.createObjectURL = jest.fn(() => '1111111111111111111111111111111111111111')
global.URL.revokeObjectURL = jest.fn()

jest.mock('axios')
jest.mock('@bldrs-ai/ifclib')
jest.mock('../Filetype')
jest.mock('../search/SearchIndex')
// Slice 5b of design/new/viewer-replacement.md: the IFC parse path
// goes through the viewer's engine (a real ConwayEngine over the harness's
// IfcAPI stub, which opens model 0 and streams nothing) + `buildConwayIfcModel`
// instead of wit-three's `IFCLoader.parse`. The ShareViewer test harness
// auto-mocks `three`, which leaves `BufferGeometry` + `Mesh` without
// their real methods — production `buildConwayIfcModel` produces a
// broken Mesh under that mock. We short-circuit the Conway-direct
// module pair to feed the load pipeline `viewer._loadedModel` (the
// wit-three-shape fake the rest of the CadView assertions expect).
// Scoped to this test file because production unit tests for
// `buildConwayIfcModel` need the real implementation.
// `recapture` is part of the parse's return contract, not an optional
// extra: since conway#638 the streaming path keeps no copy of the mesh
// stream, so it — not `captured` — is what the degraded end-of-load builds
// read. A double that omits it makes `ShareIfcLoader#parse` throw
// "recapture is not a function" on the fallback path.
//
// ASYNC, matching the real seam (conway#660): `recapture()` returns a
// Promise on every path, because a windowed re-extraction pages bytes off
// the byte store and cannot be synchronous. The sync form passed only
// because `await` normalises a plain array.
//
// Stated precisely, because the obvious stronger claim is false: making
// this double async does NOT give this file a dropped-`await` detector.
// Measured — with the `await` removed from the merged degraded build, this
// whole file stays green either way, because the `buildConwayIfcModel`
// double below ignores its argument entirely and hands back the harness
// singleton. What guards that call site is
// `ShareIfcLoader.degraded.test.js`, whose builder doubles assert on the
// meshes they receive.
jest.mock('../model/engineModelReads', () => ({
  ...jest.requireActual('../model/engineModelReads'),
  decorateConwayDirectIfcModel: () => {},
}))
jest.mock('../model/buildConwayIfcModel', () => ({
  buildConwayIfcModel: () => {
    const {__getShareViewerMockSingleton} = require('../../__mocks__/shareViewerTestHarness')
    return {
      mesh: __getShareViewerMockSingleton()._loadedModel,
      materials: [],
      stats: {
        vertexCount: 0,
        triangleCount: 0,
        instanceCount: 0,
        parentCount: 0,
        materialCount: 0,
        skippedFlatMeshes: 0,
        skippedPlacedGeometries: 0,
      },
    }
  },
}))
jest.mock('../OPFS/utils', () => {
  const actualUtils = jest.requireActual('../OPFS/utils')
  const fs = jest.requireActual('fs')
  const path = jest.requireActual('path')
  const Blob = jest.requireActual('node:buffer').Blob

  /**
   * FileMock - Mocks File Web Interface
   */
  class FileMock {
    /**
     *
     * @param {Blob} blobParts
     * @param {string} fileName
     * @param {any} options
     */
    constructor(blobParts, fileName, options) {
      this.blobParts = blobParts
      this.name = fileName
      this.lastModified = options.lastModified || Date.now()
      this.type = options.type
      // Implement other properties and methods as needed for your tests
    }

    // Implement any required methods (e.g., slice, arrayBuffer, text) if your code uses them
  }

  return {
    ...actualUtils, // Preserve other exports from the module
    downloadToOPFS: jest.fn().mockImplementation(() => {
      // Read the file content from disk
      const fileContent = fs.readFileSync(path.join(__dirname, './index.ifc'), 'utf8')

      const uint8Array = new Uint8Array(fileContent)
      const blob = new Blob([uint8Array])

      // The lastModified property is optional, and can be omitted or set to Date.now() if needed
      const file = new FileMock([blob], 'index.ifc', {type: 'text/plain', lastModified: Date.now()})
      // Return the mocked File in a promise if it's an async function
      return Promise.resolve(file)
    }),
    downloadModel: jest.fn().mockImplementation(() => {
      // Read the file content from disk
      const fileContent = fs.readFileSync(path.join(__dirname, './index.ifc'), 'utf8')

      const uint8Array = new Uint8Array(fileContent)
      const blob = new Blob([uint8Array])

      // The lastModified property is optional, and can be omitted or set to Date.now() if needed
      const file = new FileMock([blob], 'index.ifc', {type: 'text/plain', lastModified: Date.now()})
      // Return the mocked File in a promise if it's an async function
      return Promise.resolve(file)
    }),
  }
})


jest.mock('react-router-dom', () => {
  return {
    ...jest.requireActual('react-router-dom'),
    useNavigate: () => mockedUseNavigate,
    useLocation: jest.fn(() => defaultLocationValue),
  }
})
jest.mock('postprocessing')
// Signed out unless a test says otherwise (the Drive sign-in guard below).
// The `mock` prefix lets the hoisted factory read it.
const mockAuthState = {isLoading: false, isAuthenticated: false}
jest.mock('@auth0/auth0-react', () => {
  return {
    ...jest.requireActual('@auth0/auth0-react'),
    useAuth0: () => mockAuthState,
  }
})


describe('CadView', () => {
  let viewer

  let originalWorker

  let originalUrl

  beforeAll(() => {
    // These tests load a real index.ifc through the main-thread engine. Since
    // engine-worker.md §7 step 9 a load runs in an engine session by default;
    // here, without module workers, that is the in-process transport, which
    // structured-clones its messages, and Node's structuredClone cannot carry
    // a jsdom File, so the open would receive no source. The engine path has
    // its own tests (ShareIfcLoader.engineWorker.test.js,
    // engine/engineModelLoad.test.js, the E2E); this file tests CadView, so
    // it takes the kill switch.
    originalUrl = window.location.href
    window.history.replaceState(null, '', '/?feature=disableEngineWorker')
    // Store the original Worker in case other tests need it
    originalWorker = global.Worker
    axios.get.mockResolvedValue({
      data: null,
    })
    Filetype.getValidExtension.mockReturnValue('ifc')
    Filetype.guessType.mockResolvedValue('ifc')
    Filetype.guessTypeFromFile.mockResolvedValue('ifc')
    Ifc.getType.mockResolvedValue(null)
    SearchIndex.mockImplementation(() => {
      return {
        indexElementsByString: jest.fn(),
      }
    })
    // jest.spyOn(Loader, 'readModel').mockReturnValue({})

    // Slice 5d.2: `viewer.clipper.setModel(model)` (called by
    // CutPlaneMenu on model load) now builds a real per-model
    // `MeshClipper`, which reads model bounds via three's
    // `Box3.setFromObject` — a path the auto-mocked three here doesn't
    // support (its mocks don't chain / lack instance fields). CadView's
    // clipping tests verify orchestration (that the cut-plane menu calls
    // `createFromNormalAndCoplanarPoint` / `deleteAllPlanes`), not the
    // MeshClipper internals (covered by MeshClipper.test.js with real
    // three). Stub setModel to a no-op so `_meshClipper` is never built;
    // every other Clipper method then short-circuits via `_meshClipper?.`
    // and stays a safe no-op the prototype spies below can observe.
    jest.spyOn(Clipper.prototype, 'setModel').mockImplementation(() => {})
  })


  // TODO: `document.createElement` can't be used in testing-library directly, need to move this after fixing that issue
  beforeEach(() => {
    viewer = new ShareViewer()
    // Slice 5d.3: `_loadedModel` lives on the singleton fork mock that
    // `__mocks__/shareViewerTestHarness.js` exposes via `__getShareViewerMockSingleton`.
    // Pre-5d.3 this was reached via `viewer._fork`, but the `_fork`
    // composition pointer is gone now that ShareViewer instantiates
    // IfcContext + IfcManager + IfcClipper directly.
    const {__getShareViewerMockSingleton: getSingleton} = require('../../__mocks__/shareViewerTestHarness')
    getSingleton()._loadedModel.ifcManager.getSpatialStructure.mockReturnValue(makeTestTree())
    viewer.context.getDomElement = jest.fn(() => {
      return document.createElement('div')
    })
    // Each test mounts CadView as a fresh page does: with no viewer in the
    // store. The previous test's viewer left there is one this mount never
    // built, and the auth-state effect would start a load into it before
    // this mount builds its own. Under the in-app switch (on by default
    // since open-205 step F) that load is aborted and reloaded into the new
    // viewer, as it must be; before it, the second start was skipped as a
    // duplicate and the model went into the stale viewer. Either way the
    // test would count a load the page never makes.
    useStore.setState({viewer: null})
    // Nor a viewer for the page to keep (Containers/viewer.js#keptViewer):
    // with one viewer for the page, on by default since open-t200 slice 2e,
    // the previous test's would be kept, and this mount would build none.
    viewerModule.disposeViewer()
    // And at the location a test hasn't set: `mockReturnValue` outlives
    // `clearAllMocks`, so a test's `#c:`/`#cp:` link would otherwise be the
    // next test's too, whose load then applies its cut plane.
    reactRouting.useLocation.mockReturnValue(defaultLocationValue)
  })


  afterEach(() => {
    jest.clearAllMocks()
    global.Worker = originalWorker
  })

  afterAll(() => {
    window.history.replaceState(null, '', originalUrl)
  })


  it('renders with mock ShareViewer', async () => {
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
    render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    // Necessary to wait for some of the component to render to avoid
    // act() warnings from testing-library.
    await actAsyncFlush()
    await waitFor(() => screen.getByTestId(aboutControlTestId))
  })


  // StrictMode (src/index.jsx) runs each mount effect twice in dev and
  // Playwright builds. The [modelPath] effect built a ShareViewer on each run,
  // so every page load made two viewers and two WebGL contexts. A new model
  // keeps the one viewer (open-t200 slice 2d, on by default since 2e), or
  // builds its own under the kill switch.
  for (const {features, buildsAfterSwitch} of [
    {features: '', buildsAfterSwitch: 1},
    {features: 'disableSingleViewer', buildsAfterSwitch: 2},
  ]) {
    it(`builds one viewer for the page load under StrictMode, and ${buildsAfterSwitch - 1} more for a new model` +
      `${features ? ` (${features})` : ''}`, async () => {
      window.history.replaceState(null, '', `/?feature=${['disableEngineWorker', features].filter(Boolean).join(',')}`)
      const initViewer = jest.spyOn(viewerModule, 'initViewer')
      try {
        const {result} = renderHook(() => useStore((state) => state))
        await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
        render(
          <React.StrictMode>
            <ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>
          </React.StrictMode>)
        await actAsyncFlush()
        await waitFor(() => screen.getByTestId(aboutControlTestId))
        expect(initViewer).toHaveBeenCalledTimes(1)

        await act(() => result.current.setModelPath({filepath: `/other.ifc`}))
        await actAsyncFlush()
        expect(initViewer).toHaveBeenCalledTimes(buildsAfterSwitch)
      } finally {
        initViewer.mockRestore()
        window.history.replaceState(null, '', '/?feature=disableEngineWorker')
      }
    })
  }


  // SHARE-1DZ: a browser with no WebGL context made three's WebGLRenderer
  // throw inside initViewer, which took the app down into the error boundary.
  // Now it is a notice in the viewer's place and one client-capability
  // report, and nothing loads.
  it('shows the no-WebGL notice instead of crashing when three gets no context', async () => {
    const initViewer = jest.spyOn(viewerModule, 'initViewer').mockImplementation(() => {
      throw new Error('THREE.WebGLRenderer: Error creating WebGL context.')
    })
    const report = jest.spyOn(clientCapabilities, 'reportClientCapability').mockResolvedValue(true)
    const loadSpy = jest.spyOn(Loader, 'load')
    const {result} = renderHook(() => useStore((state) => state))
    try {
      await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(screen.getByTestId('webgl-unavailable')).toBeInTheDocument())
      expect(screen.getByText(WEBGL_UNAVAILABLE_TITLE)).toBeInTheDocument()
      expect(report).toHaveBeenCalledWith('webgl_unavailable')
      // Cleared, not left pointing at a viewer initViewer already disposed
      // (this file's earlier tests leave one in the shared store).
      expect(result.current.viewer).toBeNull()
      expect(loadSpy).not.toHaveBeenCalled()
    } finally {
      initViewer.mockRestore()
      report.mockRestore()
      loadSpy.mockRestore()
    }
  })


  // Codex on #2417: a viewer recreated for the SAME model (a theme change,
  // an identity re-run) disposes the old viewer first. Before open-t200 slice
  // 1b that dispose closed the model's engine; now the engine is the
  // session's lease. When the recreation's WebGL init fails, no next load runs
  // (no beginLoad), so CadView itself must release the session's leases.
  // Under the kill switch, where the same model's open recreates the viewer;
  // with one viewer for the page (the default since open-t200 slice 2e) only
  // a context lost by the next open does (Containers/viewer.js#keptViewer),
  // and that rebuild fails into the same catch.
  it('releases the model\'s engine lease when recreating its viewer fails for want of WebGL ' +
    '(disableSingleViewer)', async () => {
    window.history.replaceState(null, '', '/?feature=disableEngineWorker,disableSingleViewer')
    const engine = {kind: 'worker', closed: false, init: () => Promise.resolve({}), close: jest.fn(() => {
      engine.closed = true
      return Promise.resolve()
    })}
    // Whichever route the load takes here, its engine is this one.
    const host = new EngineHost({
      spawnWorker: () => Promise.resolve(engine),
      makeConwayEngine: () => engine,
      installGate: false,
    })
    const modelLeases = () => host.snapshot().filter((row) => row.owner !== 'viewer')
    const previousHost = setEngineHostForTests(host)
    const report = jest.spyOn(clientCapabilities, 'reportClientCapability').mockResolvedValue(true)
    const harness = require('../../__mocks__/shareViewerTestHarness').__getShareViewerMockSingleton
    const loadSpy = jest.spyOn(Loader, 'load').mockImplementation(async (...args) => {
      const ctx = args[1]
      await ctx.engine.acquire({format: 'ifc'})
      return harness()._loadedModel
    })
    const initViewer = jest.spyOn(viewerModule, 'initViewer')
    const {result} = renderHook(() => useStore((state) => state))
    const LOAD_WAIT_MS = 10_000
    try {
      useStore.setState({alert: null, isModelReady: false, isAuthResolved: false})
      await act(() => result.current.setIsOpfsAvailable(false))
      await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(result.current.isModelReady).toBe(true), {timeout: LOAD_WAIT_MS})
      expect(loadSpy).toHaveBeenCalledTimes(1)
      expect(modelLeases()).toHaveLength(1)

      initViewer.mockImplementation(() => {
        throw new Error('THREE.WebGLRenderer: Error creating WebGL context.')
      })
      // The same model again: its session is kept, and its viewer recreated.
      await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
      await actAsyncFlush()
      await waitFor(() => expect(screen.getByTestId('webgl-unavailable')).toBeInTheDocument())

      expect(engine.close).toHaveBeenCalledTimes(1)
      expect(modelLeases()).toEqual([])
    } finally {
      initViewer.mockRestore()
      loadSpy.mockRestore()
      report.mockRestore()
      setEngineHostForTests(previousHost)
      window.history.replaceState(null, '', '/?feature=disableEngineWorker')
    }
  })


  // Regression: two useEffects in CadView can each kick off `onViewer()` —
  // the [viewer]-dep effect (after `onModelPath` calls `setViewer`) and the
  // [isAuthLoading, …]-dep effect (retries when auth resolves after an
  // earlier early-return). Pre-fix, `isViewerLoaded` was only set at the
  // END of `onViewer`, so an auth-resolve mid-`loadModel` left
  // `isViewerLoaded` false and both effects ran end-to-end — the Safari
  // double-load (1.5–2s apart). The in-flight ref dedupes overlapping
  // calls; this test exercises the case where auth resolves WHILE the
  // first load is mid-flight and asserts `downloadToOPFS` only fires once.
  it('does not double-load when auth resolves mid-load (Safari race)', async () => {
    // The bug pre-fix: two useEffects in CadView could each kick off
    // `onViewer()` — the [viewer]-dep one after `setViewer`, and the
    // [isAuthLoading, …]-dep one when auth settled. The second's
    // `!isViewerLoaded` guard was insufficient because `isViewerLoaded`
    // is only flipped AT THE END of `onViewer`; if auth resolved while
    // the first load was still inside `loadModel`, both ran end-to-end.
    //
    // To exercise the race in jsdom (where everything finishes too fast
    // for the natural flow to trip it), we hold the OPFS download mid-
    // flight with a manual deferred Promise, flip the auth flag during
    // that pause, then release the load and count the `downloadToOPFS`
    // calls. Pre-fix this counts 2; with the in-flight ref it counts 1.
    const OPFSUtils = jest.requireMock('../OPFS/utils')
    OPFSUtils.downloadToOPFS.mockClear()
    const originalImpl = OPFSUtils.downloadToOPFS.getMockImplementation()
    let releaseLoad
    const loadInFlight = new Promise((resolve) => {
      releaseLoad = resolve
    })
    OPFSUtils.downloadToOPFS.mockImplementation(async (...args) => {
      await loadInFlight
      return originalImpl(...args)
    })

    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setIsOpfsAvailable(true))
    await act(() => result.current.setModelPath({filepath: `/index.ifc`}))

    render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    await actAsyncFlush()

    // First onViewer is now suspended inside downloadToOPFS, waiting on
    // `loadInFlight`. Flip auth — pre-fix this fires the auth-effect's
    // onViewer, which races the suspended one.
    await act(() => {
      result.current.setIsAuthResolved(true)
    })
    await actAsyncFlush()

    // Release the suspended load. Now both pre-fix flows would proceed.
    releaseLoad()
    await waitFor(() => screen.getByTestId(aboutControlTestId))
    await actAsyncFlush()

    // Restore the mock for any subsequent tests.
    OPFSUtils.downloadToOPFS.mockImplementation(originalImpl)

    expect(OPFSUtils.downloadToOPFS).toHaveBeenCalledTimes(1)
  })


  // Regression: the React effect `[selectedElements, selectedInstanceIds]`
  // dispatches `viewer.setInstanceSelection` whenever `selectedInstanceIds`
  // is non-empty. Pre-`ids.length > 0` guard, a stale `selectedInstanceIds`
  // left over after a parent-selection clear (or after a hide that
  // preserves store state) would re-create the Conway selection subset
  // against an orphan parent — the cyan-rebirth-after-hide regression.
  // The guard makes the effect skip `setInstanceSelection` when the
  // parent-level ids are empty. This test exercises that path.
  it('useEffect skips setInstanceSelection when selectedElements is empty', async () => {
    // Post-slice-5c: ShareViewer composes the fork rather than extending
    // it, so each `new ShareViewer()` is a fresh instance. Spy on the
    // prototype so both the test's local `viewer` and CadView's own
    // `initViewer()` instance route through the same Jest mock.
    const setInstanceSelectionSpy = jest.spyOn(ShareViewer.prototype, 'setInstanceSelection')
      .mockImplementation(() => {})
    // The mocked model load resolves on its own timers and drives CadView's
    // mount setStates (setSelectedElement, ViewerContainer) *during* the
    // waitFor below — outside any act scope RTL can enclose, so no amount of
    // flushing catches them. This is the one test that trips it; swallow just
    // that act warning. The behavior under test (setInstanceSelection is not
    // called) is asserted directly and unaffected.
    const restoreActWarnings = suppressActWarnings()
    // try/finally so a failed assertion can't leave console.error mocked for
    // the rest of the file — that would swallow every later test's errors.
    try {
      const {result} = renderHook(() => useStore((state) => state))
      await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => screen.getByTestId(aboutControlTestId))
      // Set ONLY selectedInstanceIds — leave selectedElements at its
      // empty-array default. The effect runs on the dep change; the
      // guard should swallow it.
      setInstanceSelectionSpy.mockClear()
      const STALE_INSTANCE_ID = 42
      await act(() => result.current.setSelectedInstanceIds([STALE_INSTANCE_ID]))
      await actAsyncFlush()
      expect(setInstanceSelectionSpy).not.toHaveBeenCalled()
    } finally {
      restoreActWarnings()
    }
  })


  // Regression (nav→scene sync): `selectItemsInScene` is the single
  // selection funnel and must own BOTH `selectedElements` and the
  // Conway-direct per-instance `selectedInstanceIds`. Pre-fix only the
  // scene-pick handler ever set/cleared `selectedInstanceIds`, so a
  // selection arriving from any other source (NavTree click, search,
  // keyboard deselect) left a STALE per-instance highlight behind that
  // the `[selectedElements, selectedInstanceIds]` effect re-applied over
  // the new/empty selection — the scene stopped following the tree.
  // Deselecting via the funnel (Clear) must now also clear the instance
  // highlight. Reuses the render + Clear mechanics of the unselect test.
  it('deselect clears a stale per-instance highlight (funnel owns selectedInstanceIds)', async () => {
    const testTree = makeTestTree()
    const targetEltId = testTree.children[0].expressID
    const STALE_INSTANCE_ID = 42
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => {
      result.current.setModelPath({filepath: `/index.ifc`})
    })

    const {getByTestId} =
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    // The selection is the open model's (per model since open-t200 slice
    // 3b, session/modelStateFields.js#selectionModelState), so it is made
    // once CadView has opened the model's session: a selection set before
    // that belongs to no model, and the session's bind shows its own.
    await act(() => {
      result.current.setSelectedElement(targetEltId)
      result.current.setSelectedElements([`${targetEltId}`])
      // Simulate the residue of a prior Conway-direct scene pick.
      result.current.setSelectedInstanceIds([STALE_INSTANCE_ID])
    })

    const eltGrp = getByTestId('element-group')
    const clearSelection = within(eltGrp).getByTitle('Clear')
    await act(async () => {
      await fireEvent.click(clearSelection)
    })
    expect(result.current.selectedElements).toHaveLength(0)
    expect(result.current.selectedInstanceIds).toHaveLength(0)
    await actAsyncFlush()
  })


  // The funnel is reachable outside React for the Assist view tools
  // (tools/selectionFunnel.js, #1674). What's registered must BE the
  // funnel — the same store contract a NavTree click gets, including the
  // per-instance reset above — and must go away with the CadView that
  // registered it, or a tool would select into an unmounted viewer.
  it('registers its selection funnel for non-React callers, and clears it on unmount', async () => {
    const testTree = makeTestTree()
    const targetEltId = testTree.children[0].expressID
    const STALE_INSTANCE_ID = 42
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => {
      result.current.setModelPath({filepath: `/index.ifc`})
      result.current.setSelectedInstanceIds([STALE_INSTANCE_ID])
    })
    const {unmount} = render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    await actAsyncFlush()
    await waitFor(() => screen.getByTestId(aboutControlTestId))

    const funnel = getSelectionFunnel()
    expect(typeof funnel).toBe('function')
    await act(() => funnel([targetEltId], false))
    expect(result.current.selectedElements).toEqual([`${targetEltId}`])
    expect(result.current.selectedAnchorIds).toEqual([`${targetEltId}`])
    expect(result.current.selectedInstanceIds).toEqual([])

    unmount()
    // The host leaves the session a microtask after the unmount
    // (useModelSessionHost), and the leave resets the store this test's hook
    // still reads: flushed inside act.
    await actAsyncFlush()
    expect(getSelectionFunnel()).toBeNull()
  })


  // #2531: a STEP multi-selection that carries its occurrences (a scoped
  // search's hits, a shift-click) resolves the scene highlight from exactly
  // those, not from every tree node sharing their ids, and the funnel keeps
  // them in the store for every other reader. Break-it: drop `rows` from the
  // funnel's selectedOccurrences call, and the twin's instance lights too.
  it('resolves a multi-selection\'s scene highlight from the occurrences it carries', async () => {
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
    const {unmount} = render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    await actAsyncFlush()
    await waitFor(() => screen.getByTestId(aboutControlTestId))
    // A nut (30) under two copies (20, 21) of a bracket: one id, two
    // occurrences, instance 7 under 20 and 8 under 21.
    /* eslint-disable no-magic-numbers */
    const nut = (parent) => ({expressID: 30, occurrencePath: [parent, 30], children: []})
    const step = {expressID: 1, occurrencePath: [], children: [
      {expressID: 20, occurrencePath: [20], children: [nut(20)]},
      {expressID: 21, occurrencePath: [21], children: [nut(21)]},
    ]}
    const instancesByPath = {'20/30': [7], '21/30': [8]}
    const shareViewer = result.current.viewer
    const held = shareViewer.getInstanceIdsForOccurrencePath
    shareViewer.getInstanceIdsForOccurrencePath = (modelId, path) => instancesByPath[path.join('/')] ?? []
    await act(() => result.current.setRootElement(step))
    const funnel = getSelectionFunnel()
    const rows = [{nodeId: 30, occurrencePath: [21, 30], solidExpressId: null}]
    await act(() => funnel([30], false, [], null, null, null, false, {occurrenceRows: rows}))
    expect(result.current.selectedInstanceIds).toEqual([8])
    expect(result.current.selectedOccurrenceRows).toEqual(rows)
    // Without rows, ids are resolved over the whole tree (both), as before,
    // and the rows are cleared.
    await act(() => funnel([30], false))
    expect([...result.current.selectedInstanceIds].sort()).toEqual([7, 8])
    expect(result.current.selectedOccurrenceRows).toBeNull()
    /* eslint-enable no-magic-numbers */
    shareViewer.getInstanceIdsForOccurrencePath = held
    unmount()
    await actAsyncFlush()
  })


  // Codex review on #1946: the gate was read once at mount, but CadView stays
  // mounted across navigation. The hook must follow the URL both ways.
  it('installs the Assist dev hook while ?feature=assist is in the URL, without a remount', async () => {
    // This file mocks the exported useNavigate; drive the router for real.
    let navigateTo = null
    const RouterDriver = () => {
      navigateTo = jest.requireActual('react-router-dom').useNavigate()
      return null
    }
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
    const {unmount} = render(
      <ShareMock initialEntries={['/index.ifc']}>
        <RouterDriver/>
        <CadView installPrefix='' appPrefix='' pathPrefix=''/>
      </ShareMock>)
    await actAsyncFlush()
    expect(window.__bldrsAssistTools).toBeUndefined()

    await act(() => navigateTo('/index.ifc?feature=assist'))
    await waitFor(() => expect(window.__bldrsAssistTools).toBeDefined())
    expect(window.__bldrsAssistTools.list().map(({name}) => name)).toContain('view.select')

    await act(() => navigateTo('/index.ifc'))
    await waitFor(() => expect(window.__bldrsAssistTools).toBeUndefined())

    await act(() => navigateTo('/index.ifc?feature=assist'))
    await waitFor(() => expect(window.__bldrsAssistTools).toBeDefined())
    unmount()
    await actAsyncFlush()
    expect(window.__bldrsAssistTools).toBeUndefined()
  })


  // TODO(nickcastel50): See Issue #956
  it.skip('renders and selects the element ID from URL', async () => {
    const mockCurrLocation = {...defaultLocationValue, pathname: '/index.ifc/89'}
    reactRouting.useLocation.mockReturnValue(mockCurrLocation)
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
    render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    await actAsyncFlush()
    await waitFor(() => screen.getByTestId(aboutControlTestId))
    const getPropsCalls = viewer.getProperties.mock.calls
    const numCallsExpected = 3 // First for root, second from URL path

    const testEltId = 89

    expect(mockedUseNavigate).not.toHaveBeenCalled() // Make sure no redirection happened
    expect(getPropsCalls.length).toBe(numCallsExpected)
    expect(getPropsCalls[0][0]).toBe(0) // call 1, arg 1
    expect(getPropsCalls[0][1]).toBe(0) // call 1, arg 2
    expect(getPropsCalls[1][0]).toBe(0) // call 2, arg 1
    expect(getPropsCalls[1][1]).toBe(testEltId) // call 2, arg 2
    await actAsyncFlush()
  })


  it('renders with mock ShareViewer and simulates drag and drop', async () => {
    // mock webworker
    const mockWorker = {
      addEventListener: jest.fn(),
      postMessage: jest.fn(),
    }
    global.Worker = jest.fn(() => mockWorker)
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
    render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)

    // Wait for component to be fully loaded
    // Necessary to wait for some of the component to render to avoid
    // act() warnings from testing-library.
    await actAsyncFlush()
    await waitFor(() => screen.getByTestId(aboutControlTestId))

    // Identify the drop zone element using the cadview-dropzone attribute
    const dropZone = screen.getByTestId('cadview-dropzone')
    // console.error('dropzone', dropZone)

    // Create a mock file
    const file = new File(['content'], 'index.ifc', {type: 'application/ifc'})

    // Create a mock DataTransfer object
    const dataTransfer = {
      files: [file],
      items: [{
        kind: 'file',
        type: file.type,
        getAsFile: () => file,
      }],
      types: ['Files'],
    }

    // Simulate the drag over and drop events
    fireEvent.dragOver(dropZone, {dataTransfer})
    fireEvent.drop(dropZone, {dataTransfer})

    await actAsyncFlush()

    // Verify that URL.createObjectURL was called
    expect(global.URL.createObjectURL).toHaveBeenCalled()
  })


  it('sets up camera and cutting plane from URL,', async () => {
    const mockCurrLocation = {
      ...defaultLocationValue,
      hash: `#${HASH_PREFIX_CAMERA}:1,2,3,4,5,6;${HASH_PREFIX_CUT_PLANE}:x=0`,
    }
    reactRouting.useLocation.mockReturnValue(mockCurrLocation)
    // The planes are put up by CadView's view-terms step at the load's end
    // (applyViewTerms → applyCutPlaneTerms), which reads the page's hash, as
    // the `#sel:` and `#d:` terms do, not the router's.
    window.history.replaceState(null, '', `/?feature=disableEngineWorker${mockCurrLocation.hash}`)
    // The view-terms step drives clipping through `viewer.clipper` (a
    // `Clipper` instance). Spy at the prototype so the assertion catches
    // the call regardless of which ShareViewer/Clipper instance CadView's
    // `initViewer` builds. `setModel` is stubbed (beforeAll), so this
    // just records the orchestration call.
    const createPlaneSpy = jest.spyOn(Clipper.prototype, 'createFromNormalAndCoplanarPoint')
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setIsOpfsAvailable(false))
    await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
    render(
      <ShareMock>
        <CadView installPrefix='/' appPrefix='' pathPrefix='' modelPath={{filepath: '/index.ifc'}}/>
      </ShareMock>,
    )
    await actAsyncFlush()
    const setCameraPosMock = viewer.IFC.context.ifcCamera.cameraControls.setPosition
    expect(setCameraPosMock).toHaveBeenLastCalledWith(1, 2, 3, true)
    const setCameraTargetMock = viewer.IFC.context.ifcCamera.cameraControls.setTarget
    expect(setCameraTargetMock).toHaveBeenLastCalledWith(4, 5, 6, true)
    // The plane is cut once the model is in, which takes a task, not only
    // microtasks: the engine starts its pump on the next task
    // (ConwayEngine#runPump_), so the open's caller is at the index first.
    await waitFor(() => expect(createPlaneSpy).toHaveBeenCalled())
    await actAsyncFlush()
    window.history.replaceState(null, '', '/?feature=disableEngineWorker')
  })


  it('clear elements and planes on unselect', async () => {
    const testTree = makeTestTree()
    const targetEltId = testTree.children[0].expressID
    // Clearing the selection routes through `removePlanes(viewer)` →
    // `viewer.clipper.deleteAllPlanes()`. Spy at the prototype so the
    // assertion catches the call on whichever Clipper instance CadView's
    // `initViewer` built.
    const deleteAllSpy = jest.spyOn(Clipper.prototype, 'deleteAllPlanes')
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => {
      result.current.setModelPath({filepath: `/index.ifc`})
      result.current.setCutPlaneDirections(['y'])
    })

    const {getByTestId} =
          render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    // The selection is the open model's (per model since open-t200 slice
    // 3b, session/modelStateFields.js#selectionModelState), so it is made
    // once CadView has opened the model's session: a selection set before
    // that belongs to no model, and the session's bind shows its own.
    await act(() => {
      result.current.setSelectedElement(targetEltId)
      result.current.setSelectedElements([targetEltId])
    })

    const eltGrp = getByTestId('element-group')
    expect(within(eltGrp).getByTitle('Section')).toBeInTheDocument()
    const clearSelection = within(eltGrp).getByTitle('Clear')
    // Scope the assertion to the clear action, not any setup-time calls.
    deleteAllSpy.mockClear()
    await act(async () => {
      await fireEvent.click(clearSelection)
    })
    expect(deleteAllSpy).toHaveBeenCalled()
    expect(result.current.selectedElements).toHaveLength(0)
    expect(result.current.selectedElement).toBe(null)
    // The store follows the scene: no planes, and the menu not active. This
    // was pinned at 2 while CadView passed resetCutPlaneState its arguments
    // one slot off, which made the reset a no-op (open-205, #2014).
    expect(result.current.cutPlanes).toHaveLength(0)
    expect(result.current.isCutPlaneActive).toBe(false)
    await actAsyncFlush()
  })


  it('prevent reloading without user approval when loading a model from local', async () => {
    window.addEventListener = jest.fn()
    const testPath = '/4be9c3dc-e138-47e9-962b-d0cf55cbbc26.ifc'
    jest.spyOn(Loader, 'constructUploadedBlobPath').mockReturnValue(testPath)
    const mockCurrLocation = {...defaultLocationValue, pathname: testPath}
    reactRouting.useLocation.mockReturnValue(mockCurrLocation)
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setModelPath({filepath: testPath}))
    render(
      <ShareMock><CadView installPrefix='' appPrefix='' pathPrefix='/v/new'/></ShareMock>,
    )
    await actAsyncFlush()
    await waitFor(() => screen.getByTestId(aboutControlTestId))
    await actAsyncFlush()

    render(<ShareMock><CadView installPrefix={''} appPrefix={''} pathPrefix={''}/></ShareMock>)
    await actAsyncFlush()
    expect(window.addEventListener).toHaveBeenCalledWith('beforeunload', expect.anything())
  })


  it('select multiple elements and then clears selection, then reselect', async () => {
    const selectedId = '123'
    const selectedIdsAsString = ['0', '1']
    const elementCount = 2
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
    const {getByTestId} =
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    // The selection is the open model's (per model since open-t200 slice
    // 3b, session/modelStateFields.js#selectionModelState), so it is made
    // once CadView has opened the model's session: a selection set before
    // that belongs to no model, and the session's bind shows its own.
    await act(async () => {
      await result.current.setSelectedElement(selectedId)
      await result.current.setSelectedElements(selectedIdsAsString)
    })
    // The element itself is the selection effect's to fill in by now (its
    // properties), so only the rows are compared.
    expect(result.current.selectedElement).not.toBe(null)
    expect(result.current.selectedElements).toBe(selectedIdsAsString)

    const eltGrp = getByTestId('element-group')
    expect(within(eltGrp).getByTitle('Section')).toBeInTheDocument()
    const clearSelection = within(eltGrp).getByTitle('Clear')
    expect(clearSelection).toBeInTheDocument()
    await act(async () => {
      await fireEvent.click(clearSelection)
    })
    expect(result.current.selectedElement).toBe(null)
    expect(result.current.selectedElements).toHaveLength(0)
    await act(async () => {
      await result.current.setSelectedElements(selectedIdsAsString)
    })
    expect(result.current.selectedElements).toHaveLength(elementCount)
  })


  it('can highlight some elements based on state change', async () => {
    // Post-slice-5c: ShareViewer composes the fork rather than extending
    // it, so each `new ShareViewer()` is a fresh instance. Spy on the
    // prototype so both the test's local `viewer` and CadView's own
    // `initViewer()` instance route through the same Jest mock.
    const preselectSpy = jest.spyOn(ShareViewer.prototype, 'preselectElementsByIds')
      .mockImplementation(() => {})
    const highlightedIdsAsString = ['0', '1']
    const modelId = 0
    const elementCount = 2
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
    const {getByTitle} =
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    await actAsyncFlush()
    expect(getByTitle('Section')).toBeInTheDocument()
    await act(() => {
      result.current.setPreselectedElementIds(highlightedIdsAsString)
    })
    expect(result.current.preselectedElementIds).toHaveLength(elementCount)
    expect(preselectSpy).toHaveBeenLastCalledWith(modelId, highlightedIdsAsString)
    await actAsyncFlush()
  })

  it('sets OOM alert object when loader throws out-of-memory error', async () => {
    // Spy on load (indirectly invoked through loadModel -> load) to throw OOM
    const oomErr = new Error('Out of memory: wasm memory allocate failed')
    oomErr.isOutOfMemory = true
    jest.spyOn(Loader, 'load').mockImplementation(() => {
      throw oomErr
    })
    // mock console.error and check that it was called
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    // mock captureException and check that it was called
    const Sentry = require('@sentry/react')
    const captureExceptionSpy = jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
    render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    await actAsyncFlush()
    await waitFor(() => {
      const alert = result.current.alert
      expect(alert).toBeTruthy()
      expect(alert.type).toBe('oom')
      expect(alert.message.toLowerCase()).toContain('out of memory')
    })
    expect(consoleErrorSpy).toHaveBeenCalledWith(oomErr)
    // OOM is an expected, handled device-limit outcome (already surfaced to
    // the user via the 'oom' alert), so it is intentionally NOT sent to
    // Sentry's error stream — capturing it is what produced the SHARE-RS
    // noise. Real (non-OOM) loader failures are still captured.
    expect(captureExceptionSpy).not.toHaveBeenCalledWith(oomErr)
  })

  it('alerts on a refused IFC4X3 model, counted in GA and never in Sentry', async () => {
    const schemaErr = new UnsupportedSchemaError('IFC4X3_RC2')
    jest.spyOn(Loader, 'load').mockImplementation(() => {
      throw schemaErr
    })
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const Sentry = require('@sentry/react')
    const captureExceptionSpy = jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
    const captureMessageSpy = jest.spyOn(Sentry, 'captureMessage').mockImplementation(() => {})
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
    render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    await actAsyncFlush()
    await waitFor(() => {
      const alert = result.current.alert
      expect(alert).toBeTruthy()
      expect(alert.type).toBe('unsupportedSchema')
      expect(alert.message).toMatch(/IFC4X3_RC2 \(IFC 4\.3\)/)
    })
    // A deliberate schema refusal (bldrs-ai/conway#713) is a documented limit
    // already explained to the user, not a defect — same reasoning as OOM.
    expect(captureExceptionSpy).not.toHaveBeenCalledWith(schemaErr)
    // …but it is counted, to rank the IFC 4.3 work (Share#1879): in GA, by
    // AlertDialog, from the params the alert carries. Not in Sentry at all.
    // This route carries no `kind`, so its source reads as `unknown`
    // (unsupportedSchema.js#modelSourceOf is tested per kind on its own).
    expect(result.current.alert.ga).toEqual({schema: 'IFC4X3_RC2', model_source: 'unknown'})
    expect(result.current.alert.repeat).toBe(false)
    expect(captureMessageSpy).not.toHaveBeenCalled()
  })

  // conway#742: an open failure that carries a reason. The alert says it in
  // short form and Sentry gets it as tags/context — it is still an error,
  // unlike the schema refusal above.
  it('alerts with conway\'s failure reason and captures it in Sentry with status and reason', async () => {
    const engineErr = new EngineOpenFailureError(-1, 'UNRECOGNIZED_FORMAT',
      'zip archive (such as .ifczip), not STEP text')
    jest.spyOn(Loader, 'load').mockImplementation(() => {
      throw engineErr
    })
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const Sentry = require('@sentry/react')
    const captureExceptionSpy = jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
    render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    await actAsyncFlush()
    await waitFor(() => {
      expect(result.current.alert).toEqual({
        type: 'engineFailure',
        message: 'Share couldn\'t read this file: zip archive (such as .ifczip), not STEP text.',
      })
    })
    expect(captureExceptionSpy).toHaveBeenCalledWith(engineErr, expect.objectContaining({
      tags: expect.objectContaining({
        'engine.load_status': 'UNRECOGNIZED_FORMAT',
        'engine.failure_reason': 'zip archive (such as .ifczip), not STEP text',
      }),
      contexts: {engine_failure: {
        status: 'UNRECOGNIZED_FORMAT',
        reason: 'zip archive (such as .ifczip), not STEP text',
      }},
    }))
  })

  // Share#2006: a hosted `.ifczip` that isn't one readable IFC is the user's
  // file, not a defect — its own alert, and no Sentry exception.
  it('alerts on an unopenable hosted .ifczip without capturing it as a defect', async () => {
    const zipErr = new ZipArchiveError('This .ifczip holds no IFC model.')
    jest.spyOn(Loader, 'load').mockImplementation(() => {
      throw zipErr
    })
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const Sentry = require('@sentry/react')
    const captureExceptionSpy = jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
    render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    await actAsyncFlush()
    await waitFor(() => {
      expect(result.current.alert).toEqual({type: 'archiveUnreadable', message: 'This .ifczip holds no IFC model.'})
    })
    expect(captureExceptionSpy).not.toHaveBeenCalled()
  })

  // SHARE-1XP: someone else's GitHub link, missing or private, is their
  // link or access: the alert, and no Sentry exception (AlertDialog counts
  // it in GA).
  it('alerts on an expected GitHub not-found without capturing it', async () => {
    const notFound = new NotFoundError(GITHUB_NOT_FOUND_MESSAGE, {source: 'github', isExpected: true})
    jest.spyOn(Loader, 'load').mockImplementation(() => {
      throw notFound
    })
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const Sentry = require('@sentry/react')
    const captureExceptionSpy = jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
    render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    await actAsyncFlush()
    await waitFor(() => expect(result.current.alert).toBe(notFound))
    expect(captureExceptionSpy).not.toHaveBeenCalledWith(notFound)
  })


  it('keeps the generic alert and capture when the engine gave no reason', async () => {
    const genericErr = new Error('parseIfcWithConway: OpenModel returned -1')
    jest.spyOn(Loader, 'load').mockImplementation(() => {
      throw genericErr
    })
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const Sentry = require('@sentry/react')
    const captureExceptionSpy = jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
    render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    await actAsyncFlush()
    await waitFor(() => expect(result.current.alert).toBe(genericErr))
    expect(captureExceptionSpy).toHaveBeenCalledWith(genericErr)
  })

  // SHARE-1HJ follow-up: a load that stalled before it failed says so on its
  // failure event, per event rather than on the Sentry scope (codex on #2235).
  it('tags a failed load that stalled first, on that event only', async () => {
    const genericErr = new Error('parseIfcWithConway: OpenModel returned -1')
    jest.spyOn(Loader, 'load').mockImplementation(() => {
      throw genericErr
    })
    const stallTags = jest.spyOn(LoadReporter.prototype, 'stallCaptureTags').mockReturnValue({'load.stalled': 'true'})
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const Sentry = require('@sentry/react')
    const captureExceptionSpy = jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
    try {
      const {result} = renderHook(() => useStore((state) => state))
      await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(result.current.alert).toBe(genericErr))
      expect(captureExceptionSpy).toHaveBeenCalledWith(genericErr, {tags: {'load.stalled': 'true'}})
    } finally {
      stallTags.mockRestore()
    }
  })


  // #1955: SHARE-1NR, the top hard-failure group, was this case reported as
  // a defect with the worker's raw "Folder <id> not found" string. The
  // loader only raises the typed error once OPFS confirms the upload is
  // absent, so it's user state: explain it, and keep it out of Sentry.
  it('explains an upload that is not in this browser, counted in GA and never in Sentry', async () => {
    const goneErr = new UploadNotInBrowserError('12345678-1234-4abc-9def-123456789abc.ifc')
    const loadSpy = jest.spyOn(Loader, 'load').mockImplementation(() => {
      throw goneErr
    })
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const Sentry = require('@sentry/react')
    const captureExceptionSpy = jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
    const captureMessageSpy = jest.spyOn(Sentry, 'captureMessage').mockImplementation(() => {})
    const {result} = renderHook(() => useStore((state) => state))
    // OPFS present, entry absent. Without this the state leaks in from an
    // earlier no-OPFS test, and the route would raise InMemoryUploadGoneError
    // (#1906) before the loader runs.
    await act(() => result.current.setIsOpfsAvailable(true))
    await act(() => result.current.setModelPath({
      filepath: '12345678-1234-4abc-9def-123456789abc.ifc',
      isUploadedFile: true,
    }))
    render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    await actAsyncFlush()
    await waitFor(() => {
      const alert = result.current.alert
      expect(alert).toBeTruthy()
      expect(alert.type).toBe('uploadNotInBrowser')
      expect(alert.message).toMatch(/isn't in this browser/)
    })
    expect(captureExceptionSpy).not.toHaveBeenCalledWith(goneErr)
    // Its volume is counted in GA, by AlertDialog's `alert` event (#1956):
    // a first sighting, so not a repeat. Nothing goes to Sentry.
    expect(result.current.alert.repeat).toBe(false)
    expect(captureMessageSpy).not.toHaveBeenCalled()
    // The route's provenance is what lets the loader reclassify at all.
    expect(loadSpy.mock.calls[0][0]).toEqual(expect.objectContaining({isUploadedRoute: true}))
  })

  // Same dedupe as a schema refusal: the auth-state effect re-runs the load
  // for the same route, and each re-run must not count again.
  it('counts an upload not in this browser once, even when an auth change reloads it', async () => {
    const loadSpy = jest.spyOn(Loader, 'load').mockImplementation(() => {
      throw new UploadNotInBrowserError('12345678-1234-4abc-9def-123456789abc.ifc')
    })
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const Sentry = require('@sentry/react')
    jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
    const {result} = renderHook(() => useStore((state) => state))
    // OPFS present, entry absent. Without this the state leaks in from an
    // earlier no-OPFS test, and the route would raise InMemoryUploadGoneError
    // (#1906) before the loader runs.
    await act(() => result.current.setIsOpfsAvailable(true))
    await act(() => result.current.setModelPath({
      filepath: '12345678-1234-4abc-9def-123456789abc.ifc',
      isUploadedFile: true,
    }))
    render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    await actAsyncFlush()
    await waitFor(() => expect(result.current.alert?.type).toBe('uploadNotInBrowser'))
    const first = result.current.alert
    expect(first.repeat).toBe(false)
    const loadsBefore = loadSpy.mock.calls.length
    await act(() => result.current.setIsAuthResolved(!result.current.isAuthResolved))
    await actAsyncFlush()
    await waitFor(() => expect(loadSpy.mock.calls.length).toBeGreaterThan(loadsBefore))
    // Shown again, as a repeat, which AlertDialog doesn't count.
    await waitFor(() => expect(result.current.alert).not.toBe(first))
    expect(result.current.alert).toEqual(expect.objectContaining({type: 'uploadNotInBrowser', repeat: true}))
  })

  // local_link_missing: what GA could not say about the alert above. The
  // ledger (connections/uploadLedger.js) decides origin; the event is first-sighting
  // only, like the `alert` event it sits beside.
  describe('local_link_missing analytics', () => {
    const ID = '12345678-1234-4abc-9def-123456789abc.ifc'
    const gaEvents = () => window.gtag.mock.calls.map(([, name, params]) => [name, params])
    const missingEvents = () => gaEvents().filter(([name]) => name === 'local_link_missing')

    beforeEach(() => {
      window.gtag = jest.fn()
      localStorage.removeItem('bldrs:local-upload-ledger')
      jest.spyOn(Loader, 'load').mockImplementation(() => {
        throw new UploadNotInBrowserError(ID)
      })
      jest.spyOn(console, 'error').mockImplementation(() => {})
      const Sentry = require('@sentry/react')
      jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
    })

    afterEach(() => {
      mockAuthState.isAuthenticated = false
      delete window.gtag
      localStorage.removeItem('bldrs:local-upload-ledger')
    })

    const LEDGER_KEY = 'bldrs:local-upload-ledger'
    const readLedgerIds = () => JSON.parse(localStorage.getItem(LEDGER_KEY) || '[]')

    /**
     * @param {object} [opts]
     * @param {boolean} [opts.settleAuth] flip the store's isAuthResolved
     *   first (BaseRoutes' job in the app); false leaves Auth0 "loading"
     * @return {Promise<{result: object, rerender: Function}>} the store hook result and a rerender, after the alert shows
     */
    async function openMissingUpload({settleAuth = true} = {}) {
      const {result} = renderHook(() => useStore((state) => state))
      await act(() => result.current.setIsOpfsAvailable(true))
      await act(() => result.current.setIsAuthResolved(settleAuth))
      await act(() => result.current.setModelPath({filepath: ID, isUploadedFile: true}))
      const ui = <ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>
      const {rerender} = render(ui)
      await actAsyncFlush()
      await waitFor(() => expect(result.current.alert?.type).toBe('uploadNotInBrowser'))
      return {result, rerender: () => rerender(ui)}
    }

    it('reports origin unknown when the ledger never saw the id', async () => {
      const {result} = await openMissingUpload()
      expect(missingEvents()).toEqual([['local_link_missing',
        {origin: 'unknown', legacy_route: false, signed_in: false}]])
      expect(result.current.alert.origin).toBe('unknown')
    })

    it('reports origin this_browser when the ledger holds the id', async () => {
      localStorage.setItem('bldrs:local-upload-ledger', JSON.stringify([ID]))
      const {result} = await openMissingUpload()
      expect(missingEvents()).toEqual([['local_link_missing',
        {origin: 'this_browser', legacy_route: false, signed_in: false}]])
      expect(result.current.alert.origin).toBe('this_browser')
    })

    it('reports signed_in true for a signed-in visitor', async () => {
      mockAuthState.isAuthenticated = true
      await openMissingUpload()
      await waitFor(() => expect(missingEvents()).toEqual([['local_link_missing',
        {origin: 'unknown', legacy_route: false, signed_in: true}]]))
    })

    // A local-only route never awaits auth, so the failure can land while
    // Auth0 still reads isAuthenticated false. The send waits for BaseRoutes'
    // settlement and reads the state then; the alert doesn't wait.
    it('waits for auth to settle before reading signed_in', async () => {
      mockAuthState.isAuthenticated = false
      const {result, rerender} = await openMissingUpload({settleAuth: false})
      // Dialog is up, event not yet sent.
      expect(missingEvents()).toEqual([])
      mockAuthState.isAuthenticated = true
      act(() => rerender())
      await act(() => result.current.setIsAuthResolved(true))
      await actAsyncFlush()
      await waitFor(() => expect(missingEvents()).toEqual([['local_link_missing',
        {origin: 'unknown', legacy_route: false, signed_in: true}]]))
    })

    describe('legacy_route', () => {
      afterEach(() => {
        reactRouting.useLocation.mockReturnValue(defaultLocationValue)
      })

      it('is true when the route arrived through the legacy redirect', async () => {
        reactRouting.useLocation.mockReturnValue({...defaultLocationValue, state: {legacyUploadRoute: true}})
        await openMissingUpload()
        await waitFor(() => expect(missingEvents()).toEqual([['local_link_missing',
          {origin: 'unknown', legacy_route: true, signed_in: false}]]))
      })

      it('is false without the redirect marker', async () => {
        await openMissingUpload()
        await waitFor(() => expect(missingEvents()).toEqual([['local_link_missing',
          {origin: 'unknown', legacy_route: false, signed_in: false}]]))
      })
    })

    // The ledger's load-time writer (CadView), with no recents seeded so
    // nothing else could have recorded the id.
    describe('ledger writer', () => {
      let cameraControlsSpy
      let getHarness

      beforeEach(() => {
        getHarness = require('../../__mocks__/shareViewerTestHarness').__getShareViewerMockSingleton
        // Same sidestep as the open-205 block: a load can finish on a
        // viewer the mount already disposed.
        cameraControlsSpy = jest.spyOn(ThreeContext.prototype, 'getCameraControls')
          .mockImplementation(() => getHarness().IFC.context.ifcCamera.cameraControls)
      })

      afterEach(() => {
        cameraControlsSpy.mockRestore()
      })

      /**
       * Mount CadView on the upload route with the loader mocked by `impl`.
       *
       * @param {Function} impl Loader.load implementation
       * @return {Promise<object>} the store hook result
       */
      async function mountUploadRoute(impl) {
        jest.spyOn(Loader, 'load').mockImplementation(impl)
        const {result} = renderHook(() => useStore((state) => state))
        await act(() => result.current.setIsOpfsAvailable(true))
        await act(() => result.current.setIsAuthResolved(true))
        await act(() => result.current.setModelPath({filepath: ID, isUploadedFile: true}))
        render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
        await actAsyncFlush()
        return result
      }

      it('records the id after a successful load', async () => {
        const result = await mountUploadRoute(() => Promise.resolve(getHarness()._loadedModel))
        await waitFor(() => expect(result.current.model).toBe(getHarness()._loadedModel))
        await waitFor(() => expect(readLedgerIds()).toContain(ID))
      })

      it('does not record the id when the upload is not in this browser', async () => {
        const result = await mountUploadRoute(() => {
          throw new UploadNotInBrowserError(ID)
        })
        await waitFor(() => expect(result.current.alert?.type).toBe('uploadNotInBrowser'))
        expect(readLedgerIds()).not.toContain(ID)
      })

      it('does not record the id when the load fails otherwise', async () => {
        const result = await mountUploadRoute(() => {
          throw new Error('parse failed')
        })
        await waitFor(() => expect(result.current.alert).toBeTruthy())
        expect(readLedgerIds()).not.toContain(ID)
      })
    })

    it('sends nothing for the repeat an auth change causes', async () => {
      const {result} = await openMissingUpload()
      expect(missingEvents()).toHaveLength(1)
      const first = result.current.alert
      await act(() => result.current.setIsAuthResolved(!result.current.isAuthResolved))
      await actAsyncFlush()
      await waitFor(() => expect(result.current.alert).not.toBe(first))
      expect(result.current.alert.repeat).toBe(true)
      expect(missingEvents()).toHaveLength(1)
    })
  })

  // A hosted file whose NAME is a UUID looks like an upload to the loader's
  // path heuristic; only the route knows it isn't (codex review on #1956).
  // A private model needs a Bldrs sign-in AND the provider's authorization
  // (design/new/quotas.md §"What counts"). A Drive token in localStorage can
  // outlive the Auth0 session, so a signed-out load must never use it: it
  // takes the API-key path, which only serves link-shared files (codex P1
  // on Share#1977).
  describe('Drive loads and sign-in', () => {
    const DRIVE_ROUTE = {
      kind: 'provider',
      provider: 'google',
      fileId: '1BxDriveFileId00000000000000',
      downloadUrl: new URL('https://www.googleapis.com/drive/v3/files/1BxDriveFileId00000000000000?alt=media&key=k'),
    }
    const DRIVE_CONNECTION = {id: 'gd-1', providerId: 'google-drive', label: 'me@gmail.com', status: 'connected'}
    // Above AUTH_SETTLE_GRACE_MS (2s), which the slow-auth test waits out.
    const GRACE_WAIT_TIMEOUT_MS = 5000
    const RETRY_TEST_TIMEOUT_MS = 15000

    afterEach(() => {
      mockAuthState.isAuthenticated = false
      act(() => useStore.setState({connections: []}))
    })

    /** @return {Promise<{loadSpy: object, getFileDownload: object}>} after CadView's first load attempt */
    async function loadDriveRoute() {
      const registry = require('../connections/registry')
      const getFileDownload = jest.fn().mockResolvedValue({blob: new Blob(['ifc'])})
      jest.spyOn(registry, 'getBrowser').mockReturnValue({getFileDownload})
      const loadSpy = jest.spyOn(Loader, 'load').mockImplementation(() => {
        throw new Error('stop after the call')
      })
      jest.spyOn(console, 'error').mockImplementation(() => {})
      const Sentry = require('@sentry/react')
      jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
      const {result} = renderHook(() => useStore((state) => state))
      await act(() => {
        // onViewer only starts once OPFS availability is known.
        result.current.setIsOpfsAvailable(false)
        result.current.setIsAuthResolved(true)
        useStore.setState({connections: [DRIVE_CONNECTION]})
        result.current.setModelPath(DRIVE_ROUTE)
      })
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(loadSpy).toHaveBeenCalled())
      return {loadSpy, getFileDownload}
    }

    it('signed out, never downloads through a Drive connection: it loads by API key', async () => {
      const {loadSpy, getFileDownload} = await loadDriveRoute()
      expect(getFileDownload).not.toHaveBeenCalled()
      expect(loadSpy.mock.calls[0][0].url).toBe(DRIVE_ROUTE.downloadUrl)
    })

    // Auth0 slower than onViewerInternal's grace: the first attempt reads as
    // signed out and goes by API key, which a restricted file refuses. Once
    // auth settles signed in, the load is retried through the connection
    // instead of staying failed until a reload (codex review on Share#1977).
    it('retries through the Drive connection when sign-in settles after the grace', async () => {
      const registry = require('../connections/registry')
      const getFileDownload = jest.fn().mockResolvedValue({blob: new Blob(['ifc'])})
      jest.spyOn(registry, 'getBrowser').mockReturnValue({getFileDownload})
      // The API-key download is still in flight when auth settles, which is
      // what drops the auth-state effect's own re-run (its onViewer finds a
      // load in flight): only loadModelWithAuthRetry can recover it.
      let refuseApiKeyDownload
      const apiKeyDownload = new Promise((resolve, reject) => {
        refuseApiKeyDownload = () => reject(new Error('restricted: the API key cannot read it'))
      })
      const loadSpy = jest.spyOn(Loader, 'load')
        .mockImplementationOnce(() => apiKeyDownload)
        .mockImplementation(() => {
          throw new Error('stop after the call')
        })
      jest.spyOn(console, 'error').mockImplementation(() => {})
      const Sentry = require('@sentry/react')
      jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
      const {result} = renderHook(() => useStore((state) => state))
      await act(() => {
        result.current.setIsOpfsAvailable(false)
        result.current.setIsAuthResolved(false)
        useStore.setState({connections: [DRIVE_CONNECTION]})
        result.current.setModelPath(DRIVE_ROUTE)
      })
      const ui = <ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>
      const {rerender} = render(ui)
      // The grace (AUTH_SETTLE_GRACE_MS, 2s) runs out unsettled.
      await waitFor(() => expect(loadSpy).toHaveBeenCalledTimes(1), {timeout: GRACE_WAIT_TIMEOUT_MS})
      expect(loadSpy.mock.calls[0][0].url).toBe(DRIVE_ROUTE.downloadUrl)
      expect(getFileDownload).not.toHaveBeenCalled()

      // Auth0 lands signed in, then BaseRoutes settles auth — in that order,
      // as in the app.
      mockAuthState.isAuthenticated = true
      rerender(ui)
      await act(() => result.current.setIsAuthResolved(true))
      await actAsyncFlush()
      await act(async () => {
        refuseApiKeyDownload()
        await apiKeyDownload.catch(() => {})
      })

      await waitFor(() => expect(getFileDownload).toHaveBeenCalledWith(DRIVE_CONNECTION, null, DRIVE_ROUTE.fileId))
      await waitFor(() => expect(loadSpy).toHaveBeenCalledTimes(2))
      expect(loadSpy.mock.calls[1][0].url).not.toBe(DRIVE_ROUTE.downloadUrl)
    }, RETRY_TEST_TIMEOUT_MS)

    it('signed in, downloads through the Drive connection', async () => {
      mockAuthState.isAuthenticated = true
      const {loadSpy, getFileDownload} = await loadDriveRoute()
      expect(getFileDownload).toHaveBeenCalledWith(DRIVE_CONNECTION, null, DRIVE_ROUTE.fileId)
      expect(loadSpy.mock.calls[0][0].url).not.toBe(DRIVE_ROUTE.downloadUrl)
    })

    // open-205 #2018: the blob URL a Drive download is loaded through pinned
    // the whole file for the life of the page, one more copy per load (a
    // theme toggle reloads the model). Released once `load` settles; this
    // load fails, which must release it too.
    it('releases the downloaded file\'s blob URL once the load settles', async () => {
      mockAuthState.isAuthenticated = true
      const {loadSpy} = await loadDriveRoute()
      const blobUrl = loadSpy.mock.calls[0][0].url
      expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
      await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith(blobUrl))
    })
  })

  it('tells the loader a hosted UUID-named file is not an upload route', async () => {
    const loadSpy = jest.spyOn(Loader, 'load').mockImplementation(() => {
      throw new Error('stop after the call')
    })
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const Sentry = require('@sentry/react')
    jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setModelPath({
      filepath: '12345678-1234-4abc-9def-123456789abc.ifc',
      isUploadedFile: false,
    }))
    render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    await actAsyncFlush()
    await waitFor(() => expect(loadSpy).toHaveBeenCalled())
    expect(loadSpy.mock.calls[0][0]).toEqual(expect.objectContaining({isUploadedRoute: false}))
  })

  // A model change that lands while another load is in flight is not a
  // duplicate to drop: the in-flight guard used to skip it, leaving the URL
  // on the new model while nothing loaded it. A no-OPFS local open reaches
  // this by navigating in-app instead of a page load (#1906, codex review on
  // #1957), so it is replayed once the in-flight load ends.
  it('loads a model the path changed to while another load was in flight', async () => {
    let failFirstLoad
    const loadSpy = jest.spyOn(Loader, 'load')
      .mockImplementationOnce(() => new Promise((resolve, reject) => {
        failFirstLoad = reject
      }))
      .mockImplementation(() => new Promise(() => {}))
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const Sentry = require('@sentry/react')
    jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setAlert(null))
    await act(() => result.current.setIsOpfsAvailable(false))
    await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
    render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    await actAsyncFlush()
    await waitFor(() => expect(loadSpy).toHaveBeenCalledTimes(1))

    // Mid-load, the user opens another model.
    await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
    await actAsyncFlush()
    expect(loadSpy).toHaveBeenCalledTimes(1)

    await act(() => failFirstLoad(new Error('first load ends')))
    await actAsyncFlush()
    await waitFor(() => expect(loadSpy).toHaveBeenCalledTimes(2))
    expect(String(loadSpy.mock.calls[1][0].url)).toContain('other.ifc')
    // The superseded load's failure is about a model the user left; its
    // alert must not sit over the replayed one, whose OK would navigate home.
    expect(result.current.alert).toBeNull()
  })

  // Round 2 of review on #2442: the replay above belongs to a mounted view.
  // A view unmounted while its first load was still unwinding (a cross-family
  // open remounts CadView) replayed its own model when that load ended,
  // through the page's session host, and closed the session the next view
  // had opened.
  it('replays nothing once it has unmounted, when the superseded load ends', async () => {
    let failFirstLoad
    const loadSpy = jest.spyOn(Loader, 'load')
      .mockImplementationOnce(() => new Promise((resolve, reject) => {
        failFirstLoad = reject
      }))
      .mockImplementation(() => new Promise(() => {}))
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const Sentry = require('@sentry/react')
    jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setAlert(null))
    await act(() => result.current.setIsOpfsAvailable(false))
    await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
    const {unmount} = render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    await actAsyncFlush()
    await waitFor(() => expect(loadSpy).toHaveBeenCalledTimes(1))
    await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
    await actAsyncFlush()

    unmount()
    await actAsyncFlush()
    await act(() => failFirstLoad(new Error('first load ends')))
    await actAsyncFlush()
    expect(loadSpy).toHaveBeenCalledTimes(1)
  })

  // Without OPFS a local file lives only in the memory of the page that
  // opened it (#1906). A /v/new/ route this page doesn't hold — a reload, or
  // the link opened elsewhere — says so instead of fetching a blob URL that
  // never existed here, and stays out of Sentry.
  it('explains a /v/new/ upload this page no longer holds, without loading or reporting it', async () => {
    resetInMemoryUploadsForTest()
    const loadSpy = jest.spyOn(Loader, 'load')
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const Sentry = require('@sentry/react')
    const captureExceptionSpy = jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setIsOpfsAvailable(false))
    await act(() => result.current.setModelPath({
      kind: 'file', isUploadedFile: true, filepath: '4be9c3dc-e138-47e9-962b-d0cf55cbbc26.ifc'}))
    render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix='/v/new'/></ShareMock>)
    await actAsyncFlush()
    await waitFor(() => expect(result.current.alert).toEqual(inMemoryUploadGoneAlert()))
    expect(loadSpy).not.toHaveBeenCalled()
    expect(captureExceptionSpy).not.toHaveBeenCalledWith(expect.any(InMemoryUploadGoneError))
  })

  it('loads a /v/new/ upload this page holds in memory', async () => {
    resetInMemoryUploadsForTest()
    const storageId = registerInMemoryUpload(new File([], 'box.ifc'), 'ifc')
    // Reaching the Loader is the point; what it does with the bytes is
    // Loader.inMemoryUpload.test.js's.
    const loadSpy = jest.spyOn(Loader, 'load').mockImplementation(() => new Promise(() => {}))
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setAlert(null))
    await act(() => result.current.setIsOpfsAvailable(false))
    await act(() => result.current.setModelPath({kind: 'file', isUploadedFile: true, filepath: storageId}))
    render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix='/v/new'/></ShareMock>)
    await actAsyncFlush()
    await waitFor(() => expect(loadSpy).toHaveBeenCalled())
    expect(loadSpy.mock.calls[0][0].url).toContain(storageId)
    expect(result.current.alert).toBeNull()
  })

  // The auth-state effect re-runs onViewer for the same route after a
  // refusal (isViewerLoaded stays false on failure). Each re-run is refused
  // again, but must not be counted again: the counts are the demand signal
  // (codex review of Share#1899).
  it('counts a refused model once, even when an auth change reloads it', async () => {
    const schemaErr = new UnsupportedSchemaError('IFC4X3_RC2')
    const loadSpy = jest.spyOn(Loader, 'load').mockImplementation(() => {
      throw schemaErr
    })
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const Sentry = require('@sentry/react')
    jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
    render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
    await actAsyncFlush()
    await waitFor(() => expect(result.current.alert?.type).toBe('unsupportedSchema'))
    const first = result.current.alert
    expect(first.repeat).toBe(false)
    const loadsBefore = loadSpy.mock.calls.length
    await act(() => result.current.setIsAuthResolved(!result.current.isAuthResolved))
    await actAsyncFlush()
    // The reload really happened, so the single count below is the dedupe
    // at work and not a reload that never ran.
    await waitFor(() => expect(loadSpy.mock.calls.length).toBeGreaterThan(loadsBefore))
    // Shown again, as a repeat: AlertDialog counts only the first.
    await waitFor(() => expect(result.current.alert).not.toBe(first))
    expect(result.current.alert).toEqual(expect.objectContaining({type: 'unsupportedSchema', repeat: true}))
  })


  // Share#1954: GA must see loads that fail and loads that display nothing,
  // not only the ones that succeed.
  describe('load outcome analytics (Share#1954)', () => {
    let loadSpy

    /** @return {Array<[string, object]>} [name, params] of every gtag event sent */
    function gaEvents() {
      return window.gtag.mock.calls.map(([, name, params]) => [name, params])
    }

    beforeEach(() => {
      window.gtag = jest.fn()
      // Each test is a fresh page: its first load is the page's first open.
      resetModelOpenReportForTest()
      // '../Filetype' is automocked for this whole file, which leaves
      // supportedTypes empty; load_failed's content_type is allowlisted
      // against it, so seed the one format these tests load.
      Filetype.supportedTypes.push('ifc')
      jest.spyOn(console, 'error').mockImplementation(() => {})
      const Sentry = require('@sentry/react')
      jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
    })

    afterEach(() => {
      delete window.gtag
      Filetype.supportedTypes.splice(0)
      // Each test spies Loader.load differently; a spy left over would feed
      // the next test the previous one's failure. Only this one is restored:
      // restoreAllMocks would also reset the file-level jest.fn() doubles.
      loadSpy?.mockRestore()
      loadSpy = undefined
    })

    it('sends exactly one load_failed, with closed-set params and no free text', async () => {
      loadSpy = jest.spyOn(Loader, 'load').mockImplementation(() => {
        throw new Error('OpenModel returned -1 for /private/secret-house.ifc')
      })
      const setTag = jest.spyOn(require('@sentry/react'), 'setTag')
      const {result} = renderHook(() => useStore((state) => state))
      await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(result.current.alert).not.toBeNull())
      const failures = gaEvents().filter(([name]) => name === 'load_failed')
      expect(failures).toEqual([['load_failed', {
        content_type: 'ifc',
        size_bucket: 'unknown',
        reason_class: 'parse',
        last_phase: 'none',
        open_kind: 'page',
      }]])
      expect(JSON.stringify(failures)).not.toContain('secret')
      expect(gaEvents().filter(([name]) => name === 'real_model_open')).toHaveLength(0)
      // The failure's Sentry capture carries the open's kind and the page's
      // nav mode as scope tags, set before the load ran.
      expect(setTag).toHaveBeenCalledWith('model_open', 'page')
      expect(setTag).toHaveBeenCalledWith('model_nav', 'in-app')
      setTag.mockRestore()
    })

    // The success half (real_model_open's load_outcome and timings) cannot
    // run here: this file's ShareViewer double shares one ThreeContext across
    // tests and the first unmount disposes it, so loadModel never gets past
    // `viewer.context.getScene()`. That half is pinned by
    // loadAnalytics.test.js (the param assembly), loadProgress.test.js (the
    // reporter) and realModelOpen.spec.ts (the real pipeline in a browser).

    // The auth-state effect re-runs onViewer for the same route after a
    // failure (isViewerLoaded stays false). One user open is one failure.
    it('sends one load_failed for a model, even when an auth change reloads it', async () => {
      loadSpy = jest.spyOn(Loader, 'load').mockImplementation(() => {
        throw new Error('OpenModel returned -1')
      })
      const {result} = renderHook(() => useStore((state) => state))
      await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(gaEvents().filter(([name]) => name === 'load_failed')).toHaveLength(1))
      const loadsBefore = loadSpy.mock.calls.length
      await act(() => result.current.setIsAuthResolved(!result.current.isAuthResolved))
      await actAsyncFlush()
      // The reload really happened, so the single event below is the dedupe
      // at work and not a reload that never ran.
      await waitFor(() => expect(loadSpy.mock.calls.length).toBeGreaterThan(loadsBefore))
      expect(gaEvents().filter(([name]) => name === 'load_failed')).toHaveLength(1)
    })


    it('sends load_failed again for a different model', async () => {
      loadSpy = jest.spyOn(Loader, 'load').mockImplementation(() => {
        throw new Error('OpenModel returned -1')
      })
      const {result} = renderHook(() => useStore((state) => state))
      await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(gaEvents().filter(([name]) => name === 'load_failed')).toHaveLength(1))
      await act(() => result.current.setModelPath({filepath: `/other.ifc`}))
      await actAsyncFlush()
      await waitFor(() => expect(gaEvents().filter(([name]) => name === 'load_failed')).toHaveLength(2))
      // The second failure is of a model switched to in this document, which
      // is what tells a regression of the in-app switch from a bad model
      // (utils/reportModelOpen.js, open-205 step F).
      expect(gaEvents().filter(([name]) => name === 'load_failed').map(([, params]) => params.open_kind))
        .toEqual(['page', 'in_app'])
    })

    // A fails, a model that reports nothing opens (the demo is excluded from
    // load_failed), A fails again: that is a second open of A. Without the
    // reset on a model change, A's key was still held and the event dropped.
    it('sends load_failed again when a model is reopened after another one', async () => {
      loadSpy = jest.spyOn(Loader, 'load').mockImplementation(() => {
        throw new Error('OpenModel returned -1')
      })
      const {result} = renderHook(() => useStore((state) => state))
      await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(gaEvents().filter(([name]) => name === 'load_failed')).toHaveLength(1))
      const loadsBeforeDemo = loadSpy.mock.calls.length
      await act(() => result.current.setModelPath({kind: 'file', isUploadedFile: false, filepath: 'index.ifc'}))
      await actAsyncFlush()
      await waitFor(() => expect(loadSpy.mock.calls.length).toBeGreaterThan(loadsBeforeDemo))
      expect(gaEvents().filter(([name]) => name === 'load_failed')).toHaveLength(1)
      const loadsBeforeA = loadSpy.mock.calls.length
      await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
      await actAsyncFlush()
      await waitFor(() => expect(loadSpy.mock.calls.length).toBeGreaterThan(loadsBeforeA))
      await waitFor(() => expect(gaEvents().filter(([name]) => name === 'load_failed')).toHaveLength(2))
    })

    it('classifies a refused schema as unsupported_schema', async () => {
      loadSpy = jest.spyOn(Loader, 'load').mockImplementation(() => {
        throw new UnsupportedSchemaError('IFC4X3_RC2')
      })
      const Sentry = require('@sentry/react')
      jest.spyOn(Sentry, 'captureMessage').mockImplementation(() => {})
      const {result} = renderHook(() => useStore((state) => state))
      await act(() => result.current.setModelPath({filepath: `/index.ifc`}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(result.current.alert?.type).toBe('unsupportedSchema'))
      expect(gaEvents().find(([name]) => name === 'load_failed')[1].reason_class)
        .toBe('unsupported_schema')
    })

    it('does not report a failure to load the bundled demo model', async () => {
      loadSpy = jest.spyOn(Loader, 'load').mockImplementation(() => {
        throw new Error('OpenModel returned -1')
      })
      const {result} = renderHook(() => useStore((state) => state))
      await act(() => result.current.setModelPath({kind: 'file', isUploadedFile: false, filepath: 'index.ifc'}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(result.current.alert).not.toBeNull())
      expect(gaEvents().filter(([name]) => name === 'load_failed')).toHaveLength(0)
    })

    it('does not borrow the previous load\'s phase for a failure before any load began', async () => {
      resetInMemoryUploadsForTest()
      const {result} = renderHook(() => useStore((state) => state))
      await act(() => result.current.setIsOpfsAvailable(false))
      await act(() => result.current.setModelPath({
        kind: 'file', isUploadedFile: true, filepath: '4be9c3dc-e138-47e9-962b-d0cf55cbbc26.ifc'}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix='/v/new'/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(result.current.alert).toEqual(inMemoryUploadGoneAlert()))
      // Thrown before this attempt's reporter began: no phase, no
      // size and no format, whatever an earlier test's reporter left behind.
      expect(gaEvents().filter(([name]) => name === 'load_failed')).toEqual([['load_failed', {
        content_type: 'unknown',
        size_bucket: 'unknown',
        reason_class: 'other',
        last_phase: 'none',
        open_kind: 'page',
      }]])
    })
  })

  // State that belongs to one model must not outlive it in a CadView that
  // stays mounted across a model switch. Latent while opening a model reloads
  // the page; reachable once it doesn't (open-205, #2021).
  describe('after switching away from a model that loaded (open-205)', () => {
    let getHarness
    let loadSpy
    let cameraControlsSpy

    beforeEach(() => {
      getHarness = require('../../__mocks__/shareViewerTestHarness').__getShareViewerMockSingleton
      jest.spyOn(console, 'error').mockImplementation(() => {})
      const Sentry = require('@sentry/react')
      jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
      // A's load can finish on a viewer the mount has already disposed (a
      // pre-existing race, open-205 #2019), whose context then hands back no
      // camera controls, and the tail of onViewerInternal throws. Sidestep
      // it: these tests are about what happens after A has loaded.
      cameraControlsSpy = jest.spyOn(ThreeContext.prototype, 'getCameraControls')
        .mockImplementation(() => getHarness().IFC.context.ifcCamera.cameraControls)
      // Earlier tests in this file leave auth state behind, which re-runs a
      // load on its own and muddies the counts below.
      useStore.setState({
        alert: null, isAuthResolved: false, isModelReady: false,
        expandedElements: [], selectedElements: [], selectedAnchorIds: [], selectedOccurrencePath: null,
      })
    })

    afterEach(() => {
      cameraControlsSpy.mockRestore()
      loadSpy?.mockRestore()
      loadSpy = undefined
    })

    /**
     * Mount CadView on A (`/index.ifc`, the harness's a → b → c tree), let it
     * load, then switch to B (`/other.ifc`), whose loads run `laterLoad`.
     *
     * @param {object} result renderHook result over the whole store
     * @param {Function} laterLoad Loader.load implementation for B
     * @param {Function} [beforeSwitch] Awaited once A is ready, before the switch
     */
    async function loadAThenSwitchToB(result, laterLoad, beforeSwitch) {
      loadSpy = jest.spyOn(Loader, 'load')
        .mockImplementationOnce(() => Promise.resolve(getHarness()._loadedModel))
        .mockImplementation(laterLoad)
      await act(() => result.current.setIsOpfsAvailable(false))
      await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(result.current.isModelReady).toBe(true))
      await beforeSwitch?.()
      await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
      await actAsyncFlush()
    }

    /**
     * Like loadAThenSwitchToB, but the switch lands while A is still in its
     * post-parse tail (onModel awaiting the spatial structure), and A then
     * runs to the end anyway: nothing cancels a superseded load (#2019). B
     * replays once A ends and fails.
     *
     * @param {object} result renderHook result over the whole store
     */
    async function supersedeAWithB(result) {
      let releaseTree
      getHarness()._loadedModel.ifcManager.getSpatialStructure.mockImplementationOnce(
        () => new Promise((resolve) => {
          releaseTree = () => resolve(makeTestTree())
        }))
      loadSpy = jest.spyOn(Loader, 'load')
        .mockImplementationOnce(() => Promise.resolve(getHarness()._loadedModel))
        .mockImplementation(() => {
          throw new Error('OpenModel returned -1')
        })
      await act(() => result.current.setIsOpfsAvailable(false))
      await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(releaseTree).toBeDefined())
      await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
      await actAsyncFlush()
      await act(() => releaseTree())
      await actAsyncFlush()
      await waitFor(() => expect(String(loadSpy.mock.calls.at(-1)[0].url)).toContain('other.ifc'))
      await waitFor(() => expect(result.current.alert).not.toBeNull())
    }

    // codex review on #2026: the superseded A marked itself loaded after the
    // switch cleared the flag, which silenced B's retry all over again. A
    // superseded load no longer writes the flag (onViewerInternal's
    // isLoadSuperseded).
    it('retries the new model on an auth change when the old load ran on past the switch', async () => {
      const {result} = renderHook(() => useStore((state) => state))
      await supersedeAWithB(result)
      const loadsBefore = loadSpy.mock.calls.length
      await act(() => result.current.setIsAuthResolved(!result.current.isAuthResolved))
      await actAsyncFlush()
      await waitFor(() => expect(loadSpy.mock.calls.length).toBeGreaterThan(loadsBefore))
      expect(String(loadSpy.mock.calls.at(-1)[0].url)).toContain('other.ifc')
    })

    // codex review on #2026: the superseded A refilled the element table with
    // its tree after the switch cleared it. A superseded load no longer fills
    // it.
    it('no longer resolves the old model\'s element ids when the old load ran on past the switch', async () => {
      const {result} = renderHook(() => useStore((state) => state))
      await supersedeAWithB(result)
      const leafOfA = makeTestTree().children[0].children[0].expressID
      await act(() => result.current.setExpandedElements([]))
      await act(() => result.current.setSelectedElements([`${leafOfA}`]))
      await actAsyncFlush()
      await waitFor(() => expect(result.current.selectedElement).toBeTruthy())
      await actAsyncFlush()
      expect(result.current.expandedElements).toEqual([])
    })

    // codex review on #2026, round 3: A → B → A while the first A is held
    // in onModel. Back on A, the identity guard counts that first load as
    // current, so it marks itself loaded (for a viewer since disposed), and
    // the replay of A must not start with the flag already set: if the replay
    // fails, an auth change has to retry it.
    it('retries the model the user returned to when the replay of its load fails', async () => {
      const {result} = renderHook(() => useStore((state) => state))
      let releaseTree
      getHarness()._loadedModel.ifcManager.getSpatialStructure.mockImplementationOnce(
        () => new Promise((resolve) => {
          releaseTree = () => resolve(makeTestTree())
        }))
      // The first A loads; everything after it (the replay of A) fails.
      loadSpy = jest.spyOn(Loader, 'load')
        .mockImplementationOnce(() => Promise.resolve(getHarness()._loadedModel))
        .mockImplementation(() => {
          throw new Error('OpenModel returned -1')
        })
      await act(() => result.current.setIsOpfsAvailable(false))
      await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(releaseTree).toBeDefined())
      await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
      await actAsyncFlush()
      await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
      await actAsyncFlush()
      await act(() => releaseTree())
      await actAsyncFlush()
      // The replay is of A (the model shown), and it failed.
      await waitFor(() => expect(loadSpy).toHaveBeenCalledTimes(2))
      expect(String(loadSpy.mock.calls[1][0].url)).toContain('index.ifc')
      await waitFor(() => expect(result.current.alert).not.toBeNull())

      await act(() => result.current.setIsAuthResolved(!result.current.isAuthResolved))
      await actAsyncFlush()
      await waitFor(() => expect(loadSpy).toHaveBeenCalledTimes(3))
      expect(String(loadSpy.mock.calls[2][0].url)).toContain('index.ifc')
    })

    // #2014 follow-up (codex review on #2026): the reset on a model change
    // runs after the location already shows the destination, so the `cp:`
    // term there is the new model's for CutPlaneMenu to restore. The old
    // planes still leave the store.
    it('keeps the destination\'s cut-plane hash term while clearing the old planes', async () => {
      const {result} = renderHook(() => useStore((state) => state))
      try {
        await loadAThenSwitchToB(result, () => new Promise(() => {}), async () => {
          await act(() => result.current.setCutPlaneDirections([{direction: 'y', offset: 0}]))
          window.location.hash = `#${HASH_PREFIX_CUT_PLANE}:x=1`
        })
        expect(result.current.cutPlanes).toEqual([])
        expect(window.location.hash).toBe(`#${HASH_PREFIX_CUT_PLANE}:x=1`)
      } finally {
        window.location.hash = ''
      }
    })

    // #2015: `isViewerLoaded` gates the auth/OPFS retry effect. Set by A's
    // success and never cleared, it silenced that effect for every later
    // model, so a B whose first attempt failed (e.g. a private GitHub file
    // tried before auth settled) was never retried.
    it('retries the new model on an auth change', async () => {
      const {result} = renderHook(() => useStore((state) => state))
      await loadAThenSwitchToB(result, () => {
        throw new Error('OpenModel returned -1')
      })
      await waitFor(() => expect(result.current.alert).not.toBeNull())
      const loadsBefore = loadSpy.mock.calls.length
      await act(() => result.current.setIsAuthResolved(!result.current.isAuthResolved))
      await actAsyncFlush()
      await waitFor(() => expect(loadSpy.mock.calls.length).toBeGreaterThan(loadsBefore))
      expect(String(loadSpy.mock.calls.at(-1)[0].url)).toContain('other.ifc')
    })

    // #2016: the element lookup table is per model. Never cleared, A's ids
    // still resolved while B loaded, so selecting one opened A's ancestors in
    // the NavTree (and A's whole tree stayed reachable).
    it('no longer resolves the old model\'s element ids', async () => {
      const {result} = renderHook(() => useStore((state) => state))
      // B never finishes, so nothing of B's refills the table.
      await loadAThenSwitchToB(result, () => new Promise(() => {}))
      const leafOfA = makeTestTree().children[0].children[0].expressID
      await act(() => result.current.setExpandedElements([]))
      await act(() => result.current.setSelectedElements([`${leafOfA}`]))
      await actAsyncFlush()
      // The selection effect has run to the end: it sets the properties and
      // then the NavTree expansion.
      await waitFor(() => expect(result.current.selectedElement).toBeTruthy())
      await actAsyncFlush()
      expect(result.current.expandedElements).toEqual([])
    })
  })


  // open-205 #2011 step A: under the in-app switch (on by default since step
  // F) the load is owned by the CadView run that started it, and leaving the
  // model aborts it, instead of queuing the next model behind it. With the
  // kill switch (`?feature=disableSpaModelNav`) the queue stays.
  describe('a switch while the model is still loading (open-205 #2011 step A)', () => {
    let getHarness
    let loadSpy
    let cameraControlsSpy
    let captureException

    beforeEach(() => {
      getHarness = require('../../__mocks__/shareViewerTestHarness').__getShareViewerMockSingleton
      jest.spyOn(console, 'error').mockImplementation(() => {})
      captureException = jest.spyOn(require('@sentry/react'), 'captureException').mockImplementation(() => {})
      // As in the describe above: a load that finishes on a disposed viewer
      // hands back no camera controls.
      cameraControlsSpy = jest.spyOn(ThreeContext.prototype, 'getCameraControls')
        .mockImplementation(() => getHarness().IFC.context.ifcCamera.cameraControls)
      // `viewer: null` as on a fresh page: an earlier test's viewer, left in
      // the store, lets the auth-state effect start a load into it before
      // this mount builds its own, which under the switch is (rightly) aborted
      // and reloaded, and would muddy the load counts below.
      useStore.setState({
        alert: null, isAuthResolved: false, isModelReady: false, viewer: null,
        expandedElements: [], selectedElements: [], selectedAnchorIds: [], selectedOccurrencePath: null,
      })
    })

    afterEach(() => {
      cameraControlsSpy.mockRestore()
      loadSpy?.mockRestore()
      loadSpy = undefined
      window.history.replaceState(null, '', '/?feature=disableEngineWorker')
    })

    /**
     * A Loader.load that never finishes on its own, and rejects as the real
     * one does once its signal aborts. `calls` records each call's path and
     * signal.
     *
     * @return {object} `{impl, calls}`, each call as `{path, signal}`
     */
    function hangingLoad() {
      const calls = []
      const impl = (source, ctx) => {
        calls.push({path: String(source.url), signal: ctx.signal})
        return new Promise((resolve, reject) => {
          ctx.signal?.addEventListener('abort', () => reject(new LoadAbortedError()))
        })
      }
      return {impl, calls}
    }

    /**
     * Nothing of A (the harness's loaded model, `/index.ifc`) in the store
     * or the open's analytics while B loads: #2019's "A → B mid-load"
     * acceptance.
     *
     * @param {object} result renderHook result over the whole store
     */
    function expectNothingOfA(result) {
      const state = result.current
      expect(state.model).toBeNull()
      expect(state.indexedModel).toBeNull()
      expect(state.rootElement).toBeNull()
      expect(state.elementTypesMap).toEqual([])
      expect(state.isModelReady).toBe(false)
      expect(state.loadedFileInfo).toBeNull()
      expect(state.isFirstMeshShown).toBe(false)
      expect(state.alert).toBeNull()
      expect(captureException).not.toHaveBeenCalled()
      const events = window.gtag.mock.calls.map(([, name]) => name)
      expect(events).not.toContain('real_model_open')
      expect(events).not.toContain('load_failed')
    }

    it('aborts the load in flight and starts the next model at once, reporting nothing', async () => {
      window.gtag = jest.fn()
      resetModelOpenReportForTest()
      const {result} = renderHook(() => useStore((state) => state))
      const {impl, calls} = hangingLoad()
      loadSpy = jest.spyOn(Loader, 'load').mockImplementation(impl)
      await act(() => result.current.setIsOpfsAvailable(false))
      await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(calls.length).toBe(1))
      const signalOfA = calls[0].signal
      expect(signalOfA.aborted).toBe(false)

      await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
      await actAsyncFlush()

      expect(signalOfA.aborted, 'leaving A aborts its load').toBe(true)
      // B did not wait for A's load, which never ends on its own.
      await waitFor(() => expect(calls.length).toBe(2))
      expect(calls[1].path).toContain('other.ifc')
      expect(calls[1].signal).not.toBe(signalOfA)
      expect(calls[1].signal.aborted).toBe(false)
      expect(result.current.alert).toBeNull()
      expect(captureException).not.toHaveBeenCalled()
      // Counted in GA only, with the kind of the open it gave up: the page's
      // first (utils/reportModelOpen.js).
      const aborted = window.gtag.mock.calls.filter(([, name]) => name === 'model_load_aborted')
      expect(aborted.map(([, , params]) => params.open_kind)).toEqual(['page'])
      delete window.gtag
    })

    // An in-app open across route families (`/v/p` → `/v/g` or `/v/u`)
    // remounts CadView; the instance left must not go on loading into the
    // viewer the next one disposes.
    it('aborts its load when it unmounts', async () => {
      const {result} = renderHook(() => useStore((state) => state))
      const {impl, calls} = hangingLoad()
      loadSpy = jest.spyOn(Loader, 'load').mockImplementation(impl)
      await act(() => result.current.setIsOpfsAvailable(false))
      await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
      // Under StrictMode, as index.jsx mounts the app: its double effect run
      // is no unmount. (Not a pin of the microtask in the cleanup: no load has
      // started yet when StrictMode re-runs the mount effects here.)
      const {unmount} = render(
        <React.StrictMode><ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock></React.StrictMode>)
      await actAsyncFlush()
      await waitFor(() => expect(calls.length).toBeGreaterThan(0))
      const signal = calls[calls.length - 1].signal
      expect(signal.aborted).toBe(false)

      unmount()
      await actAsyncFlush()
      expect(signal.aborted, 'an unmounted CadView gives its load up').toBe(true)
    })

    // codex on #2247: an in-app open across route families (`/v/u`, `/v/g`
    // and `/v/p`) remounts CadView, and each CadView has its own load queue,
    // so the left load can still be unwinding after the next one has begun
    // (a mesh parse can't be stopped). Its teardown must not take down the
    // next load's overlay, snackbar or load report, nor write its late
    // progress into that report.
    it('keeps the next load\'s overlay and report when the left one unwinds after a remount', async () => {
      const {result} = renderHook(() => useStore((state) => state))
      let finishA
      let progressOfA
      const calls = []
      // Each load's own reporter, as CadView hands it to the Loader (open-t200
      // slice R).
      const reports = []
      loadSpy = jest.spyOn(Loader, 'load').mockImplementation((source, ctx) => {
        calls.push(String(source.url))
        reports.push(ctx.report)
        // What the loader reports progress through (Loader.js#load).
        const onProgress = (progress) => ctx.report.progress(progress)
        if (calls.length === 1) {
          progressOfA = onProgress
          return new Promise((resolve) => {
            finishA = () => resolve(getHarness()._loadedModel)
          })
        }
        onProgress('Parsing B')
        return new Promise(() => {})
      })
      await act(() => result.current.setIsOpfsAvailable(false))
      await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
      const first = render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(calls.length).toBe(1))
      first.unmount()
      await actAsyncFlush()

      await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(calls.length).toBe(2))
      await waitFor(() => expect(result.current.isModelLoading).toBe(true))
      const [reportOfA, reportOfB] = reports
      const snackOfB = result.current.snackMessage
      expect(snackOfB).toContain('other.ifc')

      // A's work finishes now, after B has begun: its late progress, then the
      // load's own end, finally and abort teardown.
      await act(() => progressOfA('Parsing A late'))
      await act(() => finishA())
      await actAsyncFlush()

      expect(reportOfA, 'each load reports into its own').not.toBe(reportOfB)
      expect(reportOfB.lines.join('\n')).not.toContain('Parsing A late')
      expect(reportOfB.ended, 'and still reporting').toBe(false)
      expect(result.current.isModelLoading, 'B\'s overlay stays up').toBe(true)
      expect(result.current.snackMessage).toBe(snackOfB)
      expect(result.current.loadResult).toBeNull()
      const report = JSON.stringify([result.current.loadReportLines, result.current.currentLoadLine])
      expect(report).not.toContain('Parsing A late')
    })

    it('clears the left model from the store when the switch starts', async () => {
      const {result} = renderHook(() => useStore((state) => state))
      const {impl, calls} = hangingLoad()
      loadSpy = jest.spyOn(Loader, 'load')
        .mockImplementationOnce(() => Promise.resolve(getHarness()._loadedModel))
        .mockImplementation(impl)
      await act(() => result.current.setIsOpfsAvailable(false))
      await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(result.current.isModelReady).toBe(true))
      expect(result.current.model).toBe(getHarness()._loadedModel)
      expect(result.current.rootElement).not.toBeNull()
      // The user opened part of A's tree.
      await act(() => {
        result.current.setExpandedElements(['89', '90'])
        result.current.setExpandedTypes(['IFCWALL'])
      })

      await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
      await actAsyncFlush()

      // B is loading, and nothing of A is left in the store meanwhile.
      await waitFor(() => expect(calls.length).toBe(1))
      expect(result.current.model).toBeNull()
      expect(result.current.isModelReady).toBe(false)
      expect(result.current.rootElement).toBeNull()
      expect(result.current.loadedFileInfo).toBeNull()
      // A's expansion is A's ids: B's tree starts closed, as on a page load.
      expect(result.current.expandedElements).toEqual([])
      expect(result.current.expandedTypes).toEqual([])
    })

    // With a viewer per theme change, the kill switch's path since open-t200
    // slice 2e; by default the theme is set in place (slice 2c, below).
    it('reloads the same model into a viewer re-created mid-load (a theme change, disableSingleViewer)', async () => {
      window.history.replaceState(null, '', '/?feature=disableEngineWorker,disableSingleViewer')
      const {result} = renderHook(() => useStore((state) => state))
      const {impl, calls} = hangingLoad()
      loadSpy = jest.spyOn(Loader, 'load').mockImplementation(impl)
      await act(() => result.current.setIsOpfsAvailable(false))
      await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
      let theme = null
      const ThemeHandle = () => {
        theme = useTheme()
        return null
      }
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/><ThemeHandle/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(calls.length).toBe(1))

      // A theme change re-creates the viewer for the same model, through
      // onModelPath's initViewerCb.
      await act(() => theme.setTheme(theme.palette.mode === 'dark' ? Themes.Day : Themes.Night))
      await actAsyncFlush()

      // setTheme persists the choice; later tests must mount under the
      // default theme, not this one.
      Cookies.remove('preferences.theme')
      expect(calls[0].signal.aborted).toBe(true)
      await waitFor(() => expect(calls.length).toBe(2))
      expect(calls[1].path).toContain('index.ifc')
      expect(result.current.alert).toBeNull()
    })

    // layering.md §7 "2b": a viewer frees only its own things, so the binder
    // takes the session's root out of the viewer before it is rebuilt
    // (initViewerCb), and shows the same root in the new one at the reload's
    // start. Unbound after the rebuild, the old viewer would detach the root
    // itself on its dispose, and the test below would see the second
    // initViewer come first.
    it('a theme change takes the session\'s root out of the old viewer first, then shows it in the new one ' +
      '(disableSingleViewer)', async () => {
      window.history.replaceState(null, '', '/?feature=disableEngineWorker,disableSingleViewer')
      const {result} = renderHook(() => useStore((state) => state))
      const {impl, calls} = hangingLoad()
      loadSpy = jest.spyOn(Loader, 'load').mockImplementation(impl)
      const initViewer = jest.spyOn(viewerModule, 'initViewer')
      const attach = jest.spyOn(ShareViewer.prototype, 'attach')
      const detach = jest.spyOn(ShareViewer.prototype, 'detach')
      try {
        await act(() => result.current.setIsOpfsAvailable(false))
        await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
        let theme = null
        const ThemeHandle = () => {
          theme = useTheme()
          return null
        }
        render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/><ThemeHandle/></ShareMock>)
        await actAsyncFlush()
        await waitFor(() => expect(calls.length).toBe(1))
        const root = attach.mock.calls[0][0]
        const firstViewer = attach.mock.instances[0]

        await act(() => theme.setTheme(theme.palette.mode === 'dark' ? Themes.Day : Themes.Night))
        await actAsyncFlush()
        Cookies.remove('preferences.theme')
        await waitFor(() => expect(calls.length).toBe(2))

        const rebuiltAt = initViewer.mock.invocationCallOrder[1]
        const detachedAt = detach.mock.calls.findIndex(([r], i) =>
          r === root && detach.mock.instances[i] === firstViewer && detach.mock.results[i].value !== null)
        expect(detachedAt).toBeGreaterThanOrEqual(0)
        expect(detach.mock.invocationCallOrder[detachedAt]).toBeLessThan(rebuiltAt)
        const reattachedAt = attach.mock.calls.findIndex(([r], i) => r === root && attach.mock.instances[i] !== firstViewer)
        expect(reattachedAt).toBeGreaterThan(0)
        expect(attach.mock.invocationCallOrder[reattachedAt]).toBeGreaterThan(rebuiltAt)
      } finally {
        initViewer.mockRestore()
        attach.mockRestore()
        detach.mockRestore()
      }
    })

    // open-t200 slice 2c (layering.md §7 "2c–2e", engine-worker.md §5.2a):
    // with one viewer for the page a theme change sets the theme's colours on
    // the live viewer (Containers/viewerTheme.js#applyThemeInPlace). No viewer
    // is built, and the load in flight goes on into it with its root shown:
    // under the in-app switch it is not aborted and reloaded, and with the
    // switch's kill switch it is not left streaming into a disposed viewer
    // (the `placeModelInScene` failure that path has with a viewer per open).
    describe('a theme change with one viewer for the page (slice 2c, on by default since 2e)', () => {
      /**
       * Mount CadView on /index.ifc with `features`, a load that finishes
       * when told to, and a handle on the theme.
       *
       * @param {string} features
       * @return {Promise<object>} `{result, calls, finish, getTheme}`
       */
      async function mountMidLoad(features) {
        window.history.replaceState(null, '', `/?feature=${['disableEngineWorker', features].filter(Boolean).join(',')}`)
        const {result} = renderHook(() => useStore((state) => state))
        const calls = []
        let finish = null
        loadSpy = jest.spyOn(Loader, 'load').mockImplementation((source, ctx) => {
          const signal = ctx.signal
          calls.push({path: String(source.url), signal})
          return new Promise((resolve, reject) => {
            finish = () => resolve(getHarness()._loadedModel)
            signal?.addEventListener('abort', () => reject(new LoadAbortedError()))
          })
        })
        await act(() => result.current.setIsOpfsAvailable(false))
        await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
        let theme = null
        const ThemeHandle = () => {
          theme = useTheme()
          return null
        }
        render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/><ThemeHandle/></ShareMock>)
        await actAsyncFlush()
        await waitFor(() => expect(calls.length).toBe(1))
        return {result, calls, finish: () => finish(), getTheme: () => theme}
      }

      /**
       * Flip day ↔ night, and forget the persisted choice so later tests
       * mount under the default theme.
       *
       * @param {object} theme
       */
      async function flipTheme(theme) {
        await act(() => theme.setTheme(theme.palette.mode === 'dark' ? Themes.Day : Themes.Night))
        await actAsyncFlush()
        Cookies.remove('preferences.theme')
      }

      for (const features of ['', 'disableSpaModelNav']) {
        it(`sets the new theme's colours on the same viewer mid-load, and the load finishes into it (${features || 'default'})`,
          async () => {
            const {result, calls, finish, getTheme} = await mountMidLoad(features)
            const shownViewer = result.current.viewer
            const before = getTheme().palette.primary.sceneBackground
            const initViewer = jest.spyOn(viewerModule, 'initViewer')
            const setBackground = jest.spyOn(shownViewer, 'setBackground')
            const setHighlightColor = jest.spyOn(shownViewer, 'setHighlightColor')
            const applyLook = jest.spyOn(shownViewer, 'applyLook')
            const detach = jest.spyOn(ShareViewer.prototype, 'detach')
            try {
              await flipTheme(getTheme())
              const after = getTheme().palette.primary.sceneBackground
              expect(after, 'the theme changed').not.toBe(before)
              expect(setBackground).toHaveBeenCalledWith(after)
              expect(setHighlightColor).toHaveBeenCalledWith(getTheme().palette.primary.sceneHighlight)
              expect(initViewer, 'no viewer is built').not.toHaveBeenCalled()
              expect(applyLook, 'the look is kept, not re-applied').not.toHaveBeenCalled()
              expect(result.current.viewer).toBe(shownViewer)
              expect(detach, 'the root stays shown').not.toHaveBeenCalled()
              expect(calls[0].signal?.aborted ?? false, 'the load goes on').toBe(false)

              await act(() => finish())
              await actAsyncFlush()
              await waitFor(() => expect(result.current.isModelReady).toBe(true))
              expect(calls.length, 'and the model is not loaded again').toBe(1)
              expect(result.current.alert).toBeNull()
            } finally {
              initViewer.mockRestore()
              detach.mockRestore()
            }
          })
      }

      it('rebuilds the viewer and reloads the model, as before 2c, under ?feature=disableSingleViewer',
        async () => {
          const {result, calls, getTheme} = await mountMidLoad('disableSingleViewer')
          const shownViewer = result.current.viewer
          const setBackground = jest.spyOn(shownViewer, 'setBackground')
          const initViewer = jest.spyOn(viewerModule, 'initViewer')
          try {
            await flipTheme(getTheme())
            expect(initViewer).toHaveBeenCalledTimes(1)
            expect(setBackground).not.toHaveBeenCalled()
            expect(calls[0].signal.aborted).toBe(true)
            await waitFor(() => expect(calls.length).toBe(2))
            expect(result.current.viewer).not.toBe(shownViewer)
          } finally {
            initViewer.mockRestore()
          }
        })
    })

    // open-t200 slice 2d (layering.md §7 "2c–2e", engine-worker.md §5.2a):
    // with one viewer for the page a switch detaches and closes the model
    // left and loads the next one into the same viewer.
    describe('a switch with one viewer for the page (slice 2d, on by default since 2e)', () => {
      let setTag
      beforeEach(() => {
        setTag = jest.spyOn(require('@sentry/react'), 'setTag')
      })
      afterEach(() => setTag.mockRestore())

      /**
       * Show /index.ifc, then switch to /other.ifc, with `features`.
       *
       * @param {string} features
       * @return {Promise<object>} `{result, calls, firstViewer, initViewer, detach}`
       */
      async function switchModels(features) {
        window.history.replaceState(null, '', `/?feature=disableEngineWorker${features}`)
        const {result} = renderHook(() => useStore((state) => state))
        const calls = []
        loadSpy = jest.spyOn(Loader, 'load').mockImplementation((source) => {
          calls.push(String(source.url))
          return Promise.resolve(getHarness()._loadedModel)
        })
        await act(() => result.current.setIsOpfsAvailable(false))
        await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
        render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
        await actAsyncFlush()
        await waitFor(() => expect(result.current.isModelReady).toBe(true))
        const firstViewer = result.current.viewer
        const initViewer = jest.spyOn(viewerModule, 'initViewer')
        const detach = jest.spyOn(ShareViewer.prototype, 'detach')
        await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
        await actAsyncFlush()
        await waitFor(() => expect(calls.length).toBe(2))
        return {result, calls, firstViewer, initViewer, detach}
      }

      /** @return {string[]} the `model_viewer` tags the loads set, in order */
      const viewerTags = () => setTag.mock.calls.filter(([name]) => name === 'model_viewer').map(([, value]) => value)

      it('keeps the viewer, takes the model left out of it, and loads the next one into it', async () => {
        const {result, calls, firstViewer, initViewer, detach} = await switchModels('')
        try {
          expect(calls[1]).toContain('other.ifc')
          expect(initViewer, 'no viewer is built').not.toHaveBeenCalled()
          expect(result.current.viewer).toBe(firstViewer)
          expect(detach.mock.calls.some(([root], i) => root && detach.mock.instances[i] === firstViewer &&
            detach.mock.results[i].value !== null), 'the left model\'s root is detached').toBe(true)
          await waitFor(() => expect(result.current.isModelReady).toBe(true))
          // Sentry's tag on each load (utils/reportModelOpen.js, slice 2e):
          // the first open's viewer was built for it, the next is kept.
          expect(viewerTags(), 'model_viewer per load').toEqual(['built', 'kept'])
        } finally {
          initViewer.mockRestore()
          detach.mockRestore()
        }
      })

      it('builds a viewer per open, as before 2d, under ?feature=disableSingleViewer', async () => {
        const {result, firstViewer, initViewer, detach} = await switchModels(',disableSingleViewer')
        try {
          expect(initViewer).toHaveBeenCalledTimes(1)
          expect(result.current.viewer).not.toBe(firstViewer)
          expect(viewerTags(), 'model_viewer per load').toEqual(
            ['per-open:disableSingleViewer', 'per-open:disableSingleViewer'])
        } finally {
          initViewer.mockRestore()
          detach.mockRestore()
        }
      })
    })

    // open-205 #2019: the left load's writes are dropped because its session
    // is closed, not only because its work stopped. Here A's load finishes as
    // the user leaves (its parse resolved before the abort could reject it),
    // so the run comes back with A's model; nothing of it may reach B.
    it('drops what a load brings back as the user leaves it (#2019)', async () => {
      window.gtag = jest.fn()
      resetModelOpenReportForTest()
      const {result} = renderHook(() => useStore((state) => state))
      const calls = []
      loadSpy = jest.spyOn(Loader, 'load').mockImplementation((source, ctx) => {
        const signal = ctx.signal
        calls.push({path: String(source.url), signal})
        return calls.length === 1 ?
          new Promise((resolve) => {
            signal.addEventListener('abort', () => resolve(getHarness()._loadedModel))
          }) :
          new Promise(() => {})
      })
      await act(() => result.current.setIsOpfsAvailable(false))
      await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(calls.length).toBe(1))

      await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
      await actAsyncFlush()
      await waitFor(() => expect(calls.length).toBe(2))
      await actAsyncFlush()

      expectNothingOfA(result)
      delete window.gtag
    })

    // With the kill switch there is no abort at all: the left load runs to
    // its end before B starts. Before sessions its tail wrote A into the
    // store under B's URL (#2019's inventory); now its session is closed.
    it('with ?feature=disableSpaModelNav, a load left mid-way writes nothing when it ends (#2019)', async () => {
      window.history.replaceState(null, '', '/?feature=disableEngineWorker,disableSpaModelNav')
      window.gtag = jest.fn()
      resetModelOpenReportForTest()
      const {result} = renderHook(() => useStore((state) => state))
      let finishA
      const calls = []
      loadSpy = jest.spyOn(Loader, 'load').mockImplementation((source, ctx) => {
        const options = {signal: ctx.signal, ...ctx.hooks}
        calls.push({path: String(source.url), signal: options.signal})
        return calls.length === 1 ?
          new Promise((resolve) => {
            // A reaches its index only now, after the user has left it (the
            // tree, properties and search would come up from here, #2029),
            // and then finishes.
            finishA = () => {
              options.onIndexed?.(getHarness()._loadedModel)
              resolve(getHarness()._loadedModel)
            }
          }) :
          new Promise(() => {})
      })
      await act(() => result.current.setIsOpfsAvailable(false))
      await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(calls.length).toBe(1))
      await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
      await actAsyncFlush()
      expect(calls.length, 'B waits for A').toBe(1)

      await act(() => finishA())
      await actAsyncFlush()
      // B's load has started, and nothing of A is in its state meanwhile.
      await waitFor(() => expect(calls.length).toBe(2))
      expectNothingOfA(result)
      delete window.gtag
    })

    it('with ?feature=disableSpaModelNav, a load left mid-way that then fails raises nothing (#2019)', async () => {
      window.history.replaceState(null, '', '/?feature=disableEngineWorker,disableSpaModelNav')
      window.gtag = jest.fn()
      resetModelOpenReportForTest()
      const {result} = renderHook(() => useStore((state) => state))
      let failA
      const calls = []
      loadSpy = jest.spyOn(Loader, 'load').mockImplementation((source, ctx) => {
        calls.push({path: String(source.url), signal: ctx.signal})
        return calls.length === 1 ?
          new Promise((resolve, reject) => {
            failA = () => reject(new Error('OpenModel returned -1'))
          }) :
          new Promise(() => {})
      })
      await act(() => result.current.setIsOpfsAvailable(false))
      await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(calls.length).toBe(1))
      await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
      await actAsyncFlush()

      await act(() => failA())
      await actAsyncFlush()
      await waitFor(() => expect(calls.length).toBe(2))
      // A's failure is not B's: no alert over B, no Sentry, no load_failed.
      expect(result.current.alert).toBeNull()
      expect(captureException).not.toHaveBeenCalled()
      const events = window.gtag.mock.calls.map(([, name]) => name)
      expect(events).not.toContain('load_failed')
      delete window.gtag
    })

    it('with ?feature=disableSpaModelNav, passes no signal and queues the next model behind the load, as before', async () => {
      window.history.replaceState(null, '', '/?feature=disableEngineWorker,disableSpaModelNav')
      const {result} = renderHook(() => useStore((state) => state))
      let releaseA
      const calls = []
      loadSpy = jest.spyOn(Loader, 'load').mockImplementation((source, ctx) => {
        calls.push({path: String(source.url), signal: ctx.signal})
        return calls.length === 1 ?
          new Promise((resolve) => {
            releaseA = () => resolve(getHarness()._loadedModel)
          }) :
          new Promise(() => {})
      })
      await act(() => result.current.setIsOpfsAvailable(false))
      await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      await waitFor(() => expect(calls.length).toBe(1))
      expect(calls[0].signal).toBeUndefined()

      await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
      await actAsyncFlush()
      expect(calls.length, 'B waits for A').toBe(1)

      await act(() => releaseA())
      await actAsyncFlush()
      await waitFor(() => expect(calls.length).toBe(2))
      expect(calls[1].path).toContain('other.ifc')
      expect(calls[1].signal).toBeUndefined()
    })
  })


  // open-205 #2029: a Conway load hands CadView the model at its index
  // (`Loader.load`'s `onIndexed`) while geometry still streams. The tree,
  // properties and search come up then, not after the last mesh.
  describe('interactive at the index (open-205 #2029)', () => {
    let getHarness
    let loadSpy
    let finishGeometry

    beforeEach(() => {
      getHarness = require('../../__mocks__/shareViewerTestHarness').__getShareViewerMockSingleton
      jest.spyOn(console, 'error').mockImplementation(() => {})
      const Sentry = require('@sentry/react')
      jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
      // `viewer: null` so the held load starts on this mount's viewer: the
      // store's is otherwise the previous test's, which this mount disposes
      // while the load is held, and the load's tail then fails on it.
      useStore.setState({
        viewer: null,
        alert: null, isAuthResolved: false, isModelReady: false,
        model: null, indexedModel: null, rootElement: null,
        expandedElements: [], selectedElements: [], selectedAnchorIds: [], selectedOccurrencePath: null,
      })
      finishGeometry = undefined
    })

    afterEach(() => {
      loadSpy?.mockRestore()
      loadSpy = undefined
    })

    /** @return {object} the model at its index, as makeIndexedModelHandle shapes it */
    function makeIndexedModel() {
      return {
        isIndexedModel: true,
        modelID: 0,
        ifcManager: {getSpatialStructure: jest.fn(() => makeTestTree())},
        getSpatialStructure: jest.fn(() => makeTestTree()),
        getItemProperties: jest.fn((id) => Promise.resolve({expressID: id, Name: {value: `item ${id}`}})),
        getIfcType: (type) => type,
      }
    }

    /**
     * Mount CadView on a load that reports its index, then holds its geometry
     * until `finishGeometry()` — or, with `failGeometry`, fails it then.
     *
     * @param {object} result renderHook result over the whole store
     * @param {object} indexedModel what the loader hands onIndexed
     * @param {boolean} [failGeometry]
     * @param {boolean} [untilHeld] Wait until the load holds its geometry,
     *   i.e. until onIndexed has returned. False for a test that holds
     *   onIndexed itself.
     */
    async function mountOnStreamingLoad(result, indexedModel, failGeometry = false, untilHeld = true) {
      loadSpy = jest.spyOn(Loader, 'load').mockImplementation(async (...args) => {
        const options = args[1].hooks
        // A real index comes after the download and the open, never in the
        // tick the load starts in, by when the mount's effects have all run.
        await new Promise((resolve) => setTimeout(resolve, 0))
        await options.onIndexed?.(indexedModel)
        await new Promise((resolve) => {
          finishGeometry = resolve
        })
        if (failGeometry) {
          throw new Error('geometry failed')
        }
        return getHarness()._loadedModel
      })
      await act(() => result.current.setIsOpfsAvailable(false))
      await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
      render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
      await actAsyncFlush()
      if (untilHeld) {
        await waitFor(() => expect(finishGeometry).toBeDefined())
      }
      await actAsyncFlush()
    }

    it('brings the tree up while the geometry still streams', async () => {
      const {result} = renderHook(() => useStore((state) => state))
      const indexedModel = makeIndexedModel()
      await mountOnStreamingLoad(result, indexedModel)

      await waitFor(() => expect(result.current.rootElement).not.toBeNull())
      expect(result.current.rootElement.expressID).toBe(makeTestTree().expressID)
      expect(result.current.indexedModel).toBe(indexedModel)
      expect(result.current.isModelReady).toBe(false)
      expect(result.current.model).toBeNull()

      const treeAtIndex = result.current.rootElement
      await act(() => finishGeometry())
      await actAsyncFlush()
      await waitFor(() => expect(result.current.isModelReady).toBe(true))
      // The finished model takes over, and the tree is the index's, not a
      // second walk of the model.
      expect(result.current.indexedModel).toBeNull()
      expect(result.current.model).toBe(getHarness()._loadedModel)
      expect(result.current.rootElement).toBe(treeAtIndex)
      expect(getHarness()._loadedModel.ifcManager.getSpatialStructure).not.toHaveBeenCalled()
    })

    it('shows the properties of a row selected while the geometry streams', async () => {
      const {result} = renderHook(() => useStore((state) => state))
      const indexedModel = makeIndexedModel()
      await mountOnStreamingLoad(result, indexedModel)
      await waitFor(() => expect(result.current.rootElement).not.toBeNull())

      const leaf = makeTestTree().children[0].children[0].expressID
      await act(() => result.current.setSelectedElements([`${leaf}`]))
      await actAsyncFlush()
      await waitFor(() => expect(result.current.selectedElement).toBeTruthy())
      expect(indexedModel.getItemProperties).toHaveBeenCalledWith(leaf)
      expect(result.current.selectedElement.Name.value).toBe(`item ${leaf}`)
    })

    // codex on #2242: a property read can reject with NotReadableError (a
    // spilled source whose OPFS entry another tab replaced). It must reach
    // Sentry as a handled capture, not an unhandled rejection, which
    // index/sentry.js now drops as a picked file gone unreadable.
    it('captures a failed property read as a handled Sentry event', async () => {
      const Sentry = require('@sentry/react')
      const captureExceptionSpy = jest.spyOn(Sentry, 'captureException').mockImplementation(() => {})
      try {
        const {result} = renderHook(() => useStore((state) => state))
        const indexedModel = makeIndexedModel()
        const notReadable = Object.assign(new Error('The requested file could not be read'), {name: 'NotReadableError'})
        indexedModel.getItemProperties.mockRejectedValue(notReadable)
        await mountOnStreamingLoad(result, indexedModel)
        await waitFor(() => expect(result.current.rootElement).not.toBeNull())

        const leaf = makeTestTree().children[0].children[0].expressID
        await act(() => result.current.setSelectedElements([`${leaf}`]))
        await actAsyncFlush()
        await waitFor(() => expect(captureExceptionSpy).toHaveBeenCalledWith(notReadable, {tags: {subsystem: 'selection_properties'}}))
      } finally {
        captureExceptionSpy.mockRestore()
      }
    })

    it('paints a selection made while the geometry streamed once the model is in', async () => {
      const {result} = renderHook(() => useStore((state) => state))
      const setSelectionSpy = jest.spyOn(ShareViewer.prototype, 'setSelection')
      try {
        await mountOnStreamingLoad(result, makeIndexedModel())
        await waitFor(() => expect(result.current.rootElement).not.toBeNull())
        const leaf = makeTestTree().children[0].children[0].expressID
        await act(() => {
          result.current.setSelectedElements([`${leaf}`])
          result.current.setSelectedAnchorIds([`${leaf}`])
        })
        await actAsyncFlush()
        await waitFor(() => expect(result.current.selectedElement).toBeTruthy())
        const paintsWhileStreaming = setSelectionSpy.mock.calls.length

        await act(() => finishGeometry())
        await actAsyncFlush()
        await waitFor(() => expect(result.current.isModelReady).toBe(true))
        await waitFor(() => expect(setSelectionSpy.mock.calls.length).toBeGreaterThan(paintsWhileStreaming))
        expect(setSelectionSpy.mock.calls.at(-1)[1]).toEqual([leaf])
      } finally {
        setSelectionSpy.mockRestore()
      }
    })

    // Codex review on #2037: a superseded load is not cancelled (#2019), so A
    // runs on after the user moves to B, and B's own load can't start until A
    // settles. A's indexed tree must go when the user leaves, and A must not
    // bring it back as it finishes; B's load is covered by the overlay.
    it('takes the tree down when the user leaves a model at its index, and keeps it down', async () => {
      const {result} = renderHook(() => useStore((state) => state))
      const indexedModel = makeIndexedModel()
      await mountOnStreamingLoad(result, indexedModel)
      await waitFor(() => expect(result.current.indexedModel).toBe(indexedModel))
      // B never indexes and never finishes.
      loadSpy.mockImplementation(() => new Promise(() => {}))

      await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
      await actAsyncFlush()
      expect(result.current.indexedModel).toBeNull()
      expect(result.current.rootElement).toBeNull()
      // B's load is under the overlay: still loading, nothing indexed.
      expect(result.current.isModelLoading).toBe(true)

      await act(() => finishGeometry())
      await actAsyncFlush()
      // A ran to its end, B is now the one loading, and A's tree stayed down.
      await waitFor(() => expect(loadSpy).toHaveBeenCalledTimes(2))
      expect(String(loadSpy.mock.calls[1][0].url)).toContain('other.ifc')
      expect(result.current.rootElement).toBeNull()
      expect(result.current.indexedModel).toBeNull()
      expect(result.current.isModelLoading).toBe(true)
    })

    // Codex review on #2037: a selection made in A's tree while A was at its
    // index outlived the move to B, and if B then failed before its own index
    // A's selection and Properties stayed up under B's URL. A property lookup
    // still in flight for A must not land after the move either.
    it('drops a selection made at the index when the user leaves, even if the next model fails early', async () => {
      const {result} = renderHook(() => useStore((state) => state))
      const indexedModel = makeIndexedModel()
      await mountOnStreamingLoad(result, indexedModel)
      await waitFor(() => expect(result.current.indexedModel).toBe(indexedModel))
      // A's lookup of the row's properties is held until after the move.
      let releaseLookup
      indexedModel.getItemProperties.mockImplementationOnce((id) => new Promise((resolve) => {
        releaseLookup = () => resolve({expressID: id, Name: {value: 'late A'}})
      }))
      const leaf = makeTestTree().children[0].children[0].expressID
      await act(() => {
        result.current.setSelectedElements([`${leaf}`])
        result.current.setSelectedAnchorIds([`${leaf}`])
      })
      await actAsyncFlush()
      await waitFor(() => expect(releaseLookup).toBeDefined())
      // B fails before it reaches its index.
      loadSpy.mockImplementation(() => Promise.reject(new Error('B failed before its index')))

      await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
      await actAsyncFlush()
      await act(() => finishGeometry())
      await actAsyncFlush()
      await waitFor(() => expect(loadSpy).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(result.current.alert).not.toBeNull())
      await act(() => releaseLookup())
      await actAsyncFlush()

      expect(result.current.selectedElements).toEqual([])
      expect(result.current.selectedAnchorIds).toEqual([])
      expect(result.current.selectedOccurrencePath).toBeNull()
      expect(result.current.selectedElement).toBeNull()
    })

    // Codex review on #2037, the failure-path twin of the case above: a load
    // that fails after its index takes its selection down with its tree.
    it('drops a selection made at the index when the load then fails', async () => {
      const {result} = renderHook(() => useStore((state) => state))
      const indexedModel = makeIndexedModel()
      await mountOnStreamingLoad(result, indexedModel, true)
      await waitFor(() => expect(result.current.indexedModel).toBe(indexedModel))
      let releaseLookup
      indexedModel.getItemProperties.mockImplementationOnce((id) => new Promise((resolve) => {
        releaseLookup = () => resolve({expressID: id, Name: {value: 'late A'}})
      }))
      const leaf = makeTestTree().children[0].children[0].expressID
      await act(() => {
        result.current.setSelectedElements([`${leaf}`])
        result.current.setSelectedAnchorIds([`${leaf}`])
      })
      await actAsyncFlush()
      await waitFor(() => expect(releaseLookup).toBeDefined())

      await act(() => finishGeometry())
      await actAsyncFlush()
      await waitFor(() => expect(result.current.alert).not.toBeNull())
      await act(() => releaseLookup())
      await actAsyncFlush()

      expect(result.current.rootElement).toBeNull()
      expect(result.current.selectedElements).toEqual([])
      expect(result.current.selectedAnchorIds).toEqual([])
      expect(result.current.selectedElement).toBeNull()
    })

    // The PSB stall (#2037): the loader starts the pump without waiting for
    // onIndexed, so the tree walk can finish after the geometry. Its tree
    // still installs, once; and not if the user has left or the load failed.
    describe('when the tree walk outlasts the geometry', () => {
      /**
       * Mount on a load that reports its index without waiting for the tree,
       * as parseIfcWithConway does, and then finishes (or fails) its geometry.
       *
       * @param {object} result renderHook result over the whole store
       * @param {object} indexedModel what the loader hands onIndexed
       * @param {boolean} [failGeometry]
       */
      async function mountOnLateTreeLoad(result, indexedModel, failGeometry = false) {
        loadSpy = jest.spyOn(Loader, 'load').mockImplementation(async (...args) => {
          const options = args[1].hooks
          await new Promise((resolve) => setTimeout(resolve, 0))
          options.onIndexed?.(indexedModel)
          if (failGeometry) {
            throw new Error('geometry failed')
          }
          return getHarness()._loadedModel
        })
        await act(() => result.current.setIsOpfsAvailable(false))
        await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
        render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
        await actAsyncFlush()
      }

      /**
       * @return {{indexedModel: object, releaseTree: Function}} a model at its
       *   index whose tree walk is held until `releaseTree()`
       */
      function makeSlowTreeModel() {
        const indexedModel = makeIndexedModel()
        let resolveTree
        indexedModel.getSpatialStructure = jest.fn(() => new Promise((resolve) => {
          resolveTree = () => resolve(makeTestTree())
        }))
        return {indexedModel, releaseTree: () => resolveTree()}
      }

      it('installs it from the index once the walk finishes, and only once', async () => {
        const {result} = renderHook(() => useStore((state) => state))
        const {indexedModel, releaseTree} = makeSlowTreeModel()
        await mountOnLateTreeLoad(result, indexedModel)
        // The geometry is in; the model waits for its tree, as prod's does.
        await waitFor(() => expect(result.current.model).toBe(getHarness()._loadedModel))
        expect(indexedModel.getSpatialStructure).toHaveBeenCalledTimes(1)
        expect(result.current.rootElement).toBeNull()
        expect(result.current.isModelReady).toBe(false)

        await act(() => releaseTree())
        await actAsyncFlush()
        await waitFor(() => expect(result.current.isModelReady).toBe(true))
        expect(result.current.rootElement.expressID).toBe(makeTestTree().expressID)
        // One walk: the finished model's tree was never read.
        expect(getHarness()._loadedModel.ifcManager.getSpatialStructure).not.toHaveBeenCalled()
        expect(result.current.indexedModel).toBeNull()
      })

      it('does not install it when the user has left the model meanwhile', async () => {
        const {result} = renderHook(() => useStore((state) => state))
        const {indexedModel, releaseTree} = makeSlowTreeModel()
        await mountOnLateTreeLoad(result, indexedModel)
        await waitFor(() => expect(result.current.model).toBe(getHarness()._loadedModel))
        loadSpy.mockImplementation(() => new Promise(() => {}))
        await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
        await actAsyncFlush()

        await act(() => releaseTree())
        await actAsyncFlush()
        expect(result.current.rootElement).toBeNull()
        expect(result.current.indexedModel).toBeNull()
      })

      // Codex review on #2037: the walk that was skipped as stale must not be
      // replaced by a second one at the load's end. On PSB a walk was ~86 s
      // before conway#753 (seconds after), and the superseded load holds the
      // next model's load back until it ends, so a second walk would delay B
      // by that much.
      it('walks the tree once when the user leaves meanwhile, and lets the next load start', async () => {
        const {result} = renderHook(() => useStore((state) => state))
        const {indexedModel, releaseTree} = makeSlowTreeModel()
        // A second walk of the finished model would never end here, holding B
        // back for good.
        const finishedWalk = getHarness()._loadedModel.ifcManager.getSpatialStructure
        finishedWalk.mockImplementation(() => new Promise(() => {}))
        try {
          await mountOnLateTreeLoad(result, indexedModel)
          await waitFor(() => expect(result.current.model).toBe(getHarness()._loadedModel))
          loadSpy.mockImplementation(() => new Promise(() => {}))
          await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
          await actAsyncFlush()

          await act(() => releaseTree())
          await actAsyncFlush()
          await waitFor(() => expect(loadSpy).toHaveBeenCalledTimes(2))
          expect(String(loadSpy.mock.calls[1][0].url)).toContain('other.ifc')
          expect(indexedModel.getSpatialStructure).toHaveBeenCalledTimes(1)
          expect(finishedWalk).not.toHaveBeenCalled()
        } finally {
          finishedWalk.mockReset()
          finishedWalk.mockReturnValue(makeTestTree())
        }
      })

      it('reports a tree the index could not read once, without walking it again', async () => {
        const {result} = renderHook(() => useStore((state) => state))
        const indexedModel = makeIndexedModel()
        indexedModel.getSpatialStructure = jest.fn(() => Promise.reject(new Error('walk failed')))
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        try {
          await mountOnLateTreeLoad(result, indexedModel)
          await waitFor(() => expect(result.current.isModelReady).toBe(true))
          expect(result.current.alert).toMatch(/Could not read full model structure/)
          expect(indexedModel.getSpatialStructure).toHaveBeenCalledTimes(1)
          expect(getHarness()._loadedModel.ifcManager.getSpatialStructure).not.toHaveBeenCalled()
        } finally {
          warn.mockRestore()
        }
      })

      it('does not install it when the load has failed meanwhile', async () => {
        const {result} = renderHook(() => useStore((state) => state))
        const {indexedModel, releaseTree} = makeSlowTreeModel()
        await mountOnLateTreeLoad(result, indexedModel, true)
        await waitFor(() => expect(result.current.alert).not.toBeNull())

        await act(() => releaseTree())
        await actAsyncFlush()
        expect(result.current.rootElement).toBeNull()
        expect(result.current.indexedModel).toBeNull()
      })
    })

    it('does not install a tree whose model the user left while it was being installed', async () => {
      const {result} = renderHook(() => useStore((state) => state))
      // The install reads the root's name before it writes: hold that read,
      // and move to B meanwhile.
      let releaseRootName
      const getPropertiesSpy = jest.spyOn(ShareViewer.prototype, 'getProperties')
        .mockImplementationOnce(() => new Promise((resolve) => {
          releaseRootName = () => resolve({Name: {value: 'A'}})
        }))
      try {
        await mountOnStreamingLoad(result, makeIndexedModel(), false, false)
        await waitFor(() => expect(releaseRootName).toBeDefined())
        loadSpy.mockImplementation(() => new Promise(() => {}))
        await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
        await actAsyncFlush()

        await act(() => releaseRootName())
        await actAsyncFlush()
        expect(result.current.rootElement).toBeNull()
        expect(result.current.indexedModel).toBeNull()
      } finally {
        getPropertiesSpy.mockRestore()
      }
    })

    it('takes the tree down when the load fails after its index', async () => {
      const {result} = renderHook(() => useStore((state) => state))
      await mountOnStreamingLoad(result, makeIndexedModel(), true)
      await waitFor(() => expect(result.current.rootElement).not.toBeNull())

      await act(() => finishGeometry())
      await actAsyncFlush()
      await waitFor(() => expect(result.current.alert).not.toBeNull())
      expect(result.current.rootElement).toBeNull()
      expect(result.current.indexedModel).toBeNull()
    })


    // open-205 #2043: the canvas is live from the parse's first preview mesh,
    // so a double-click can select an element before the index exists. It
    // is highlighted on the preview at once, resolved (properties, tree row,
    // URL path) once the index is up, and painted on the finished model.
    describe('picks on the preview during the parse (open-205 #2043)', () => {
      let releaseIndex
      let castRaySpy
      let modelRootSpy
      let previewPaintSpy

      beforeEach(() => {
        releaseIndex = undefined
        // The session root during the parse (layering.md §7 "2a"): the
        // progressive session's preview group, marked the way
        // ProgressiveLoadSession marks it.
        const previewGroup = {userData: {isLoadPreview: true}, children: [], updateMatrixWorld: jest.fn()}
        modelRootSpy = jest.spyOn(ThreeContext.prototype, 'getModelRoot')
          .mockReturnValue({children: [previewGroup], userData: {}})
        castRaySpy = jest.spyOn(Picker.prototype, 'castRay')
        previewPaintSpy = jest.spyOn(ShareViewer.prototype, 'setPreviewSelection')
        // The harness automocks the isolator; nothing is hidden here.
        IfcIsolator.prototype.canBePickedInScene.mockReturnValue(true)
      })

      afterEach(() => {
        IfcIsolator.prototype.canBePickedInScene.mockReset()
        modelRootSpy.mockRestore()
        castRaySpy.mockRestore()
        previewPaintSpy.mockRestore()
      })

      /**
       * Mount CadView on a load held in its parse, before onIndexed, until
       * `releaseIndex()`; then held again before the end until
       * `finishGeometry()`.
       *
       * @param {object} result renderHook result over the whole store
       * @param {object} indexedModel what the loader hands onIndexed
       * @param {object} [options]
       * @param {boolean} [options.failInParse] fail the load at the index instead
       */
      async function mountOnParsingLoad(result, indexedModel, {failInParse = false} = {}) {
        loadSpy = jest.spyOn(Loader, 'load').mockImplementation(async (...args) => {
          const options = args[1].hooks
          await new Promise((resolve) => setTimeout(resolve, 0))
          await new Promise((resolve) => {
            releaseIndex = resolve
          })
          if (failInParse) {
            throw new Error('parse failed')
          }
          await options.onIndexed?.(indexedModel)
          await new Promise((resolve) => {
            finishGeometry = resolve
          })
          return getHarness()._loadedModel
        })
        await act(() => result.current.setIsOpfsAvailable(false))
        await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
        render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
        await actAsyncFlush()
        await waitFor(() => expect(releaseIndex).toBeDefined())
        await actAsyncFlush()
      }

      /**
       * Double-click the canvas over a preview mesh of `expressId`.
       *
       * @param {number} expressId
       */
      async function doubleClickPreviewOf(expressId) {
        castRaySpy.mockReturnValue([
          // An imposter plate in front, which names no element.
          {object: {userData: {aabbImposter: true}}},
          {object: {userData: {previewExpressID: expressId}}},
        ])
        await act(() => window.ondblclick({target: {tagName: 'CANVAS'}, shiftKey: false}))
        await actAsyncFlush()
      }

      const leaf = makeTestTree().children[0].children[0].expressID

      it('selects the element before the index, and resolves its properties at the index', async () => {
        const {result} = renderHook(() => useStore((state) => state))
        const indexedModel = makeIndexedModel()
        await mountOnParsingLoad(result, indexedModel)
        await doubleClickPreviewOf(leaf)

        // Selected and painted on the preview now; nothing can say what it
        // is yet, and the URL keeps no element path it can't resolve.
        expect(result.current.selectedAnchorIds).toEqual([`${leaf}`])
        expect(result.current.selectedElements).toEqual([`${leaf}`])
        expect(result.current.rootElement).toBeNull()
        expect(result.current.selectedElement).toBeNull()
        expect(indexedModel.getItemProperties).not.toHaveBeenCalled()
        await waitFor(() => expect(previewPaintSpy).toHaveBeenLastCalledWith(
          [leaf], {instanceIds: [], occurrencePath: null, solidExpressId: null, instancesExact: false, rootGeometryId: null}))
        const navigationsBeforeIndex = mockedUseNavigate.mock.calls.length

        await act(() => releaseIndex())
        await actAsyncFlush()
        await waitFor(() => expect(result.current.selectedElement?.Name?.value).toBe(`item ${leaf}`))
        expect(indexedModel.getItemProperties).toHaveBeenCalledWith(leaf)
        expect(result.current.selectedAnchorIds).toEqual([`${leaf}`])
        // Resolved through the finished model's pick funnel: the URL now
        // carries the element's path.
        expect(mockedUseNavigate.mock.calls.length).toBeGreaterThan(navigationsBeforeIndex)
        expect(String(mockedUseNavigate.mock.calls.at(-1)[0])).toMatch(new RegExp(`/${leaf}(#|$)`))
      })

      it('a durable batch still streaming in answers the pick with its row, resolved at the index', async () => {
        // model/streamingBatchPick.js: the builder's root offers the rows it
        // has written; the ray hits a BatchedMesh under it, nearer than any
        // preview mesh.
        const {result} = renderHook(() => useStore((state) => state))
        const indexedModel = makeIndexedModel()
        await mountOnParsingLoad(result, indexedModel)
        const instance = 42
        const row = {parentExpressId: leaf, instanceId: instance, occurrencePath: null, geometryId: 7}
        const mesh = {isBatchedMesh: true, parent: {userData: {streamingBatches: {
          pickRow: (hitMesh, batchId) => (hitMesh === mesh && batchId === 3 ? row : null),
        }}}}
        castRaySpy.mockReturnValue([{object: mesh, batchId: 3}])
        await act(() => window.ondblclick({target: {tagName: 'CANVAS'}, shiftKey: false}))
        await actAsyncFlush()

        // Before the tree: the owner, narrowed to the row's instance.
        expect(result.current.selectedElements).toEqual([`${leaf}`])
        expect(result.current.selectedInstanceIds).toEqual([instance])
        await waitFor(() => expect(previewPaintSpy).toHaveBeenLastCalledWith(
          [leaf], {instanceIds: [instance], occurrencePath: null, solidExpressId: null, instancesExact: true, rootGeometryId: null}))

        // At the index, the finished model's per-instance funnel takes it.
        await act(() => releaseIndex())
        await actAsyncFlush()
        await waitFor(() => expect(result.current.selectedElement?.Name?.value).toBe(`item ${leaf}`))
        expect(result.current.selectedAnchorIds).toEqual([`${leaf}`])
        expect(result.current.selectedInstanceIds).toEqual([instance])
        // An exact narrowing (codex round 3 on #2084), through the end-of-load
        // repaint too: reapplySelectionToGeometry keeps the picked instance
        // rather than re-deriving the occurrence's.
        expect(result.current.selectedInstancesExact).toBe(true)
        await waitFor(() => expect(finishGeometry).toBeDefined())
        await act(() => finishGeometry())
        await actAsyncFlush()
        await waitFor(() => expect(result.current.isModelReady).toBe(true))
        expect(result.current.selectedInstanceIds).toEqual([instance])
        expect(result.current.selectedInstancesExact).toBe(true)
      })

      it('a STEP preview hit selects its occurrence, with no instance to narrow by (conway#772)', async () => {
        const {result} = renderHook(() => useStore((state) => state))
        await mountOnParsingLoad(result, makeIndexedModel())
        const path = [leaf]
        castRaySpy.mockReturnValue([
          {object: {userData: {previewExpressID: leaf, previewOccurrencePath: path, previewGeometryID: 7}}},
        ])
        await act(() => window.ondblclick({target: {tagName: 'CANVAS'}, shiftKey: false}))
        await actAsyncFlush()
        expect(result.current.selectedElements).toEqual([`${leaf}`])
        expect(result.current.selectedOccurrencePath).toEqual(path)
        expect(result.current.selectedInstanceIds).toEqual([])
        expect(result.current.selectedInstancesExact).toBe(false)
        await waitFor(() => expect(previewPaintSpy).toHaveBeenLastCalledWith(
          [leaf], {instanceIds: [], occurrencePath: path, solidExpressId: null, instancesExact: false, rootGeometryId: null}))
      })

      describe('a root-level STEP preview hit once the tree is up (#1909)', () => {
        // A one-product assembly: the tree's sole root is the product row
        // (empty path); its own shells are owned by PDS 8, which is no row.
        /* eslint-disable no-magic-numbers */
        const productRow = 500
        const [shellA, shellB] = [40, 41]
        const [shapeA, shapeB, unstreamedShape] = [30, 31, 99]
        /* eslint-enable no-magic-numbers */
        const stepTree = () => ({
          expressID: productRow, type: 'product', name: 'P', occurrencePath: [],
          children: [{expressID: productRow + 1, type: 'product', name: 'Q', occurrencePath: [productRow + 1], children: []}],
        })
        const stepModel = () => ({...makeIndexedModel(),
          ifcManager: {getSpatialStructure: jest.fn(stepTree)}, getSpatialStructure: jest.fn(stepTree)})
        let rootLevelSpy

        beforeEach(() => {
          rootLevelSpy = jest.spyOn(ShareViewer.prototype, 'getRootLevelInstances').mockReturnValue({
            instanceIds: [shellA, shellB], parentExpressIds: [8], instanceOwners: [8, 8],
            instanceGeometryIds: [shapeA, shapeB],
          })
        })

        afterEach(() => rootLevelSpy.mockRestore())

        /**
         * Double-click a root-level preview shell of owner 8.
         *
         * @param {number} geometryId the shell's geometry id
         * @param {boolean} shiftKey
         */
        async function doubleClickRootShell(geometryId, shiftKey) {
          castRaySpy.mockReturnValue([
            {object: {userData: {previewExpressID: 8, previewOccurrencePath: [], previewGeometryID: geometryId}}},
          ])
          await act(() => window.ondblclick({target: {tagName: 'CANVAS'}, shiftKey}))
          await actAsyncFlush()
        }

        it('narrows to the durable shell it previews, not the whole product', async () => {
          const {result} = renderHook(() => useStore((state) => state))
          await mountOnParsingLoad(result, stepModel())
          await act(() => releaseIndex())
          await actAsyncFlush()
          await waitFor(() => expect(result.current.rootElement?.expressID).toBe(productRow))
          await doubleClickRootShell(shapeB, false)
          expect(result.current.selectedAnchorIds).toEqual([`${productRow}`])
          expect(result.current.selectedInstanceIds).toEqual([shellB])
          expect(result.current.selectedInstancesExact).toBe(true)
          // The load-time paint is told which root shell (codex on #2088).
          expect(result.current.selectedRootGeometryId).toBe(shapeB)
          await waitFor(() => expect(previewPaintSpy).toHaveBeenLastCalledWith(
            expect.anything(), expect.objectContaining({rootGeometryId: shapeB})))
        })

        it('picked before its shell streamed in, the end of the load narrows it to that shell (#2089)', async () => {
          const {result} = renderHook(() => useStore((state) => state))
          const shells = {
            instanceIds: [shellA, shellB], parentExpressIds: [8], instanceOwners: [8, 8],
            instanceGeometryIds: [shapeA, shapeB],
          }
          // Nothing durable at the root yet: the pick and the tree have no shell.
          rootLevelSpy.mockReturnValue({instanceIds: [], parentExpressIds: [], instanceOwners: [], instanceGeometryIds: []})
          await mountOnParsingLoad(result, stepModel())
          await doubleClickRootShell(shapeB, false)
          await act(() => releaseIndex())
          await actAsyncFlush()
          await waitFor(() => expect(result.current.rootElement?.expressID).toBe(productRow))
          expect(result.current.selectedInstanceIds).toEqual([])
          expect(result.current.selectedRootGeometryId).toBe(shapeB)

          rootLevelSpy.mockReturnValue(shells)
          await waitFor(() => expect(finishGeometry).toBeDefined())
          await act(() => finishGeometry())
          await actAsyncFlush()
          await waitFor(() => expect(result.current.isModelReady).toBe(true))
          expect(result.current.selectedInstanceIds).toEqual([shellB])
          expect(result.current.selectedInstancesExact).toBe(true)
          expect(result.current.selectedAnchorIds).toEqual([`${productRow}`])
        })

        it('before the tree, the pick carries its shell\'s geometry to the load-time paint', async () => {
          const {result} = renderHook(() => useStore((state) => state))
          await mountOnParsingLoad(result, stepModel())
          await doubleClickRootShell(shapeA, false)
          expect(result.current.rootElement).toBeNull()
          expect(result.current.selectedElements).toEqual(['8'])
          expect(result.current.selectedRootGeometryId).toBe(shapeA)
          await waitFor(() => expect(previewPaintSpy).toHaveBeenLastCalledWith(
            [8], expect.objectContaining({occurrencePath: null, rootGeometryId: shapeA})))
        })

        it('with no shell streamed in yet, a shift-click toggles the product\'s row, not its owner id', async () => {
          const {result} = renderHook(() => useStore((state) => state))
          await mountOnParsingLoad(result, stepModel())
          await act(() => releaseIndex())
          await actAsyncFlush()
          await waitFor(() => expect(result.current.rootElement?.expressID).toBe(productRow))
          await doubleClickRootShell(unstreamedShape, true)
          expect(result.current.selectedAnchorIds).toContain(`${productRow}`)
        })
      })

      it('paints the pick on the finished model', async () => {
        const {result} = renderHook(() => useStore((state) => state))
        const setSelectionSpy = jest.spyOn(ShareViewer.prototype, 'setSelection')
        try {
          await mountOnParsingLoad(result, makeIndexedModel())
          await doubleClickPreviewOf(leaf)
          await act(() => releaseIndex())
          await actAsyncFlush()
          await waitFor(() => expect(finishGeometry).toBeDefined())
          const paintsBeforeTheModel = setSelectionSpy.mock.calls.length

          await act(() => finishGeometry())
          await actAsyncFlush()
          await waitFor(() => expect(result.current.isModelReady).toBe(true))
          await waitFor(() => expect(setSelectionSpy.mock.calls.length).toBeGreaterThan(paintsBeforeTheModel))
          expect(setSelectionSpy.mock.calls.at(-1)[1]).toEqual([leaf])
          expect(result.current.selectedAnchorIds).toEqual([`${leaf}`])
        } finally {
          setSelectionSpy.mockRestore()
        }
      })

      it('a pick replaced before the index is not resolved over its replacement', async () => {
        const {result} = renderHook(() => useStore((state) => state))
        await mountOnParsingLoad(result, makeIndexedModel())
        await doubleClickPreviewOf(leaf)
        // Something else selects meanwhile (the assistant's selection funnel,
        // say), straight through the store.
        const other = makeTestTree().children[0].expressID
        await act(() => {
          result.current.setSelectedElements([`${other}`])
          result.current.setSelectedAnchorIds([`${other}`])
        })
        await actAsyncFlush()
        await act(() => releaseIndex())
        await actAsyncFlush()
        await waitFor(() => expect(result.current.selectedElement).toBeTruthy())
        expect(result.current.selectedAnchorIds).toEqual([`${other}`])
      })

      it('drops the pick when the user leaves before the index', async () => {
        const {result} = renderHook(() => useStore((state) => state))
        await mountOnParsingLoad(result, makeIndexedModel())
        await doubleClickPreviewOf(leaf)
        expect(result.current.selectedAnchorIds).toEqual([`${leaf}`])
        loadSpy.mockImplementation(() => new Promise(() => {}))

        await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
        await actAsyncFlush()
        expect(result.current.selectedElements).toEqual([])
        expect(result.current.selectedAnchorIds).toEqual([])
        expect(result.current.isFirstMeshShown).toBe(false)
      })

      it('drops the pick when the load fails before the index', async () => {
        const {result} = renderHook(() => useStore((state) => state))
        await mountOnParsingLoad(result, makeIndexedModel(), {failInParse: true})
        await doubleClickPreviewOf(leaf)
        await act(() => releaseIndex())
        await actAsyncFlush()
        await waitFor(() => expect(result.current.alert).not.toBeNull())
        expect(result.current.selectedElements).toEqual([])
        expect(result.current.selectedAnchorIds).toEqual([])
      })

      // The camera-follow decision (design/new/in-app-model-switch.md §4.2a):
      // the user who drove the camera during the load keeps it at the end.
      it('skips the end-of-load fit when the user drove the camera during the load', async () => {
        const controls = getHarness().IFC.context.ifcCamera.cameraControls
        const fit = getHarness().IFC.context.ifcCamera.currentNavMode.fitModelToFrame
        const {result} = renderHook(() => useStore((state) => state))
        await mountOnParsingLoad(result, makeIndexedModel())
        const onControl = controls.addEventListener.mock.calls.filter(([type]) => type === 'control').at(-1)?.[1]
        expect(onControl).toBeDefined()
        fit.mockClear()
        // A wheel zoom: camera-controls sends `control` alone.
        onControl({type: 'control'})
        await act(() => releaseIndex())
        await actAsyncFlush()
        await waitFor(() => expect(finishGeometry).toBeDefined())
        await act(() => finishGeometry())
        await actAsyncFlush()
        await waitFor(() => expect(result.current.isModelReady).toBe(true))
        expect(fit).not.toHaveBeenCalled()
        expect(getHarness().IFC.context.ifcCamera.currentNavMode.fitCameraLimitsToModel).toHaveBeenCalled()
      })

      // The whole load paints on demand (three/renderDemand.js), from before
      // the download to the end, success or failure.
      it('paints on demand for the length of the load, and every frame after', async () => {
        const RenderDemand = require('../viewer/three/renderDemand').default
        const legacy = getHarness().IFC.context
        legacy.renderDemand = new RenderDemand()
        try {
          const {result} = renderHook(() => useStore((state) => state))
          await mountOnParsingLoad(result, makeIndexedModel())
          expect(legacy.renderDemand.isOnDemand).toBe(true)
          await act(() => releaseIndex())
          await actAsyncFlush()
          await waitFor(() => expect(finishGeometry).toBeDefined())
          expect(legacy.renderDemand.isOnDemand).toBe(true)
          await act(() => finishGeometry())
          await actAsyncFlush()
          await waitFor(() => expect(result.current.isModelReady).toBe(true))
          expect(legacy.renderDemand.isOnDemand).toBe(false)
        } finally {
          delete legacy.renderDemand
        }
      })

      // Codex review on #2052: the session of a failed attempt that CadView
      // retries closes its own scope, not the load's.
      it('stays on demand when a session inside the load closes its scope', async () => {
        const RenderDemand = require('../viewer/three/renderDemand').default
        const legacy = getHarness().IFC.context
        legacy.renderDemand = new RenderDemand()
        try {
          const {result} = renderHook(() => useStore((state) => state))
          await mountOnParsingLoad(result, makeIndexedModel())
          // What an aborted ProgressiveLoadSession does to its own scope.
          legacy.renderDemand.begin(null)()
          expect(legacy.renderDemand.isOnDemand).toBe(true)
        } finally {
          delete legacy.renderDemand
        }
      })

      // Codex review on #2052: nothing cancels a load the user has left
      // (#2019), and its first mesh must not lift the overlay over the next
      // model's empty viewer.
      it('lifts the overlay at the load\'s first mesh, but not for a load the user has left', async () => {
        const {result} = renderHook(() => useStore((state) => state))
        let onFirstMesh
        let releaseLeftLoad
        loadSpy = jest.spyOn(Loader, 'load').mockImplementation(async (...args) => {
          onFirstMesh = args[1].hooks.onFirstMesh
          await new Promise((resolve) => {
            releaseLeftLoad = resolve
          })
          return getHarness()._loadedModel
        })
        await act(() => result.current.setIsOpfsAvailable(false))
        await act(() => result.current.setModelPath({filepath: '/index.ifc'}))
        render(<ShareMock><CadView installPrefix='' appPrefix='' pathPrefix=''/></ShareMock>)
        await actAsyncFlush()
        await waitFor(() => expect(onFirstMesh).toBeDefined())
        expect(result.current.isFirstMeshShown).toBe(false)
        await act(() => onFirstMesh())
        expect(result.current.isFirstMeshShown).toBe(true)

        // The user moves on; the first load still runs, and B never starts
        // until it ends.
        await act(() => result.current.setModelPath({filepath: '/other.ifc'}))
        await actAsyncFlush()
        expect(result.current.isFirstMeshShown).toBe(false)
        // A late first mesh of the left load (one superseded before its own).
        await act(() => onFirstMesh())
        expect(result.current.isFirstMeshShown).toBe(false)
        expect(result.current.isModelLoading).toBe(true)
        loadSpy.mockImplementation(() => new Promise(() => {}))
        await act(() => releaseLeftLoad())
        await actAsyncFlush()
      })

      it('stops painting on demand when the load fails', async () => {
        const RenderDemand = require('../viewer/three/renderDemand').default
        const legacy = getHarness().IFC.context
        legacy.renderDemand = new RenderDemand()
        try {
          const {result} = renderHook(() => useStore((state) => state))
          await mountOnParsingLoad(result, makeIndexedModel(), {failInParse: true})
          expect(legacy.renderDemand.isOnDemand).toBe(true)
          await act(() => releaseIndex())
          await actAsyncFlush()
          await waitFor(() => expect(result.current.alert).not.toBeNull())
          expect(legacy.renderDemand.isOnDemand).toBe(false)
        } finally {
          delete legacy.renderDemand
        }
      })

      it('frames the model at the end of a load the user did not touch', async () => {
        const fit = getHarness().IFC.context.ifcCamera.currentNavMode.fitModelToFrame
        const {result} = renderHook(() => useStore((state) => state))
        await mountOnParsingLoad(result, makeIndexedModel())
        fit.mockClear()
        await act(() => releaseIndex())
        await actAsyncFlush()
        await waitFor(() => expect(finishGeometry).toBeDefined())
        await act(() => finishGeometry())
        await actAsyncFlush()
        await waitFor(() => expect(result.current.isModelReady).toBe(true))
        expect(fit).toHaveBeenCalled()
      })
    })
  })


  // TODO(https://github.com/bldrs-ai/Share/issues/622): SceneLayer breaks postprocessing
  /*
  import {__getShareViewerMockSingleton} from '../../__mocks__/shareViewerTestHarness'
  it('SceneLayer accesses IFC camera, renderer and scene camera', async () => {
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => {
      result.current.setModelPath({
        filepath: `/index.ifc`,
      })
    })
    render(
        <ShareMock>
          <CadView installPrefix={'/'} appPrefix={'/'} pathPrefix={'/'}/>
        </ShareMock>)
    expect(viewer.IFC.context.getCamera).toHaveBeenCalled()
    expect(viewer.IFC.context.getRenderer).toHaveBeenCalled()
    expect(viewer.IFC.context.getScene).toHaveBeenCalled()
    await actAsyncFlush()
  })
  */
})
