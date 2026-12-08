import {__getShareViewerMockSingleton} from '../../__mocks__/shareViewerTestHarness'
import {disposeViewer, initViewer, keptViewer} from './viewer'
import {MAX_INTERVAL_MS} from '../viewer/hoverPick'
import {flags} from '../FeatureFlags'
import ThreeContext from '../viewer/three/ThreeContext'
import {getEngineHost} from '../engine/EngineHost'


/**
 * Build a fake material with every texture-map slot disposeViewer
 * iterates over.  Each slot gets its own dispose spy so we can assert
 * the loop hits all of them.
 *
 * @return {object}
 */
function makeMaterialWithAllMaps() {
  const slots = [
    'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap',
    'aoMap', 'bumpMap', 'displacementMap', 'alphaMap', 'lightMap', 'envMap',
  ]
  const mat = {dispose: jest.fn()}
  slots.forEach((slot) => {
    mat[slot] = {dispose: jest.fn()}
  })
  return {mat, slots}
}


/**
 * Override the singleton mock with disposable scene / renderer /
 * clipper stubs.  The default mock from __mocks__/shareViewerTestHarness.js
 * doesn't model dispose; we patch the singleton in place so that the
 * version of `currentViewer` captured by initViewer() carries our
 * spies.  Returns the spies for assertion.
 *
 * @param {object} viewer
 * @return {object}
 */
function attachDisposeSpies(viewer) {
  const meshGeometry = {dispose: jest.fn()}
  const {mat: meshMaterial, slots: textureMapSlots} = makeMaterialWithAllMaps()
  const meshes = [
    {geometry: meshGeometry, material: meshMaterial},
    {geometry: null, material: null},
  ]
  const fakeScene = {
    add: jest.fn(),
    traverse: jest.fn((cb) => meshes.forEach(cb)),
  }
  const fakeRenderer = {
    dispose: jest.fn(),
    forceContextLoss: jest.fn(),
  }
  viewer.context.getScene = jest.fn(() => fakeScene)
  viewer.context.getRenderer = jest.fn(() => fakeRenderer)
  viewer.context.getDomElement = jest.fn(() => ({
    setAttribute: jest.fn(),
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  }))
  // Make `viewer.clipper.dispose` a fresh spy so the test owns the
  // assertion surface (the mock's clipper.dispose is shared across
  // singleton calls otherwise).
  const clipperDispose = jest.fn()
  if (viewer.clipper) {
    viewer.clipper.dispose = clipperDispose
  } else {
    viewer.clipper = {dispose: clipperDispose}
  }
  viewer.dispose = jest.fn()
  viewer.highlightIfcItem = jest.fn()
  viewer._resizeObserver = {disconnect: jest.fn()}
  return {
    fakeScene,
    fakeRenderer,
    meshGeometry,
    meshMaterial,
    textureMapSlots,
    clipperDispose,
    viewerDispose: viewer.dispose,
    resizeObserver: viewer._resizeObserver,
  }
}


