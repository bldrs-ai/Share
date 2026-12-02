import {Box3, Group, Scene, Vector3} from 'three'
import splatsToThree, {SPARK_RENDERER_NAME, newSplatLoader, splatTypes} from './splats'
import {createModelRoot} from '../model/loadEvents'


// Spark is mocked: its real module boots a wasm sorter + workers that
// don't exist in jsdom, and these tests exercise the shim's contract
// (byte/fileType plumbing, Group wrapping, bounds proxy, SparkRenderer
// lifecycle), not spark's decoder.
jest.mock('@sparkjsdev/spark', () => {
  const three = require('three')
  /** Stand-in for spark's SplatMesh: records options, resolves init. */
  class SplatMesh extends three.Object3D {
    /** @param {object} options */
    constructor(options) {
      super()
      this.options = options
      this.initialized = Promise.resolve(this)
    }

    /** @return {Box3} fixed local-space splat-centers box */
    getBoundingBox() {
      return new three.Box3(
        new three.Vector3(-1, 0, -2),
        new three.Vector3(1, 4, 2),
      )
    }
  }
  /** Stand-in for spark's SparkRenderer scene object. */
  class SparkRenderer extends three.Object3D {
    /** @param {object} options */
    constructor(options) {
      super()
      this.options = options
    }

    /** Records that it was freed. */
    dispose() {
      this.disposed = true
    }
  }
  return {SplatMesh, SparkRenderer}
})


describe('splats', () => {
  /** @return {object} minimal viewer with a renderer-backed scene */
  function newMockViewer() {
    const scene = new Scene()
    return {
      scene,
      context: {
        getRenderer: () => ({isWebGLRenderer: true}),
        getScene: () => scene,
      },
    }
  }

  it('exposes the splat extensions Loader wires up', () => {
    expect(splatTypes).toStrictEqual(['ksplat', 'ply', 'sog', 'splat', 'spz'])
  })

  it('parse feeds bytes + mapped fileType to SplatMesh and awaits init', async () => {
    const bytes = new Uint8Array([1, 2, 3]).buffer
    const mesh = await newSplatLoader('spz').parse(bytes)
    expect(mesh.options.fileBytes).toBeInstanceOf(Uint8Array)
    expect(Array.from(mesh.options.fileBytes)).toStrictEqual([1, 2, 3])
    expect(mesh.options.fileType).toBe('spz')
  })

  it('maps .sog to spark\'s pcsogszip type', async () => {
    const mesh = await newSplatLoader('sog').parse(new ArrayBuffer(1))
    expect(mesh.options.fileType).toBe('pcsogszip')
  })

  it('wraps the mesh in a Group with y-up orientation and a bounds proxy', async () => {
    const viewer = newMockViewer()
    const mesh = await newSplatLoader('splat').parse(new ArrayBuffer(1))
    const root = splatsToThree(mesh, viewer)
    expect(root).toBeInstanceOf(Group)
    expect(root.children).toContain(mesh)
    expect(mesh.rotation.x).toBe(Math.PI)
    // Local splat box (-1,0,-2)..(1,4,2) rotated π about X lands at
    // y ∈ [-4, 0], z ∈ [-2, 2]. The proxy geometry must carry the
    // rotated box so Box3.setFromObject-based framing sees it.
    const EPSILON = 1e-6
    const bounds = new Box3().setFromObject(root)
    expect(bounds.min.distanceTo(new Vector3(-1, -4, -2))).toBeLessThan(EPSILON)
    expect(bounds.max.distanceTo(new Vector3(1, 0, 2))).toBeLessThan(EPSILON)
    expect(root.geometry).toBeDefined()
  })

  it('hangs the SparkRenderer on the load\'s root, not in any scene (layering.md §7 "2b")', async () => {
    const viewer = newMockViewer()
    const root = createModelRoot()
    const mesh = await newSplatLoader('ply').parse(new ArrayBuffer(1))
    const model = splatsToThree(mesh, viewer, {root})
    expect(viewer.scene.children).toEqual([])
    expect(model.children).toEqual([mesh])
    expect(typeof root.userData.view?.attach).toBe('function')
    expect(splatsToThree(mesh, viewer).isGroup).toBe(true)
  })

  it('the root\'s view adds one SparkRenderer at attach and keeps painting until detach', async () => {
    const viewer = newMockViewer()
    let holds = 0
    viewer.context.getRenderDemand = () => ({
      keepPainting: () => {
        holds++
        return () => holds--
      },
    })
    const spark = require('@sparkjsdev/spark')
    const isSparkRenderer = (obj) => obj instanceof spark.SparkRenderer
    const root = createModelRoot()
    splatsToThree(await newSplatLoader('ply').parse(new ArrayBuffer(1)), viewer, {root})
    const view = root.userData.view
    view.attach(viewer)
    view.attach(viewer)
    const [added] = viewer.scene.children.filter(isSparkRenderer)
    expect(viewer.scene.children.filter(isSparkRenderer)).toHaveLength(1)
    expect(added.name).toBe(SPARK_RENDERER_NAME)
    expect(holds).toBe(1)
    view.detach(viewer)
    expect(viewer.scene.children).toEqual([])
    expect(added.disposed).toBe(true)
    expect(holds).toBe(0)
    view.attach(viewer)
    expect(viewer.scene.children.filter(isSparkRenderer)).toHaveLength(1)
    view.dispose()
    expect(viewer.scene.children).toEqual([])
  })

  it('skips SparkRenderer setup in renderer-less contexts', async () => {
    const scene = new Scene()
    const viewer = {context: {getRenderer: () => undefined, getScene: () => scene}}
    const root = createModelRoot()
    const mesh = await newSplatLoader('ply').parse(new ArrayBuffer(1))
    expect(() => splatsToThree(mesh, viewer, {root})).not.toThrow()
    root.userData.view.attach(viewer)
    expect(scene.children).toHaveLength(0)
  })
})
