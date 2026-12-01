import {BatchedMesh, Group, Scene} from 'three'
import {
  LOAD_SELECTION_KEY, STREAMING_BATCHES_KEY, beginLoadSelection, endLoadSelection, paintStreamingSelection,
  streamingBatchRoots, streamingPickOf,
} from './streamingBatchPick'
import {createModelRoot} from './loadEvents'


describe('streamingBatchPick', () => {
  /** @return {object} a scene holding a streaming root with one batch under a group */
  function streamingScene() {
    const scene = new Scene()
    const root = new Group()
    const inner = new Group()
    const mesh = new BatchedMesh(1, 3, 3)
    const builder = {
      pickRow: jest.fn((hitMesh, batchId) => (hitMesh === mesh ? {parentExpressId: 4, batchId} : null)),
      paintSelection: jest.fn(() => 3),
    }
    root.userData[STREAMING_BATCHES_KEY] = builder
    inner.add(mesh)
    root.add(inner)
    scene.add(root)
    scene.add(new Group())
    return {scene, root, mesh, builder}
  }

  // The session's root outlives its runs (layering.md §7 "2a"): a run given
  // up can still be unwinding after the next one began, and its end must not
  // take the next run's waiting selection away (review round 2 on #2423).
  it('a load ends only the waiting selection it began', () => {
    const root = createModelRoot()
    const superseded = {}
    const next = {}
    beginLoadSelection(root, superseded)
    beginLoadSelection(root, next)
    endLoadSelection(root, superseded)
    expect(LOAD_SELECTION_KEY in root.userData).toBe(true)
    paintStreamingSelection(root, {parents: [7]}, {r: 1, g: 0, b: 0})
    expect(root.userData[LOAD_SELECTION_KEY].selection.parents).toEqual([7])
    endLoadSelection(root, next)
    expect(LOAD_SELECTION_KEY in root.userData).toBe(false)
  })

  it('finds only the roots that offer streaming batches', () => {
    const {scene, root} = streamingScene()
    expect(streamingBatchRoots(scene)).toEqual([root])
    expect(streamingBatchRoots(null)).toEqual([])
  })

  it('reads a hit on a streaming batch through its root, and nothing else', () => {
    const {mesh, builder} = streamingScene()
    expect(streamingPickOf({object: mesh, batchId: 2})).toEqual({parentExpressId: 4, batchId: 2})
    expect(builder.pickRow).toHaveBeenCalledWith(mesh, 2)
    // A batch with no streaming ancestor (a finished model), or no batch.
    expect(streamingPickOf({object: new BatchedMesh(1, 3, 3), batchId: 0})).toBeNull()
    expect(streamingPickOf({object: new Group()})).toBeNull()
  })

  it('hands the selection to every streaming builder', () => {
    const {scene, builder} = streamingScene()
    const selection = {parents: [1], instances: [], occurrencePath: null}
    expect(paintStreamingSelection(scene, selection, {r: 1, g: 0, b: 0})).toBe(3)
    expect(builder.paintSelection).toHaveBeenCalledWith(selection, {r: 1, g: 0, b: 0})
  })
})