describe('Containers/viewer', () => {
  let windowAddSpy
  let windowRemoveSpy

  beforeEach(() => {
    document.body.innerHTML = '<div id="viewer-container"></div>'
    windowAddSpy = jest.spyOn(window, 'addEventListener')
    windowRemoveSpy = jest.spyOn(window, 'removeEventListener')
    // The default singleton mock's scene has no traverse() and the
    // renderer is undefined, which makes disposeViewer log a warn
    // during afterEach.  Give it a no-op shape; tests that need to
    // assert on the dispose chain override via attachDisposeSpies.
    const baseViewer = __getShareViewerMockSingleton()
    baseViewer.context.getScene = jest.fn(() => ({add: jest.fn(), traverse: jest.fn()}))
    baseViewer.context.getRenderer = jest.fn(() => ({dispose: jest.fn(), forceContextLoss: jest.fn()}))
    baseViewer.context.getDomElement = jest.fn(() => ({
      setAttribute: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    }))
    delete baseViewer.dispose
    delete baseViewer._resizeObserver
  })

  afterEach(() => {
    // Make sure no viewer state leaks between tests.
    disposeViewer()
    jest.restoreAllMocks()
    jest.useRealTimers()
  })


  describe('initViewer', () => {
    it('returns a viewer wired to the container', () => {
      const viewer = initViewer('/share/v/p')
      expect(viewer).toBeDefined()
      expect(viewer.container).toBeInstanceOf(HTMLElement)
      expect(viewer.clipper.active).toBe(true)
    })

    // open-t200 slice 1b: with a viewer per open (the kill switch since
    // slice 2e), the viewer build's idle ConwayEngine is a `mainThread` lease
    // of the engine host, held for the build's lifetime.
    it('with a viewer per open, acquires the build\'s main-thread engine lease, with the wasm path, ' +
      'and its dispose releases it', () => {
      const host = getEngineHost()
      withSearch('?feature=disableSingleViewer', () => {
        initViewer('/share/v/p')
        expect(host.wasmPath).toBe('./static/js/')
        expect(host.snapshot().filter((row) => row.owner === 'viewer')).toEqual([
          expect.objectContaining({kind: 'mainThread', state: 'live'}),
        ])
        // A rebuild releases the last build's lease before taking its own.
        initViewer('/share/v/p')
        expect(host.snapshot().filter((row) => row.owner === 'viewer')).toHaveLength(1)
        disposeViewer()
        expect(host.snapshot().filter((row) => row.owner === 'viewer')).toEqual([])
      })
    })

    // open-t200 slice 2d, the default since 2e: with one viewer for the page
    // only a main-thread load acquires a ConwayEngine, so a worker-route page
    // has none at all.
    it('with one viewer for the page, acquires no main-thread engine', () => {
      const host = getEngineHost()
      const viewer = initViewer('/share/v/p')
      expect(host.wasmPath).toBe('./static/js/')
      expect(host.snapshot().filter((row) => row.owner === 'viewer')).toEqual([])
      expect(viewer).toBeDefined()
    })

    it('registers window mousedown / mouseup / mousemove handlers', () => {
      initViewer('/share/v/p')
      const events = windowAddSpy.mock.calls.map(([eventName]) => eventName)
      expect(events).toEqual(expect.arrayContaining(['mousedown', 'mouseup', 'mousemove']))
    })

    it('hover-picks in the render loop\'s frame, not in the mousemove, nor while a button is down', () => {
      // Two per-frame hooks: MotionAO's (registered as the viewer is built)
      // and then the hover picker's, which is the last one.
      let frameHook = null
      const stopFrame = jest.fn()
      const onFrame = jest.spyOn(ThreeContext.prototype, 'onFrame').mockImplementation((fn) => {
        frameHook = fn
        return stopFrame
      })
      const viewer = initViewer('/share/v/p')
      expect(onFrame).toHaveBeenCalledTimes(2)
      const pointer = {x: 0.1, y: 0.2}
      viewer.context.getNormalizedMousePosition = () => pointer
      viewer.highlightIfcItem = jest.fn()
      const handler = (name) => windowAddSpy.mock.calls.filter(([n]) => n === name).pop()[1]
      // The mousemove only marks the pointer; the frame picks.
      handler('mousemove')()
      expect(viewer.highlightIfcItem).not.toHaveBeenCalled()
      frameHook()
      expect(viewer.highlightIfcItem).toHaveBeenCalledTimes(1)
      // A window mousemove that didn't move the canvas pointer picks nothing.
      handler('mousemove')()
      frameHook()
      expect(viewer.highlightIfcItem).toHaveBeenCalledTimes(1)
      // A drag: nothing while the button is down, one pick where it lets go,
      // on the frame after the mouseup.
      handler('mousedown')()
      pointer.x = 0.5
      handler('mousemove')()
      frameHook()
      expect(viewer.highlightIfcItem).toHaveBeenCalledTimes(1)
      handler('mouseup')()
      expect(viewer.highlightIfcItem).toHaveBeenCalledTimes(1)
      frameHook()
      expect(viewer.highlightIfcItem).toHaveBeenCalledTimes(2)
      // Disposing the viewer leaves the frame loop, both hooks.
      disposeViewer()
      expect(stopFrame).toHaveBeenCalledTimes(2)
    })

    it('takes the hover off when the pointer leaves the canvas, and keeps it off over the UI (#2544)', () => {
      let frameHook = null
      jest.spyOn(ThreeContext.prototype, 'onFrame').mockImplementation((fn) => {
        frameHook = fn
        return jest.fn()
      })
      const canvas = {setAttribute: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn()}
      jest.spyOn(ThreeContext.prototype, 'getDomElement').mockReturnValue(canvas)
      const viewer = initViewer('/share/v/p')
      const pointer = {x: 0.1, y: 0.2}
      viewer.context.getNormalizedMousePosition = () => pointer
      viewer.highlightIfcItem = jest.fn()
      viewer.clearHover = jest.fn()
      const handler = (name) => windowAddSpy.mock.calls.filter(([n]) => n === name).pop()[1]
      const leave = canvas.addEventListener.mock.calls.find(([name]) => name === 'mouseleave')?.[1]
      expect(leave).toEqual(expect.any(Function))
      handler('mousemove')()
      frameHook()
      expect(viewer.highlightIfcItem).toHaveBeenCalledTimes(1)
      // The last canvas move, at its edge, then the pointer leaves before the
      // frame: the hover comes off and that pick is dropped.
      pointer.x = 0.3
      handler('mousemove')()
      leave()
      expect(viewer.clearHover).toHaveBeenCalledTimes(1)
      frameHook()
      // Moves over a bar or the path dropdown leave the canvas pointer where
      // it was, so nothing is picked again there.
      handler('mousemove')()
      frameHook()
      expect(viewer.highlightIfcItem).toHaveBeenCalledTimes(1)
      disposeViewer()
      expect(canvas.removeEventListener).toHaveBeenCalledWith('mouseleave', leave)
    })

    it('ignores a mouseup whose target is not the canvas (#2425)', () => {
      let frameHook = null
      jest.spyOn(ThreeContext.prototype, 'onFrame').mockImplementation((fn) => {
        frameHook = fn
        return jest.fn()
      })
      const canvas = {setAttribute: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn()}
      jest.spyOn(ThreeContext.prototype, 'getDomElement').mockReturnValue(canvas)
      const viewer = initViewer('/share/v/p')
      viewer.context.getNormalizedMousePosition = () => ({x: 0, y: 0})
      viewer.highlightIfcItem = jest.fn()
      const up = windowAddSpy.mock.calls.filter(([n]) => n === 'mouseup').pop()[1]
      // The first click of the page, on a button drawn over the canvas.
      up({target: {}})
      frameHook()
      expect(viewer.highlightIfcItem).not.toHaveBeenCalled()
      // Let go over the canvas itself, it picks.
      up({target: canvas})
      frameHook()
      expect(viewer.highlightIfcItem).toHaveBeenCalledTimes(1)
      disposeViewer()
    })

    it('ignores a move whose target is not the canvas (#2425)', () => {
      let frameHook = null
      jest.spyOn(ThreeContext.prototype, 'onFrame').mockImplementation((fn) => {
        frameHook = fn
        return jest.fn()
      })
      const canvas = {setAttribute: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn()}
      jest.spyOn(ThreeContext.prototype, 'getDomElement').mockReturnValue(canvas)
      const viewer = initViewer('/share/v/p')
      // The canvas pointer's start value: its centre.
      viewer.context.getNormalizedMousePosition = () => ({x: 0, y: 0})
      viewer.highlightIfcItem = jest.fn()
      const move = windowAddSpy.mock.calls.filter(([n]) => n === 'mousemove').pop()[1]
      // The first move of the page, onto a button drawn over the canvas.
      move({target: {}, clientX: 10, clientY: 10, timeStamp: 1})
      frameHook()
      expect(viewer.highlightIfcItem).not.toHaveBeenCalled()
      // The same move over the canvas itself picks.
      move({target: canvas, clientX: 10, clientY: 10, timeStamp: 2})
      frameHook()
      expect(viewer.highlightIfcItem).toHaveBeenCalledTimes(1)
      disposeViewer()
    })

    it('with disableFrameHover, hover-picks in the mousemove on the timer scheduler, as #2127 shipped', () => {
      // Fake timers fake `performance.now` too, so the interval is the
      // test's to step through.
      jest.useFakeTimers()
      const flag = flags.find((f) => f.name === 'disableFrameHover')
      flag.isActive = true
      try {
        const viewer = initViewer('/share/v/p')
        const pointer = {x: 0.1, y: 0.2}
        viewer.context.getNormalizedMousePosition = () => pointer
        viewer.highlightIfcItem = jest.fn()
        const handler = (name) => windowAddSpy.mock.calls.filter(([n]) => n === name).pop()[1]
        handler('mousemove')()
        expect(viewer.highlightIfcItem).toHaveBeenCalledTimes(1)
        handler('mousedown')()
        pointer.x = 0.5
        handler('mousemove')()
        expect(viewer.highlightIfcItem).toHaveBeenCalledTimes(1)
        handler('mouseup')()
        // Inside the interval of the first pick, so it is the trailing pick.
        jest.advanceTimersByTime(MAX_INTERVAL_MS)
        expect(viewer.highlightIfcItem).toHaveBeenCalledTimes(2)
      } finally {
        flag.isActive = false
      }
    })

    it('disposes the previous viewer before creating the new one', () => {
      const first = initViewer('/share/v/p')
      const spies = attachDisposeSpies(first)

      // Second call must invoke disposeViewer() against the first
      // viewer's resources before constructing the new one.
      initViewer('/share/v/p')

      expect(spies.fakeScene.traverse).toHaveBeenCalled()
      expect(spies.meshGeometry.dispose).toHaveBeenCalled()
      expect(spies.fakeRenderer.dispose).toHaveBeenCalled()
      expect(spies.fakeRenderer.forceContextLoss).toHaveBeenCalled()
      expect(spies.clipperDispose).toHaveBeenCalled()
      expect(spies.viewerDispose).toHaveBeenCalled()
      expect(spies.resizeObserver.disconnect).toHaveBeenCalled()
    })
  })


  // open-t200 slice 2d: the page's viewer is kept across switches.
  describe('keptViewer', () => {
    it('is null before a viewer is built, then the one built', () => {
      expect(keptViewer()).toBeNull()
      const viewer = initViewer('/share/v/p')
      expect(keptViewer()).toBe(viewer)
    })

    it('moves the canvas into the container a remounted CadView rendered', () => {
      const viewer = initViewer('/share/v/p')
      viewer.moveTo = jest.fn()
      document.body.innerHTML = '<div id="viewer-container"></div>'
      const container = document.getElementById('viewer-container')
      expect(keptViewer()).toBe(viewer)
      expect(viewer.moveTo).toHaveBeenCalledWith(container)
      expect(viewer.container).toBe(container)
      viewer.moveTo.mockClear()
      keptViewer()
      expect(viewer.moveTo).not.toHaveBeenCalled()
    })

    it('is null for a viewer whose WebGL context is lost, so the next open builds one', () => {
      const viewer = initViewer('/share/v/p')
      viewer.context.getRenderer = () => ({getContext: () => ({isContextLost: () => true}),
        dispose: jest.fn(), forceContextLoss: jest.fn()})
      expect(keptViewer()).toBeNull()
    })

    it('is null once the viewer is disposed', () => {
      const viewer = initViewer('/share/v/p')
      Object.defineProperty(viewer, 'isDisposed', {value: true, configurable: true})
      expect(keptViewer()).toBeNull()
    })
  })


  describe('disposeViewer', () => {
    it('is a no-op when no viewer has been constructed', () => {
      expect(() => disposeViewer()).not.toThrow()
    })

    it('removes the global mouse handlers it added in initViewer', () => {
      initViewer('/share/v/p')
      const addedEvents = windowAddSpy.mock.calls
        .filter(([name]) => name === 'mousedown' || name === 'mouseup' || name === 'mousemove')
      expect(addedEvents).toHaveLength(3)

      disposeViewer()

      const removedEvents = windowRemoveSpy.mock.calls
        .filter(([name]) => name === 'mousedown' || name === 'mouseup' || name === 'mousemove')
      expect(removedEvents).toHaveLength(3)

      // Same handler refs were used for add and remove — otherwise the
      // browser's removeEventListener would be a no-op and we'd be
      // back to leaking listeners across loads.
      ;['mousedown', 'mouseup', 'mousemove'].forEach((name) => {
        const added = addedEvents.find(([n]) => n === name)[1]
        const removed = removedEvents.find(([n]) => n === name)[1]
        expect(removed).toBe(added)
      })
    })

    it('disposes geometry, every texture-map slot, and the material itself', () => {
      const viewer = initViewer('/share/v/p')
      const spies = attachDisposeSpies(viewer)

      disposeViewer()

      expect(spies.meshGeometry.dispose).toHaveBeenCalledTimes(1)
      spies.textureMapSlots.forEach((slot) => {
        expect(spies.meshMaterial[slot].dispose).toHaveBeenCalledTimes(1)
      })
      expect(spies.meshMaterial.dispose).toHaveBeenCalledTimes(1)
    })

    it('calls renderer.dispose() and renderer.forceContextLoss()', () => {
      const viewer = initViewer('/share/v/p')
      const spies = attachDisposeSpies(viewer)

      disposeViewer()

      expect(spies.fakeRenderer.dispose).toHaveBeenCalledTimes(1)
      expect(spies.fakeRenderer.forceContextLoss).toHaveBeenCalledTimes(1)
    })

    it('calls the viewer\'s built-in dispose when present', () => {
      const viewer = initViewer('/share/v/p')
      const spies = attachDisposeSpies(viewer)

      disposeViewer()

      expect(spies.viewerDispose).toHaveBeenCalledTimes(1)
    })

    it('does not throw when the viewer has no built-in dispose', () => {
      const viewer = initViewer('/share/v/p')
      attachDisposeSpies(viewer)
      delete viewer.dispose

      expect(() => disposeViewer()).not.toThrow()
    })

    it('disconnects the ResizeObserver and disposes the unified clipper', () => {
      const viewer = initViewer('/share/v/p')
      const spies = attachDisposeSpies(viewer)

      disposeViewer()

      expect(spies.resizeObserver.disconnect).toHaveBeenCalledTimes(1)
      expect(spies.clipperDispose).toHaveBeenCalledTimes(1)
    })

    // layering.md §7 "2b": the root a viewer shows is the session's, so it
    // leaves the scene before the walk below frees the viewer's own things.
    it('takes the root it shows out of the scene before its walk, and frees none of it', () => {
      const viewer = initViewer('/share/v/p')
      const spies = attachDisposeSpies(viewer)
      const rootGeometry = {dispose: jest.fn()}
      const root = {geometry: rootGeometry, material: null}
      const children = [{geometry: spies.meshGeometry, material: spies.meshMaterial}, root]
      spies.fakeScene.traverse = jest.fn((cb) => [...children].forEach(cb))
      Object.defineProperty(viewer, 'attached', {configurable: true, get: () => (children.includes(root) ? root : null)})
      viewer.detach = jest.fn((r) => {
        children.splice(children.indexOf(r), 1)
        return {}
      })

      disposeViewer()

      expect(viewer.detach).toHaveBeenCalledWith(root)
      expect(viewer.detach.mock.invocationCallOrder[0]).toBeLessThan(spies.fakeScene.traverse.mock.invocationCallOrder[0])
      expect(rootGeometry.dispose).not.toHaveBeenCalled()
      expect(spies.meshGeometry.dispose).toHaveBeenCalledTimes(1)
    })

    it('is idempotent — calling twice does not throw or double-dispose', () => {
      const viewer = initViewer('/share/v/p')
      const spies = attachDisposeSpies(viewer)

      disposeViewer()
      disposeViewer()

      // Each dispose target should still have been called exactly once
      // because the second disposeViewer() sees no currentViewer.
      expect(spies.fakeRenderer.dispose).toHaveBeenCalledTimes(1)
      expect(spies.viewerDispose).toHaveBeenCalledTimes(1)
    })
  })


  describe('singleton fixture sanity', () => {
    it('initViewer returns a ShareViewer that shares the singleton fork IfcManager', () => {
      // ShareViewer instantiates `IfcContext` (vendored) + `IfcManager`
      // directly; the mock factory in `__mocks__/shareViewerTestHarness.js`
      // routes `makeForkIfc` through the singleton `impl`, so mutations
      // to the singleton's IFC surface are observable on `viewer.IFC`.
      // We can't use `.toBe(singleton.IFC)` because babel-plugin-jest-
      // hoist places the `jest.mock(..., factory)` calls outside the
      // module's lexical scope; the factory closes over a different
      // `impl` binding than the one `__getShareViewerMockSingleton`
      // returns. Sharing is verified structurally via a sentinel round
      // trip instead.
      //
      // Slice 5d.2 dropped the fork's `IfcClipper`: `viewer.clipper` is
      // now a fresh in-repo `Clipper` (not sourced from the mock
      // singleton), so only the IfcManager is shared.
      const viewer = initViewer('/share/v/p')
      const singleton = __getShareViewerMockSingleton()
      expect(viewer.IFC).toBeDefined()
      // Round-trip: mutating the singleton's IFC propagates to viewer.IFC
      // (and vice versa) iff they're the same backing object.
      const sentinel = Symbol('5d2-sanity')
      singleton.IFC[sentinel] = 'shared'
      expect(viewer.IFC[sentinel]).toBe('shared')
      delete singleton.IFC[sentinel]
    })
  })
})


/**
 * Run `body` with `search` as the page's query.
 *
 * @param {string} search
 * @param {Function} body
 */
function withSearch(search, body) {
  const original = window.location.href
  window.history.replaceState(null, '', `/${search}`)
  try {
    body()
  } finally {
    window.history.replaceState(null, '', original)
  }
}
