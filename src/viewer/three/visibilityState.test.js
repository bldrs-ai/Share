/* eslint-disable no-magic-numbers */
// Real three.js and a real IfcIsolator, as tools/viewTools.step.test.js has
// them: the harness below mocks ShareViewer's heavy dependencies, these two
// among them, and the explicit factories here win, so the batches are real
// BatchedMeshes and hide / isolate run the isolator's real masking.
jest.mock('three', () => jest.requireActual('three'))
jest.mock('./IfcIsolator', () => jest.requireActual('./IfcIsolator'))
import '../../../__mocks__/shareViewerTestHarness'
import {loadFixture, makeReusedStepModel, makeStepModel} from '../../tools/tools.fixture'
import {ShareViewer} from '../ShareViewer'
import {captureVisibility, restoreVisibility} from './visibilityState'


/**
 * @param {Function} build a fixture builder
 * @return {Promise<object>} the fixture, through the viewer's real
 *   occurrence resolvers (`ShareViewer#getInstanceIdsForOccurrencePath`,
 *   `#getRootLevelInstances`)
 */
function load(build) {
  return loadFixture({build, viewer: Object.create(ShareViewer.prototype)})
}


/**
 * What the batch draws, by what each placement is rather than its instance
 * id: `<owner>@<occurrence path key>`, so two loads that number their
 * placements otherwise compare alike.
 *
 * @param {object} fixture from {@link load}
 * @return {Array<string>} sorted
 */
function drawn(fixture) {
  const {batch} = fixture
  const pathOf = new Map()
  for (const [key, batchIds] of batch.occurrencePathToBatchIds) {
    batchIds.forEach((batchId) => pathOf.set(batchId, key))
  }
  const out = []
  for (let batchId = 0; batchId < batch.instanceCount; batchId++) {
    if (batch.getVisibleAt(batchId)) {
      out.push(`${batch.instanceParents[batchId]}@${pathOf.get(batchId) ?? ''}`)
    }
  }
  return out.sort()
}


/**
 * A view state is kept from one load of a model and put back on another, a
 * return that loads the model again (`ReturnKind.RELOAD` with no artifact: a
 * session gone dormant or paused before its GLB was written). That load
 * numbers its placements in the order its geometry arrived, so the kept
 * instance ids name other placements; the snapshot puts STEP occurrences
 * back by their refs (review of #2448).
 */
describe('viewer/three/visibilityState on a model loaded again', () => {
  // makeStepModel's placements, emitted the other way round.
  const REVERSED = [3, 2, 1, 0]


  it('puts a hidden occurrence and a product\'s own geometry back on the same placements', async () => {
    const first = await load(() => makeStepModel())
    const {isolator} = first.viewer
    const own = isolator.productRootLevelOccurrence(1, first.tree)
    isolator.hideOccurrences([
      {nodeId: 11, occurrencePath: [10, 11], solidExpressId: null,
        instanceIds: first.viewer.getInstanceIdsForOccurrencePath(0, [10, 11])},
      own,
    ])
    const left = drawn(first)
    expect(left).toEqual(['100@10/12', '200@20'])
    const kept = captureVisibility(isolator)

    const again = await load(() => makeStepModel({order: REVERSED}))
    // The same placements under other ids, or the test proves nothing.
    expect(again.viewer.getInstanceIdsForOccurrencePath(0, [10, 11]))
      .not.toEqual(first.viewer.getInstanceIdsForOccurrencePath(0, [10, 11]))
    restoreVisibility(again.viewer.isolator, kept)

    expect(drawn(again)).toEqual(left)
    // Kept under the same occurrence keys, so each row's eye reads hidden.
    expect([...again.viewer.isolator.hiddenOccurrencePaths.keys()].sort())
      .toEqual([...isolator.hiddenOccurrencePaths.keys()].sort())
  })


  it('puts an isolation of an occurrence and a product\'s own geometry back on the same placements', async () => {
    const first = await load(() => makeStepModel())
    const {isolator} = first.viewer
    isolator.isolateOccurrences([
      {nodeId: 12, occurrencePath: [10, 12], solidExpressId: null},
      isolator.productRootLevelOccurrence(1, first.tree),
    ])
    const left = drawn(first)
    expect(left).toEqual(['100@10/12', '500@'])
    const kept = captureVisibility(isolator)

    const again = await load(() => makeStepModel({order: REVERSED}))
    restoreVisibility(again.viewer.isolator, kept)

    expect(drawn(again)).toEqual(left)
    expect(again.viewer.isolator.isolatedOccurrences.map(({nodeId}) => nodeId)).toEqual([12, 1])
  })


  it('puts a hide of one copy of a reused sub-assembly back on that copy', async () => {
    const first = await load(() => makeReusedStepModel())
    first.viewer.isolator.hideOccurrences([{nodeId: 11, occurrencePath: [40, 10, 11], solidExpressId: null,
      instanceIds: first.viewer.getInstanceIdsForOccurrencePath(0, [40, 10, 11])}])
    const left = drawn(first)
    expect(left).toEqual(['100@30/10/11'])
    const kept = captureVisibility(first.viewer.isolator)

    const again = await load(() => makeReusedStepModel({order: [1, 0]}))
    restoreVisibility(again.viewer.isolator, kept)

    expect(drawn(again)).toEqual(left)
  })


  it('keeps instance ids only for an entry no ref names exactly', async () => {
    const first = await load(() => makeStepModel())
    const {isolator} = first.viewer
    const plate = first.batch.instanceOccurrenceIds[3]
    isolator.hideOccurrences([
      {nodeId: 11, occurrencePath: [10, 11], solidExpressId: null,
        instanceIds: first.viewer.getInstanceIdsForOccurrencePath(0, [10, 11])},
      {nodeId: 20, occurrencePath: [20], solidExpressId: null, instanceIds: [plate], inexact: true},
    ])
    const byNode = Object.fromEntries(captureVisibility(isolator).hiddenOccurrences.map((entry) => [entry.nodeId, entry]))
    expect(byNode[11].instanceIds).toBeUndefined()
    expect(byNode[20].instanceIds).toEqual([plate])
  })
})
