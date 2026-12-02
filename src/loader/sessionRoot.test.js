// Everything an IFC or STEP load adds to a scene goes under its session's
// root (design/tracks/open-t200/layering.md §7 "2a"): its preview group, its
// streaming batches and its model, and the viewer's scene ends the load
// holding its own objects and exactly one root. Over the REAL Conway engine
// on the demo fixtures, through the one parse both formats share
// (ShareIfcLoader#parse), which hands the model over on the root and
// registers nothing itself (slice 2b). The GLB and splat halves are in Loader.test.js,
// where the mesh loaders' scaffolding lives.
import fs from 'fs'
import path from 'path'
import {IfcAPI} from '@bldrs-ai/conway/web-ifc'
import {ConwayEngine} from '../engine/ConwayEngine'
import {EngineEvent} from '../engine/Engine'
import {leaseOf} from '../engine/engineLease.fixture'
import {LOAD_PREVIEW_GROUP_KEY} from '../model/previewSelection'
import {MODEL_ROOT_KEY, modelsOfRoot} from '../model/loadEvents'
import {STREAMING_BATCHES_KEY} from '../model/streamingBatchPick'
import ShareIfcLoader from './ShareIfcLoader'
import {loadAddedToScene, makeViewerScene, nameOf} from './sessionRoot.fixture'


const FIXTURES = {
  ifc: path.resolve(__dirname, '../../public/index.ifc'),
  step: path.resolve(__dirname, '../../public/index.step'),
}
// A cold engine instantiation (a wasm compile) and a parse, under the
// pre-commit hook's full parallel Jest pass (engineContract.test.js has the
// measurements behind its own, larger, budget).
const TIMEOUT_MS = 120_000
// One triangle, as conway's parse-time preview channel sends it
// (model/parsePreviewMesh.js). The demo fixtures are too small for the
// channel to send any, so the engine is made to send this one at the index,
// while the parse runs, so that the preview group is part of what is pinned.
const PREVIEW_PAYLOAD = Object.freeze({
  expressID: 1,
  geometryExpressID: 2,
  color: {x: 0.5, y: 0.5, z: 0.5, w: 1},
  flatTransformation: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  vertexData: new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1]),
  indexData: new Uint32Array([0, 1, 2]),
})


describe.each(['ifc', 'step'])('loader/session root, on index.%s', (format) => {
  let consoleSpies

  beforeAll(() => {
    // conway's Init and open announce themselves on console.log, the load's
    // boundary lines go to console.info, and conway notes the demo STEP's
    // shimmed lines on console.warn; none of them is this test's subject.
    consoleSpies = ['log', 'info', 'warn'].map((name) =>
      jest.spyOn(console, name).mockImplementation(() => undefined))
  })

  afterAll(() => consoleSpies.forEach((spy) => spy.mockRestore()))

  it('adds everything under its root, and leaves the scene its own objects and that root', async () => {
    const {scene, own, root, ifc} = makeViewerScene()
    const loader = new ShareIfcLoader({ifc})
    loader.type = format
    const engine = new ConwayEngine({ifcAPI: new IfcAPI()})
    engine.on(EngineEvent.INDEXED, () => engine.emit_(EngineEvent.PREVIEW, {payload: PREVIEW_PAYLOAD}))
    const port = {acquire: () => Promise.resolve(leaseOf(engine))}
    // What the load put straight in the scene, and under its root, as it
    // went: the preview group and the streaming batches are gone by its end.
    const sceneAdds = []
    const rootAdds = []
    const sceneAdd = scene.add.bind(scene)
    const rootAdd = root.add.bind(root)
    scene.add = (obj) => sceneAdds.push(obj) && sceneAdd(obj)
    // Classified as added: a builder withdraws its streaming offer at finalize.
    root.add = (obj) => rootAdds.push({
      obj,
      isStreaming: obj.userData?.[STREAMING_BATCHES_KEY] !== undefined,
      isPreview: obj.userData?.[LOAD_PREVIEW_GROUP_KEY] === true,
    }) && rootAdd(obj)
    let atFirstMesh = null
    try {
      const model = await loader.parse(new Uint8Array(fs.readFileSync(FIXTURES[format])), () => null, (e) => {
        throw e
      }, {
        engine: port,
        root,
        onFirstMesh: () => {
          atFirstMesh = loadAddedToScene(scene, own)
        },
      })

      expect(model).toBeTruthy()
      expect(sceneAdds.map(nameOf)).toEqual([])
      expect(atFirstMesh).toEqual([MODEL_ROOT_KEY])
      expect(loadAddedToScene(scene, own)).toEqual([MODEL_ROOT_KEY])
      expect(model.parent === root).toBe(true)
      // Handed over on the root, registered by nothing in the loader: the
      // viewer showing the root registers it (layering.md §7 "2b").
      expect(modelsOfRoot(root).length === 1 && modelsOfRoot(root)[0] === model).toBe(true)
      expect(ifc.context.items.ifcModels).toHaveLength(0)
      // Not vacuous: the load did put a preview group and streaming batches
      // somewhere, under the root, and took the preview group down again.
      const previewGroups = rootAdds.filter((add) => add.isPreview).map((add) => add.obj)
      expect(previewGroups).toHaveLength(1)
      expect(previewGroups[0].parent === null).toBe(true)
      expect(rootAdds.some((add) => add.isStreaming)).toBe(true)
    } finally {
      await engine.close()
    }
  }, TIMEOUT_MS)
})
