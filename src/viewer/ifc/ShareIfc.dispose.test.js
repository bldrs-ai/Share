// ShareIfc owns no engine (open-t200 slice 1b, design/tracks/open-t200/
// layering.md §4.2): the viewer build's idle ConwayEngine is a lease
// Containers/viewer.js holds, and each model's engine is a lease its session
// holds. Before 1b, ShareIfc#dispose closed every registered model's engine and
// its own, and aborted the loads still parsing into it (`engineLoads`); those
// were the viewer-owns-engines fault this slice removes. The static half of
// the rule (no engine constructed or closed in the source) is
// engine/EngineHost.guards.test.js.
import ShareIfc from './ShareIfc'
import ShareIfcManager from '../../engine/ShareIfcManager'


/** @return {object} the context surface ShareIfc reads */
function makeContext() {
  return {items: {ifcModels: [], pickableIfcModels: []}, getScene: () => ({add: jest.fn()})}
}


/** @return {object} an engine double that records closes */
function makeEngine() {
  const ifcAPI = {properties: {}}
  return {
    kind: 'mainThread',
    ifcAPI,
    // As ConwayEngine#makeManager: the viewer never names the Conway object.
    makeManager: () => new ShareIfcManager(ifcAPI),
    close: jest.fn(() => Promise.resolve()),
  }
}


describe('viewer/ifc/ShareIfc', () => {
  it('reads through the engine it is handed, and its manager over that engine\'s Conway object', () => {
    const engine = makeEngine()
    const ifc = new ShareIfc(makeContext(), {engine})
    expect(ifc.engine).toBe(engine)
    expect(ifc.loader.ifcManager.ifcAPI).toBe(engine.ifcAPI)
  })

  // open-t200 slice 2d: with one viewer for the page the viewer has no idle
  // engine, and every model reads its own properties.
  it('with no engine has no manager, and reads no properties', async () => {
    const ifc = new ShareIfc(makeContext())
    expect(ifc.loader.ifcManager).toBeNull()
    const expressID = 42
    expect(await ifc.getProperties(0, expressID)).toBeNull()
  })

  it('dispose closes no engine: neither a registered model\'s nor the one it was handed', () => {
    const engine = makeEngine()
    const modelEngine = makeEngine()
    const ifc = new ShareIfc(makeContext(), {engine})
    ifc.addIfcModel({engine: modelEngine})
    ifc.dispose()
    expect(modelEngine.close).not.toHaveBeenCalled()
    expect(engine.close).not.toHaveBeenCalled()
    // It lets go of what it held, so a disposed viewer keeps nothing alive.
    expect(ifc.engine).toBeNull()
    expect(ifc.loader).toBeNull()
  })

  it('tracks no load in flight: a load\'s engine is its session\'s lease', () => {
    const ifc = new ShareIfc(makeContext(), {engine: makeEngine()})
    expect(ifc.trackEngineLoad).toBeUndefined()
    expect(ifc.engineLoads).toBeUndefined()
  })
})
