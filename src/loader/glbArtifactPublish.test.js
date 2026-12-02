import {DROPPED_STATE, makeLoadContext} from './loadContext'
import {beginGlbArtifactLoad, publishGlbArtifact} from './glbArtifactPublish'
import {makeTestState} from './loadState.fixture'


const ARTIFACT_A = {
  cacheKeyArgs: {ns1: 'gh-a', ns2: 'repo', ns3: 'main', sourcePath: 'a.ifc', sourceHash: 'sha-a'},
  schemaVer: '0.21.0-batched',
  writtenAt: 1,
}


/**
 * The `glbArtifact` slot is written by two producers that outlive the load
 * that started them — the fire-and-forget cache writer and the OPFS cache
 * reader — so an in-app switch to a second model can be overtaken by the
 * first model's publish. That is the download the Export section then hands
 * the user (design/new/glb-export-premium.md §1.2). Both publish through
 * their own load's state writer (`ctx.state`); that a run which is no longer
 * current writes nothing is the session's, and is tested there
 * (session/modelSession.test.js, open-t200 slice 3a).
 */
describe('glbArtifactPublish', () => {
  it('publishes for the load that is still current', () => {
    const state = makeTestState()
    beginGlbArtifactLoad(state)

    expect(publishGlbArtifact(state, ARTIFACT_A)).toBe(true)
    expect(state.get('glbArtifact')).toBe(ARTIFACT_A)
  })

  it('clears the slot when a load begins', () => {
    const state = makeTestState()
    publishGlbArtifact(state, ARTIFACT_A)

    beginGlbArtifactLoad(state)

    expect(state.get('glbArtifact')).toBeNull()
  })

  it('reports a publish its run\'s writer dropped', () => {
    // The user left the model, or a new run of it began, before the writer
    // finished.
    const state = makeTestState()
    beginGlbArtifactLoad(state)
    state.isCurrent = false

    expect(publishGlbArtifact(state, ARTIFACT_A)).toBe(false)
    expect(state.get('glbArtifact')).toBeNull()
  })

  it('refuses a nested load\'s publish, leaving the outer load\'s artifact alone', () => {
    // `BLDLoader.parse` loads each object of a .bld assembly through its own
    // `load()`, under its parent's `child` context. Those loads have a cache
    // artifact each; the assembly on screen has none, and the last child to
    // finish must not become what "Download GLB" hands out.
    const state = makeTestState()
    const outer = makeLoadContext({state})
    publishGlbArtifact(outer.state, ARTIFACT_A)
    const child = outer.child({root: null, modelKey: 'a.ifc'})

    beginGlbArtifactLoad(child.state)
    expect(publishGlbArtifact(child.state, {...ARTIFACT_A, writtenAt: 2})).toBe(false)
    expect(child.state).toBe(DROPPED_STATE)
    expect(state.get('glbArtifact')).toBe(ARTIFACT_A)
  })
})
