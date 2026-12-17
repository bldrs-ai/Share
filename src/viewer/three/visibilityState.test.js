/* eslint-disable no-magic-numbers */
// Real three.js and a real IfcIsolator, as tools/viewTools.step.test.js has
// them: the harness below mocks ShareViewer's heavy dependencies, these two
// among them, and the explicit factories here win, so the batches are real
// BatchedMeshes and hide / isolate run the isolator's real masking.
jest.mock('three', () => jest.requireActual('three'))
jest.mock('./IfcIsolator', () => jest.requireActual('./IfcIsolator'))
import '../../../__mocks__/shareViewerTestHarness'
import {applyVisibilityHash, writeVisibilityHash} from '../../Components/Residency/visibilityHash'
import {loadFixture, makeModel, makeReusedStepModel, makeStepModel, visibleProducts} from '../../tools/tools.fixture'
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


/**
 * Hides inside an isolation (#2546) reach the screen the same way by every
 * path (model-display-controls.md §6.5): a cold link (`#d:` written by the
 * sender, read on a fresh load) and a return (the kept view state put back on
 * a fresh load) show the same set as the sender, and ending the isolation on
 * each keeps the hide.
 */
describe('viewer/three/visibilityState: a hide inside an isolation, by link and by return', () => {
  /**
   * @param {object} sender fixture with its state built
   * @param {Function} build the fixture builder
   * @param {Function} shown what a fixture draws
   * @return {Promise<object>} `{linked, returned}` fixtures
   */
  async function bothWays(sender, build, shown) {
    const location = {hash: '', pathname: '/', search: ''}
    writeVisibilityHash(location, sender.viewer)
    const linked = await load(build)
    expect(applyVisibilityHash(location, linked.viewer, linked.tree)).toEqual([])
    const returned = await load(build)
    restoreVisibility(returned.viewer.isolator, captureVisibility(sender.viewer.isolator))
    expect(shown(linked)).toEqual(shown(sender))
    expect(shown(returned)).toEqual(shown(sender))
    return {linked, returned, location}
  }


  it('IFC: isolate a storey, hide a wall in it; both ways show it, and end isolation keeps the hide', async () => {
    const sender = await load(() => makeModel())
    const {isolator} = sender.viewer
    isolator.isolateElementsById([10])
    isolator.hideElementsById([100])
    expect(visibleProducts(sender.batch)).toEqual([101, 102, 103])
    const {linked, returned, location} = await bothWays(sender, () => makeModel(), (f) => visibleProducts(f.batch))
    expect(location.hash).toBe('#d:hide=e100,iso=e10')
    for (const fixture of [sender, linked, returned]) {
      fixture.viewer.isolator.resetTempIsolation()
      expect(visibleProducts(fixture.batch)).toEqual([101, 102, 103, 200, 201, 202])
    }
    // Show all takes every rule, the isolation's too.
    for (const fixture of [sender, linked, returned]) {
      fixture.viewer.isolator.isolateElementsById([10])
      fixture.viewer.isolator.unHideAllElements()
      expect(fixture.viewer.isolator.tempIsolationModeOn).toBe(false)
      expect(visibleProducts(fixture.batch)).toEqual([100, 101, 102, 103, 200, 201, 202])
    }
  })


  it('IFC: an element shown under a hidden storey, inside an isolation, three deep', async () => {
    const sender = await load(() => makeModel())
    const {isolator} = sender.viewer
    isolator.isolateElementsById([3])
    isolator.hideElementsById([10])
    isolator.unHideElementsById([101])
    expect(visibleProducts(sender.batch)).toEqual([101, 200, 201, 202])
    await bothWays(sender, () => makeModel(), (f) => visibleProducts(f.batch))
  })


  // Review of #2604, round 4: an isolation is a mask over the user's rules.
  // A tree selection of a container names it with every part under it, and
  // the isolation keeps them all; a hide on a container inside and a show
  // under it hold, on the sender, by link and by return (the reviewer's
  // round-trip check, kept as a guard: the link names every id isolated).
  it('IFC: a container isolated with its parts, a storey hidden inside and a wall shown under it', async () => {
    const sender = await load(() => makeModel())
    const {isolator} = sender.viewer
    isolator.isolateElementsById([3, 10, 100, 101, 102, 103, 20, 200, 201, 202])
    isolator.hideElementsById([10])
    isolator.unHideElementsById([101])
    expect(visibleProducts(sender.batch)).toEqual([101, 200, 201, 202])
    const {linked, returned, location} = await bothWays(sender, () => makeModel(), (f) => visibleProducts(f.batch))
    expect(location.hash).toBe('#d:hide=e10,show=e101,iso=e3+e10+e100+e101+e102+e103+e20+e200+e201+e202')
    for (const fixture of [sender, linked, returned]) {
      fixture.viewer.isolator.resetTempIsolation()
      expect(visibleProducts(fixture.batch)).toEqual([101, 200, 201, 202])
    }
  })


  // Review of #2604, round 6. A link's selection is in the store before its
  // visibility is applied (CadView#applyViewTerms). Break-it: prune the
  // selection by the user's hides before the isolation is on
  // (IfcIsolator#applyVisibilityRules), and the wall isolated under its
  // hidden storey opens drawn with nothing selected.
  it('IFC: a wall isolated under its hidden storey stays selected by link; one hidden outside it does not', async () => {
    const sender = await load(() => makeModel())
    sender.viewer.isolator.hideElementsById([10])
    sender.viewer.isolator.isolateElementsById([100])
    expect(visibleProducts(sender.batch)).toEqual([100])
    const location = {hash: '', pathname: '/', search: ''}
    writeVisibilityHash(location, sender.viewer)
    expect(location.hash).toBe('#d:hide=e10,iso=e100')

    const linked = await load(() => makeModel())
    const port = linked.viewer.isolator.statePort
    // 100 is drawn by the isolation; 101 is under the hidden storey and
    // outside the isolation; 200 is only outside the isolation.
    port.set({selectedElements: [100, 101, 200]})
    expect(applyVisibilityHash(location, linked.viewer, linked.tree)).toEqual([])
    expect(visibleProducts(linked.batch)).toEqual([100])
    expect(port.get().selectedElements).toEqual([100, 200])
  })


  // Break-it: have Show on a row outside the isolation add a `show` rule
  // again (visibilityRules.js#show), and the link carries `show=e200` and
  // the next isolation draws it.
  it('IFC: a wall shown from outside the isolation joins it, by link and by return, and ends with it', async () => {
    const sender = await load(() => makeModel())
    const {isolator} = sender.viewer
    isolator.isolateElementsById([10])
    isolator.unHideElementsById([200])
    expect(visibleProducts(sender.batch)).toEqual([100, 101, 102, 103, 200])
    const {linked, returned, location} = await bothWays(sender, () => makeModel(), (f) => visibleProducts(f.batch))
    expect(location.hash).toBe('#d:iso=e10+e200')
    for (const fixture of [sender, linked, returned]) {
      fixture.viewer.isolator.resetTempIsolation()
      expect(visibleProducts(fixture.batch)).toEqual([100, 101, 102, 103, 200, 201, 202])
      fixture.viewer.isolator.isolateElementsById([20])
      expect(visibleProducts(fixture.batch)).toEqual([200, 201, 202])
    }
  })


  it('STEP: a plate shown from outside the isolation joins it, by link and by return', async () => {
    const sender = await load(() => makeStepModel())
    const {isolator} = sender.viewer
    isolator.isolateOccurrences([{nodeId: 10, occurrencePath: [10], solidExpressId: null}])
    isolator.unHideOccurrences([{nodeId: 20, occurrencePath: [20], solidExpressId: null}])
    expect(drawn(sender)).toEqual(['100@10/11', '100@10/12', '200@20'])
    const {linked, returned, location} = await bothWays(sender, () => makeStepModel({order: [3, 2, 1, 0]}), drawn)
    expect(location.hash).toBe('#d:iso=o10+o20')
    for (const fixture of [sender, linked, returned]) {
      fixture.viewer.isolator.resetTempIsolation()
      expect(drawn(fixture)).toEqual(['100@10/11', '100@10/12', '200@20', '500@'])
    }
  })


  it('STEP: isolate an assembly, hide one bolt in it; both ways show it, and end isolation keeps the hide', async () => {
    const sender = await load(() => makeStepModel())
    const {isolator} = sender.viewer
    isolator.isolateOccurrences([{nodeId: 10, occurrencePath: [10], solidExpressId: null}])
    expect(drawn(sender)).toEqual(['100@10/11', '100@10/12'])
    isolator.hideOccurrences([{nodeId: 11, occurrencePath: [10, 11], solidExpressId: null,
      instanceIds: sender.viewer.getInstanceIdsForOccurrencePath(0, [10, 11])}])
    expect(drawn(sender)).toEqual(['100@10/12'])
    const {linked, returned, location} = await bothWays(sender, () => makeStepModel({order: [3, 2, 1, 0]}), drawn)
    expect(location.hash).toBe('#d:hide=o10.11,iso=o10')
    for (const fixture of [sender, linked, returned]) {
      fixture.viewer.isolator.resetTempIsolation()
      expect(drawn(fixture)).toEqual(['100@10/12', '200@20', '500@'])
    }
  })


  it('STEP: everything inside the isolation hidden still comes back as the sender\'s isolation', async () => {
    const sender = await load(() => makeStepModel())
    const {isolator} = sender.viewer
    isolator.isolateOccurrences([{nodeId: 20, occurrencePath: [20], solidExpressId: null}])
    isolator.hideOccurrences([{nodeId: 20, occurrencePath: [20], solidExpressId: null,
      instanceIds: sender.viewer.getInstanceIdsForOccurrencePath(0, [20])}])
    expect(drawn(sender)).toEqual([])
    const {linked, returned} = await bothWays(sender, () => makeStepModel(), drawn)
    for (const fixture of [linked, returned]) {
      expect(fixture.viewer.isolator.tempIsolationModeOn).toBe(true)
    }
  })
})


