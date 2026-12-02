/* eslint-disable no-magic-numbers */
import {
  BatchedMesh, BoxGeometry, Data3DTexture, DataTexture, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, Scene,
  ShaderMaterial,
} from 'three'
import {disposeModelRoot} from './disposeRoot'
import {addModelToRoot, createModelRoot, modelsOfRoot} from './loadEvents'


/**
 * Count each dispose of `disposable` on it, as `disposeCount`.
 *
 * @param {object} disposable a geometry, material, texture or object
 * @return {object} the same
 */
function counted(disposable) {
  disposable.disposeCount = 0
  const dispose = disposable.dispose.bind(disposable)
  disposable.dispose = () => {
    disposable.disposeCount++
    dispose()
  }
  return disposable
}


/**
 * A model of the shapes a root holds: two meshes sharing one textured
 * material, a shader material with a volume texture in a uniform, and a
 * BatchedMesh.
 *
 * @return {object} the model and each disposable, counted
 */
function makeModel() {
  const map = counted(new DataTexture(new Uint8Array(4), 1, 1))
  const normalMap = counted(new DataTexture(new Uint8Array(4), 1, 1))
  const volume = counted(new Data3DTexture(new Uint8Array(8), 2, 2, 2))
  const shared = counted(new MeshStandardMaterial({map, normalMap}))
  const shader = counted(new ShaderMaterial({uniforms: {u_data: {value: volume}}}))
  const geometries = [0, 1, 2].map(() => counted(new BoxGeometry()))
  const batchedMaterial = counted(new MeshBasicMaterial())
  const batched = counted(new BatchedMesh(1, 24, 36, batchedMaterial))
  batched.disposeBoundsTree = jest.fn()
  const model = new Group()
  model.add(new Mesh(geometries[0], shared), new Mesh(geometries[1], shared), new Mesh(geometries[2], shader))
  model.add(batched)
  return {model, disposables: [map, normalMap, volume, shared, shader, ...geometries, batchedMaterial, batched], batched}
}


describe('model/disposeModelRoot', () => {
  it('disposes every geometry, material and texture under a root, each once, and nothing outside it', () => {
    const scene = new Scene()
    const root = createModelRoot()
    const other = createModelRoot()
    scene.add(root, other)
    const mine = makeModel()
    const theirs = makeModel()
    addModelToRoot(root, mine.model)
    addModelToRoot(other, theirs.model)
    const viewOwn = counted(new BoxGeometry())
    scene.add(new Mesh(viewOwn, new MeshBasicMaterial()))
    const view = {dispose: jest.fn()}
    root.userData.view = view

    disposeModelRoot(root)

    expect(mine.disposables.map((d) => d.disposeCount)).toEqual(mine.disposables.map(() => 1))
    expect(mine.batched.disposeBoundsTree).toHaveBeenCalledTimes(1)
    expect(view.dispose).toHaveBeenCalledTimes(1)
    // The root leaves the scene, empty, ready for a next run.
    expect(root.parent).toBeNull()
    expect(root.children).toEqual([])
    expect(modelsOfRoot(root)).toEqual([])
    expect(root.userData.view).toBeUndefined()
    // A second root's content, and the viewer's own, stay.
    expect(theirs.disposables.map((d) => d.disposeCount)).toEqual(theirs.disposables.map(() => 0))
    expect(theirs.batched.disposeBoundsTree).not.toHaveBeenCalled()
    expect(viewOwn.disposeCount).toBe(0)
    expect(other.parent === scene && other.children[0] === theirs.model).toBe(true)
  })

  it('disposes a recorded model a subset-path hide took out of the root, and its subsets', () => {
    const root = createModelRoot()
    const {model, disposables} = makeModel()
    model.disposeSubsets = jest.fn()
    addModelToRoot(root, model)
    // IfcIsolator#initHideOperationsSubset on a merged model: the model
    // leaves its root while a subset stands in for it.
    model.removeFromParent()

    disposeModelRoot(root)

    expect(model.disposeSubsets).toHaveBeenCalledTimes(1)
    expect(disposables.map((d) => d.disposeCount)).toEqual(disposables.map(() => 1))
  })
})
