import {IfcContext} from './context'


/**
 * `updateAllComponents` against a stand-in `this`: the frame's order is all
 * that is under test.
 *
 * @param {boolean} isSession whether the viewer paints on demand
 * @return {Array<string>} the components, in the order they ran
 */
function runFrame(isSession) {
  const ran = []
  const component = (name) => ({update: () => ran.push(name)})
  const renderer = component('renderer')
  const self = {
    clock: {getDelta: () => 0.016},
    renderDemand: {isSession},
    renderer,
    // Registration order, as IfcContext builds it: the renderer before the
    // camera, and per-frame upkeep (ThreeContext#onFrame) last.
    items: {components: [component('scene'), renderer, component('camera'), component('placemarks')]},
  }
  IfcContext.prototype.updateAllComponents.call(self)
  return ran
}


describe('viewer/three/context/IfcContext#updateAllComponents', () => {
  it('keeps the vendored registration order when every frame paints', () => {
    expect(runFrame(false)).toEqual(['scene', 'renderer', 'camera', 'placemarks'])
  })

  // `?feature=renderOnDemand` (story #2055): a frame paints what this frame's
  // camera and upkeep left, so neither a move nor a marker rescale shows a
  // frame late, and a frame painted on an ask isn't spent on the old state.
  it('paints last when the viewer paints on demand', () => {
    expect(runFrame(true)).toEqual(['scene', 'camera', 'placemarks', 'renderer'])
  })
})


describe('viewer/three/context/IfcContext#dispose', () => {
  // layering.md §7 "2b": a viewer frees only its own things. The registered
  // models are the shown root's, which ShareViewer#dispose detaches first;
  // their content is the session's to free (model/disposeRoot.js), so a
  // model still registered here is left alone.
  it('empties the registries and disposes none of the registered models', () => {
    const geometry = {dispose: jest.fn()}
    const material = {dispose: jest.fn()}
    const model = {
      removeFromParent: jest.fn(), disposeSubsets: jest.fn(), geometry, material,
      traverse(fn) {
        fn(this)
      },
    }
    const ifcModels = [model]
    const pickableIfcModels = [model]
    const self = {
      options: {},
      items: {components: [], ifcModels, pickableIfcModels},
      ifcCamera: {dispose: jest.fn()},
      scene: {dispose: jest.fn()},
      renderer: {dispose: jest.fn()},
      events: {dispose: jest.fn()},
      ifcCaster: {dispose: jest.fn()},
      ifcAnimator: {dispose: jest.fn()},
      clippingPlanes: [],
      unsetWindowRescale: jest.fn(),
    }
    IfcContext.prototype.dispose.call(self)
    expect(ifcModels).toEqual([])
    expect(pickableIfcModels).toEqual([])
    expect(geometry.dispose).not.toHaveBeenCalled()
    expect(material.dispose).not.toHaveBeenCalled()
    expect(model.disposeSubsets).not.toHaveBeenCalled()
    expect(model.removeFromParent).not.toHaveBeenCalled()
  })
})


describe('viewer/three/context/IfcContext#setupWindowRescale', () => {
  // #2521: the canvas's container can change size with no window resize,
  // and the display's pixel ratio can change with neither.
  let observers
  let queries
  const RealResizeObserver = globalThis.ResizeObserver
  const realMatchMedia = window.matchMedia

  beforeEach(() => {
    observers = []
    queries = []
    globalThis.ResizeObserver = class {
      constructor(callback) {
        this.callback = callback
        this.observed = []
        observers.push(this)
      }
      observe(el) {
        this.observed.push(el)
      }
      disconnect() {
        this.observed = []
      }
    }
    window.matchMedia = jest.fn((query) => {
      const listeners = new Set()
      const mql = {
        query,
        addEventListener: (type, fn) => listeners.add(fn),
        removeEventListener: (type, fn) => listeners.delete(fn),
        fire: () => [...listeners].forEach((fn) => fn()),
        listeners,
      }
      queries.push(mql)
      return mql
    })
  })

  afterEach(() => {
    globalThis.ResizeObserver = RealResizeObserver
    window.matchMedia = realMatchMedia
  })

  /**
   * @param {object} container
   * @return {object} a stand-in IfcContext with the real watcher methods
   */
  function standIn(container) {
    const self = {
      options: {container},
      resize: jest.fn(),
    }
    for (const name of ['setupWindowRescale', 'unsetWindowRescale', 'observeContainer', 'watchPixelRatio']) {
      self[name] = IfcContext.prototype[name].bind(self)
    }
    return self
  }

  it('resizes when the container changes size', () => {
    const container = {id: 'a'}
    const self = standIn(container)
    self.setupWindowRescale()
    expect(observers).toHaveLength(1)
    expect(observers[0].observed).toEqual([container])
    observers[0].callback([])
    expect(self.resize).toHaveBeenCalledTimes(1)
    self.unsetWindowRescale()
  })

  it('follows the container the canvas moves into, and only it', () => {
    const self = standIn({id: 'a'})
    self.setupWindowRescale()
    const next = {id: 'b'}
    self.observeContainer(next)
    expect(observers).toHaveLength(1)
    expect(observers[0].observed).toEqual([next])
    self.unsetWindowRescale()
  })

  it('resizes when the pixel ratio changes, and watches the new ratio after', () => {
    Object.defineProperty(window, 'devicePixelRatio', {value: 1, configurable: true})
    const self = standIn({})
    self.setupWindowRescale()
    expect(queries[0].query).toBe('(resolution: 1dppx)')
    Object.defineProperty(window, 'devicePixelRatio', {value: 2, configurable: true})
    queries[0].fire()
    expect(self.resize).toHaveBeenCalledTimes(1)
    expect(queries[0].listeners.size).toBe(0)
    expect(queries[1].query).toBe('(resolution: 2dppx)')
    expect(queries[1].listeners.size).toBe(1)
    self.unsetWindowRescale()
    expect(queries[1].listeners.size).toBe(0)
    expect(observers[0].observed).toEqual([])
  })
})