/**
 * A layer switched off (#2609, model-display-controls.md §6.3d): the link
 * carries what is drawn, so a recipient sees the sender's view with nothing
 * held off; a return puts the view back as it was left, the layer held and
 * off, so switching it on shows what the sender had on. The one input in
 * which the two paths differ (`IfcIsolator#applyVisibilityRules`'s `off`).
 */
describe('viewer/three/visibilityState: a layer switched off, by link and by return', () => {
  /**
   * @param {object} sender fixture with its state built
   * @param {Function} build the fixture builder
   * @param {Function} shown what a fixture draws
   * @return {Promise<object>} `{linked, returned, location}`
   */
  async function bothWays(sender, build, shown) {
    const location = {hash: '', pathname: '/', search: ''}
    writeVisibilityHash(location, sender.viewer)
    const linked = await load(build)
    expect(applyVisibilityHash(location, linked.viewer, linked.tree)).toEqual([])
    const returned = await load(build)
    restoreVisibility(returned.viewer.isolator, captureVisibility(sender.viewer.isolator))
    expect(shown(linked)).toEqual(shown(sender))
    expect(shown(returned)).toEqual(shown(sender))
    return {linked, returned, location}
  }


  // Break-it: write `iso=` while the isolation is off (visibilityRefs), and
  // the recipient sees an isolation the sender doesn't.
  it('IFC: the isolation off, a hide made inside it on', async () => {
    const sender = await load(() => makeModel())
    const {isolator} = sender.viewer
    isolator.isolateElementsById([10])
    isolator.hideElementsById([100])
    isolator.setIsolationOn(false)
    expect(visibleProducts(sender.batch)).toEqual([101, 102, 103, 200, 201, 202])
    const {linked, returned, location} = await bothWays(sender, () => makeModel(), (f) => visibleProducts(f.batch))
    expect(location.hash).toBe('#d:hide=e100')
    expect(linked.viewer.isolator.isIsolationOff()).toBe(false)
    // Break-it: drop `off` from restoreVisibility, and the return comes back
    // isolated (the visible-set check above goes red first).
    expect(returned.viewer.isolator.isIsolationOff()).toBe(true)
    returned.viewer.isolator.setIsolationOn(true)
    sender.viewer.isolator.setIsolationOn(true)
    expect(visibleProducts(returned.batch)).toEqual([101, 102, 103])
    expect(visibleProducts(sender.batch)).toEqual([101, 102, 103])
  })


  it('IFC: the hides off, the isolation on', async () => {
    const sender = await load(() => makeModel())
    const {isolator} = sender.viewer
    isolator.isolateElementsById([10])
    isolator.hideElementsById([100])
    isolator.setHidesOn(false)
    expect(visibleProducts(sender.batch)).toEqual([100, 101, 102, 103])
    const {linked, returned, location} = await bothWays(sender, () => makeModel(), (f) => visibleProducts(f.batch))
    expect(location.hash).toBe('#d:iso=e10')
    expect(linked.viewer.isolator.areHidesOff()).toBe(false)
    expect(returned.viewer.isolator.areHidesOff()).toBe(true)
    returned.viewer.isolator.setHidesOn(true)
    expect(visibleProducts(returned.batch)).toEqual([101, 102, 103])
  })


  // A return puts back the selection the sender had: switching a layer off
  // never prunes it, so the restore's prune (applyVisibilityRules) reads what
  // is drawn after the hides are put back off and before the isolation is.
  // Break-it: prune before `setHidesOn(false)`, and wall 100, selected with
  // the hides off, is dropped; prune after `setIsolationOn(false)`, and wall
  // 100, selected while isolated under its hidden storey, is dropped.
  it('IFC: a return keeps the selection made with a layer off, or before it', async () => {
    const hidesOff = await load(() => makeModel())
    hidesOff.viewer.isolator.hideElementsById([100])
    hidesOff.viewer.isolator.setHidesOn(false)
    const isolationOff = await load(() => makeModel())
    isolationOff.viewer.isolator.hideElementsById([10])
    isolationOff.viewer.isolator.isolateElementsById([100])
    isolationOff.viewer.isolator.setIsolationOn(false)
    expect(visibleProducts(isolationOff.batch)).toEqual([200, 201, 202])
    for (const sender of [hidesOff, isolationOff]) {
      const returned = await load(() => makeModel())
      const port = returned.viewer.isolator.statePort
      port.set({selectedElements: [100]})
      restoreVisibility(returned.viewer.isolator, captureVisibility(sender.viewer.isolator))
      expect(visibleProducts(returned.batch)).toEqual(visibleProducts(sender.batch))
      expect(port.get().selectedElements).toEqual([100])
    }
  })


  // Break-it: write the occurrence hides while they are off
  // (visibilityRefs), and the recipient sees a bolt hidden the sender sees.
  it('STEP: a bolt hidden, the hides off', async () => {
    const sender = await load(() => makeStepModel())
    const {isolator} = sender.viewer
    isolator.hideOccurrences([{nodeId: 11, occurrencePath: [10, 11], solidExpressId: null,
      instanceIds: sender.viewer.getInstanceIdsForOccurrencePath(0, [10, 11])}])
    const all = ['100@10/11', '100@10/12', '200@20', '500@']
    expect(drawn(sender)).toEqual(['100@10/12', '200@20', '500@'])
    isolator.setHidesOn(false)
    expect(drawn(sender)).toEqual(all)
    const {linked, returned, location} = await bothWays(sender, () => makeStepModel({order: [3, 2, 1, 0]}), drawn)
    expect(location.hash).toBe('')
    expect(linked.viewer.isolator.areHidesOff()).toBe(false)
    expect(returned.viewer.isolator.areHidesOff()).toBe(true)
    returned.viewer.isolator.setHidesOn(true)
    expect(drawn(returned)).toEqual(['100@10/12', '200@20', '500@'])
  })

  it('STEP: an occurrence isolation off, a bolt hidden inside it on; then on again', async () => {
    const sender = await load(() => makeStepModel())
    const {isolator} = sender.viewer
    isolator.isolateOccurrences([{nodeId: 10, occurrencePath: [10], solidExpressId: null}])
    isolator.hideOccurrences([{nodeId: 11, occurrencePath: [10, 11], solidExpressId: null,
      instanceIds: sender.viewer.getInstanceIdsForOccurrencePath(0, [10, 11])}])
    isolator.setIsolationOn(false)
    expect(drawn(sender)).toEqual(['100@10/12', '200@20', '500@'])
    const {returned, location} = await bothWays(sender, () => makeStepModel({order: [3, 2, 1, 0]}), drawn)
    expect(location.hash).toBe('#d:hide=o10.11')
    returned.viewer.isolator.setIsolationOn(true)
    expect(drawn(returned)).toEqual(['100@10/12'])
    // And the hides off under the isolation: both bolts.
    returned.viewer.isolator.setHidesOn(false)
    expect(drawn(returned)).toEqual(['100@10/11', '100@10/12'])
  })
})
