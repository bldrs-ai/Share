
// One contract for every `Engine` (Engine.js; design/tracks/open-t200/layering.md
// §7 "1a"): the same suite against a ConwayEngine and a WorkerEngine on the
// in-process transport, over the REAL Conway engine, on both demo fixtures,
// `public/index.ifc` and `public/index.step`. What the two engines send and
// answer must be the same, or `ShareIfcLoader#parse`'s one path would build
// two different models:
//   - the events: `indexed` before the first `batch`, `done` last, and the
//     same sequence of everything but progress on both, a run of batches
//     counted once (a batch ends on a wall-clock budget, so their count is
//     the machine's);
//   - every batch's placements, field for field, STEP's occurrence paths
//     included (a field one engine dropped is a difference here);
//   - the reads: `tree`, `properties` of a known element, `propertySets`,
//     `itemsOfType`;
//   - the `done` summary the load reads after the build (statistics but for
//     the timings, the coordination and applied matrices, the unit scale),
//     and what the parse stamped from it on the model (its matrix, its
//     applied frame);
//   - `close()` twice, on an open model, closes it once;
//   - and the GLB artifact the load writes (the cache writer, run over each
//     engine's model and capture) has one SHA-256 through either engine,
//     which engine-worker.md §7.1 had only checked by hand, on PSB.
// The worker's in-process transport runs the worker's own handler, protocol
// and stream encoding (transports.js), so this is the worker's code, not a
// stand-in for it; only the thread is not.
//
// jsdom, not the node environment layering.md §7 names: the parse's import
// chain reaches the store (loadProgress.js → useStore), which needs a
// `window`. Conway runs the same in either.
import fs from 'fs'
import path from 'path'
import {createHash} from 'crypto'
import {Scene} from 'three'
import {IfcAPI} from '@bldrs-ai/conway/web-ifc'
import EntityTypesAP214 from '@bldrs-ai/conway/src/AP214E3_2010/AP214E3_2010_gen/entity_types_ap214.gen'
import {ConwayEngine} from './ConwayEngine'
import {EngineEvent} from './Engine'
import {WorkerEngine} from './WorkerEngine'
import {createEngineHandler} from './engineHandler'
import {forEachVectorItem} from './conwayVector'
import {makeInProcessTransport} from './transports'
import ShareIfcLoader from '../loader/ShareIfcLoader'
import {exportAndCacheGlb} from '../loader/glbExport'
import {localCacheKey} from '../loader/sourceCacheKey'
import {decorateShareModel, inferModelCapabilities} from '../model/ShareModel'
import {createModelRoot} from '../model/loadEvents'
import {leaseOf} from './engineLease.fixture'
import {gridFrameOf, gridLinePositions, validGridRecords} from '../viewer/display/gridMode'


const mockWriteGlbBytesToOPFS = jest.fn()
jest.mock('../OPFS/utils', () => ({
  ...jest.requireActual('../OPFS/utils'),
  writeGlbBytesToOPFS: (...args) => mockWriteGlbBytesToOPFS(...args),
}))


// index.ifc's IfcSite RefLatitude, and the same in degrees (Share#2412).
// eslint-disable-next-line no-magic-numbers
const INDEX_SITE_LATITUDE = [46, 54, 0, 0]
const INDEX_SITE_LATITUDE_DEG = 46.9
const DEG_DIGITS = 12

const FIXTURES = {
  ifc: path.resolve(__dirname, '../../public/index.ifc'),
  step: path.resolve(__dirname, '../../public/index.step'),
}
// Two cold engine instantiations (wasm compiles) and two parses per format,
// then the cache writer twice: about 20 s alone, but well past 120 s under
// the pre-commit hook's full parallel Jest pass on a busy 4-core machine
// (review of #2417, N4), where real Conway competes with every other suite.
const TIMEOUT_MS = 300_000


/**
 * An engine's event sequence with each run of consecutive `batch` events
 * folded into one. How many batches a load is cut into is not part of the
 * contract: conway's AP214 pump ends a call at a wall-clock budget as well as
 * at the batch size (`AP214_PUMP_BATCH_BUDGET_MS`, 50 ms, in
 * `compat/web-ifc/ifc_api_proxy_ap214.js#pumpDemandUnits_`), so a slower or
 * busier engine cuts the same stream into more batches. N's CI (#2416) saw
 * the worker deliver index.step's geometry in one batch where the page used
 * two. What must agree is the order of the kinds of event and the placements
 * the batches carry, concatenated, which the placements case compares.
 *
 * @param {Array<string>} events
 * @return {Array<string>}
 */
function collapseBatches(events) {
  return events.filter((ev, at) => ev !== EngineEvent.BATCH || events[at - 1] !== EngineEvent.BATCH)
}


// Every CloseModel either engine makes, by model handle.
const closeModelCalls = []


/** Conway's IfcAPI, counting its CloseModel calls. */
class CountingIfcAPI extends IfcAPI {
  /**
   * @param {number} modelID
   * @return {*} what Conway's returns
   */
  CloseModel(modelID) {
    closeModelCalls.push(modelID)
    return super.CloseModel(modelID) // eslint-disable-line new-cap
  }
}


/** @return {Promise<ConwayEngine>} the page's engine, as a main-thread load gets it */
function conwayEngine() {
  return Promise.resolve(new ConwayEngine({ifcAPI: new CountingIfcAPI()}))
}


/** @return {Promise<WorkerEngine>} the worker's engine, on the in-process transport */
async function workerEngine() {
  const engine = new WorkerEngine(makeInProcessTransport((post) =>
    createEngineHandler({loadIfcAPI: () => Promise.resolve(CountingIfcAPI), post})))
  await engine.init()
  return engine
}


const MAT4_ELEMENTS = 16

// The summary's timings, which differ run to run whichever engine ran.
const TIMING_GETTERS = ['getTotalTime', 'getGeometryTime', 'getParseTime']


/**
 * What the load reads off an engine's `done` summary (ShareIfcLoader#parse's
 * tail), without the timings and the engine's own bookkeeping (wasm bytes,
 * pump time, the worker's source-policy and sidecar fields).
 *
 * @param {object} summary
 * @return {object}
 */
function readsOfSummary(summary) {
  const statistics = {...summary.statistics}
  for (const getter of TIMING_GETTERS) {
    delete statistics[getter]
  }
  return {
    statistics,
    coordinationMatrix: summary.coordinationMatrix,
    appliedCoordination: summary.appliedCoordination,
    linearScalingFactor: summary.linearScalingFactor,
    // Where the file says it is (Share#2412).
    ifcSiteReference: summary.ifcSiteReference,
  }
}


/**
 * Every placement of a batch, flattened and as plain data, so the two
 * engines' batches compare field for field: conway's own FlatMeshes from the
 * page's engine (Embind vectors and all), the decoded columns from a worker.
 *
 * @param {Array<object>} flatMeshes a `batch` event's
 * @return {Array<object>}
 */
function placementsOf(flatMeshes) {
  const out = []
  for (const flatMesh of flatMeshes) {
    forEachVectorItem(flatMesh.geometries, (placed) => {
      const row = {
        parent: flatMesh.expressID,
        geometryExpressID: placed.geometryExpressID,
        transform: Array.from(placed.flatTransformation),
      }
      if (placed.color) {
        row.color = {x: placed.color.x, y: placed.color.y, z: placed.color.z, w: placed.color.w}
      }
      if (placed.occurrencePath !== undefined && placed.occurrencePath !== null) {
        const pathIds = []
        forEachVectorItem(placed.occurrencePath, (id) => pathIds.push(id))
        row.occurrencePath = pathIds
      }
      out.push(row)
    })
  }
  return out
}


/**
 * Load one fixture through `ShareIfcLoader#parse` on the engine `make`
 * makes, recording what the engine sent, then read the model back and write
 * its GLB artifact. The parse is handed the engine as its lease's (through
 * an engine port that hands out that one engine): it is the same code
 * whichever engine it gets, which is the point.
 *
 * @param {function(): Promise<object>} make
 * @param {'ifc'|'step'} format
 * @return {Promise<object>} `{engine, events, placements, reads, artifactSha256}`
 */
async function loadOn(make, format) {
  const engine = await make()
  const events = []
  const placements = []
  let summary = null
  for (const ev of Object.values(EngineEvent)) {
    engine.on(ev, (msg) => {
      if (ev !== EngineEvent.PROGRESS && ev !== EngineEvent.LOG) {
        events.push(ev)
      }
      if (ev === EngineEvent.BATCH) {
        placements.push(...placementsOf(msg.flatMeshes))
      }
    })
  }
  engine.on(EngineEvent.DONE, (msg) => {
    summary = msg.summary
  })
  // The load streams under its session's root, in a viewer's scene
  // (layering.md §7 "2a"), so it takes the streamed path a page load takes.
  const root = createModelRoot()
  new Scene().add(root)
  const ifc = {
    ifcLastError: null,
    addIfcModel: () => undefined,
    context: {items: {ifcModels: []}},
  }
  const loader = new ShareIfcLoader({ifc})
  loader.type = format
  // The host decides which engine a load gets (EngineHost#acquire); here the
  // port hands out either, and the parse does not ask which it got.
  const port = {acquire: () => Promise.resolve(leaseOf(engine))}
  const bytes = new Uint8Array(fs.readFileSync(FIXTURES[format]))
  // Before the parse: a worker's open transfers (detaches) a bytes source.
  const sourceBytes = bytes.byteLength
  const model = await loader.parse(bytes, () => null, (e) => {
    throw e
  }, {engine: port, root})
  expect(model, `${format} on ${engine.kind}: the parse built a model`).toBeTruthy()
  expect(model.engine).toBe(engine)
  const fromSummary = {
    ...readsOfSummary(summary),
    // What the parse stamped from it, so a value the alias misread shows too.
    modelMatrix: Array.from(model.matrix.elements),
    modelAppliedCoordination: model.userData.appliedCoordination,
    modelEarthFrame: model.userData.earthFrame,
  }

  const tree = await engine.tree({mode: 'names', includeSolids: true})
  const leaf = firstLeaf(tree)
  const properties = await engine.properties(leaf.expressID, {recursive: true})
  const reads = {
    tree,
    properties,
    propertySets: await engine.propertySets(leaf.expressID, {recursive: true}),
    // By numeric type, which is what every schema's type index takes: an
    // IFC record carries its code, an AP214 record its entity name, which
    // that schema's table maps (its index refuses the name itself).
    itemsOfType: await engine.itemsOfType(
      typeof properties.type === 'number' ? properties.type : EntityTypesAP214[properties.type]),
  }

  // The cache writer, as Loader.js#load schedules it: over the decorated
  // model, its captures run in the model's engine.
  decorateShareModel(model, format)
  Object.assign(model.capabilities, inferModelCapabilities(model))
  mockWriteGlbBytesToOPFS.mockReset().mockResolvedValue(true)
  const ok = await exportAndCacheGlb({
    model,
    kindLabel: 'local',
    cacheKeyArgs: localCacheKey({filePath: `index.${format}`, contentSha: 'contract'}),
    // A worker's re-made in this realm: jsdom's `instanceof Uint8Array`
    // refuses the Node-realm array the in-process transport's
    // `structuredClone` hands back (a browser has one realm), and the writer
    // would then drop the element properties as absent
    // (injectGlbExtensions.js). The page engine's is passed as it is, so a
    // wrong type from ConwayEngine#capture would show here.
    capture: (opts) => engine.capture(opts).then((captured) => (engine.kind === 'mainThread' ? captured : {
      ...captured,
      elementProperties: captured.elementProperties ? new Uint8Array(captured.elementProperties) : null,
    })),
    modelID: model.modelID,
    sourceBytes,
  })
  expect(ok, `${format} on ${engine.kind}: the writer wrote`).toBe(true)
  const written = mockWriteGlbBytesToOPFS.mock.calls[0][0]
  const artifactSha256 = createHash('sha256').update(written).digest('hex')
  if (process.env.BLDRS_DUMP_ARTIFACT) {
    fs.writeFileSync(`${process.env.BLDRS_DUMP_ARTIFACT}-${format}-${engine.kind}.bin`, written)
  }
  return {engine, events, placements, reads, fromSummary, artifactSha256}
}


/**
 * @param {object} node a spatial tree node
 * @return {object} the first node with no children, depth first
 */
function firstLeaf(node) {
  return node.children?.length ? firstLeaf(node.children[0]) : node
}


describe.each(['ifc', 'step'])('engine/contract on index.%s', (format) => {
  let consoleLog
  let consoleInfo
  let consoleWarn
  let onPage
  let onWorker

  beforeAll(async () => {
    // conway's Init and open announce themselves on console.log, and the
    // load's boundary lines (the pump, the parse, the writer) on
    // console.info; none of them is this test's subject.
    consoleLog = jest.spyOn(console, 'log').mockImplementation(() => undefined)
    consoleInfo = jest.spyOn(console, 'info').mockImplementation(() => undefined)
    // conway's own notes on the demo STEP (a shimmed line flattener, a
    // missing raw line), the same from either engine.
    consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    onPage = await loadOn(conwayEngine, format)
    onWorker = await loadOn(workerEngine, format)
  }, TIMEOUT_MS)

  afterAll(async () => {
    await onPage?.engine.close()
    await onWorker?.engine.close()
    consoleLog.mockRestore()
    consoleInfo.mockRestore()
    consoleWarn.mockRestore()
  })

  it('sends indexed before the first batch and done last, the same sequence on both engines', () => {
    for (const {events} of [onPage, onWorker]) {
      expect(events.indexOf(EngineEvent.INDEXED)).toBeGreaterThanOrEqual(0)
      expect(events.indexOf(EngineEvent.INDEXED)).toBeLessThan(events.indexOf(EngineEvent.BATCH))
      expect(events[events.length - 1]).toBe(EngineEvent.DONE)
    }
    expect(collapseBatches(onWorker.events)).toEqual(collapseBatches(onPage.events))
  })

  it('streams the same placements, field for field', () => {
    expect(onPage.placements.length).toBeGreaterThan(0)
    expect(onWorker.placements).toEqual(onPage.placements)
  })

  it('ends with the same done summary, and stamps the same frame on the model', () => {
    expect(onPage.fromSummary.coordinationMatrix).toHaveLength(MAT4_ELEMENTS)
    expect(onPage.fromSummary.statistics.getProductCount).toBeGreaterThan(0)
    expect(onWorker.fromSummary).toEqual(onPage.fromSummary)
  })

  it('places the model on Earth the same way on either engine', () => {
    if (format === 'ifc') {
      // index.ifc's IfcSite: 46°54' N, 8°15' E.
      expect(onPage.fromSummary.ifcSiteReference.RefLatitude).toEqual(INDEX_SITE_LATITUDE)
      expect(onPage.fromSummary.modelEarthFrame.lat).toBeCloseTo(INDEX_SITE_LATITUDE_DEG, DEG_DIGITS)
    } else {
      // A STEP file has no IfcSite; neither engine invents one.
      expect(onPage.fromSummary.ifcSiteReference).toBeNull()
      expect(onPage.fromSummary.modelEarthFrame).toBeUndefined()
    }
    expect(onWorker.fromSummary.modelEarthFrame).toEqual(onPage.fromSummary.modelEarthFrame)
  })

  it('answers the same reads', () => {
    expect(onPage.reads.tree.expressID).toBeGreaterThan(0)
    expect(onWorker.reads).toEqual(onPage.reads)
  })

  it('writes one GLB artifact, byte for byte, whichever engine parsed it', () => {
    expect(onWorker.artifactSha256).toBe(onPage.artifactSha256)
  })

  it('close() twice, on an open model, closes it once', async () => {
    for (const make of [conwayEngine, workerEngine]) {
      const engine = await make()
      await engine.open({bytes: new Uint8Array(fs.readFileSync(FIXTURES[format]))}, {format})
      const failed = jest.fn()
      engine.on(EngineEvent.FAILED, failed)
      closeModelCalls.length = 0
      await Promise.all([engine.close(), engine.close()])
      expect(engine.closed).toBe(true)
      expect(failed).toHaveBeenCalledTimes(1)
      expect(closeModelCalls, engine.kind).toHaveLength(1)
    }
  })
})


describe('engine/contract on index.step: occurrence paths', () => {
  it('a STEP batch carries its occurrence paths on both engines', async () => {
    const consoleLog = jest.spyOn(console, 'log').mockImplementation(() => undefined)
    const consoleInfo = jest.spyOn(console, 'info').mockImplementation(() => undefined)
    const consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      for (const make of [conwayEngine, workerEngine]) {
        const {engine, placements} = await loadOn(make, 'step')
        expect(placements.length).toBeGreaterThan(0)
        expect(placements.every((p) => Array.isArray(p.occurrencePath)), engine.kind).toBe(true)
        await engine.close()
      }
    } finally {
      consoleLog.mockRestore()
      consoleInfo.mockRestore()
      consoleWarn.mockRestore()
    }
  }, TIMEOUT_MS)
})


// The shape N's CI recorded on index.step (#2416, job 142465505882): the
// same stream cut into a different number of batches is the same contract.
describe('engine/contract: the batch count is not compared', () => {
  const page = [EngineEvent.MODEL_INFO, EngineEvent.INDEXED, EngineEvent.BATCH, EngineEvent.BATCH, EngineEvent.DONE]
  const worker = [EngineEvent.MODEL_INFO, EngineEvent.INDEXED, EngineEvent.BATCH, EngineEvent.DONE]

  it('folds a run of batches into one, and keeps every other event and its order', () => {
    expect(collapseBatches(page)).toEqual(collapseBatches(worker))
    expect(collapseBatches(worker)).toEqual(worker)
    // A batch on either side of another event is not folded across it.
    expect(collapseBatches([EngineEvent.BATCH, EngineEvent.PREVIEW, EngineEvent.BATCH]))
      .toEqual([EngineEvent.BATCH, EngineEvent.PREVIEW, EngineEvent.BATCH])
  })
})


// Share#2421: the Display menu's grid, read from the engine on demand. Both
// engines answer conway's `GetGridAxes` for the parsed model, and the lines
// they give land in the same place once the parse's frame stamp places them.
describe('engine/contract on grid-axes.ifc: the model\'s grid axes', () => {
  const GRID_FIXTURE = path.resolve(__dirname,
    '../tests/fixtures/github/bldrs-ai/test-models/main/ifc/misc/grid-axes.ifc')
  // Three segments of two xyz points.
  const GRID_LINE_FLOATS = 18

  /**
   * Parse the grid fixture on `make`'s engine, as a load does.
   *
   * @param {function(): Promise<object>} make
   * @param {function(string): string} [edit] a change to the file's text
   * @return {Promise<object>} `{engine, model}`
   */
  async function parseGrid(make, edit = (text) => text) {
    const engine = await make()
    const scene = new Scene()
    const loader = new ShareIfcLoader({ifc: {
      ifcLastError: null,
      addIfcModel: (added) => scene.add(added),
      context: {items: {ifcModels: []}, getScene: () => scene, ifcCamera: {}},
    }})
    loader.type = 'ifc'
    const port = {acquire: () => Promise.resolve(leaseOf(engine))}
    const text = edit(fs.readFileSync(GRID_FIXTURE, 'latin1'))
    const model = await loader.parse(new Uint8Array(Buffer.from(text, 'latin1')), () => null, (e) => {
      throw e
    }, {engine: port})
    return {engine, model}
  }

  it('both engines serve the same grid, and it lands in the same place', async () => {
    const logs = ['log', 'info', 'warn'].map((level) => jest.spyOn(console, level).mockImplementation(() => undefined))
    try {
      const answers = []
      for (const make of [conwayEngine, workerEngine]) {
        const {engine, model} = await parseGrid(make)
        expect(engine.capabilities.gridAxes).toBe(true)
        const records = await engine.gridAxes()
        answers.push({
          records,
          positions: Array.from(gridLinePositions(validGridRecords(records), gridFrameOf(model))),
        })
        await engine.close()
      }
      // One grid of three two-point axes (A and B in U, 1 in V), in the
      // file's own coordinates: the grid has no placement of its own.
      const [onPage, onWorker] = answers
      expect(onPage.records).toHaveLength(1)
      expect(onPage.records[0].axes.map((axis) => [axis.tag, axis.family, axis.points])).toEqual([
        ['A', 'U', [0, -1, 0, 0, 2, 0]],
        ['B', 'U', [0, 2, 0, 2, 0, 0]],
        ['1', 'V', [-1, 0, 0, 2, 0, 0]],
      ])
      // Placed: three segments, six points, in the rendered (Y-up) frame.
      expect(onPage.positions).toHaveLength(GRID_LINE_FLOATS)
      expect(onWorker).toEqual(onPage)
    } finally {
      logs.forEach((spy) => spy.mockRestore())
    }
  }, TIMEOUT_MS)

  // Review of #2424: parity alone would pass a transform both engines apply
  // twice. Here the box and the grid share a placement 2600 km out, so conway
  // recentres (A carries a translation, not just the Y-up turn and the unit
  // scale) and the expected rendered points are known: the recentre snaps to
  // the whole kilometre the box sits on, leaving each grid point (x, y, 0)
  // at (x, 0, -y). Composing A twice, or not at all, lands millions of
  // metres away.
  it('places the grid at its expected rendered points under a recentring frame', async () => {
    const logs = ['log', 'info', 'warn'].map((level) => jest.spyOn(console, level).mockImplementation(() => undefined))
    // The easting the box and grid are placed at, and the rounding the
    // comparison allows (float32 positions).
    const EASTING = 2600000
    const MICRO = 1e6
    try {
      const georeferenced = (text) => text
        .replace('#1000=IFCBUILDINGELEMENTPROXY(\'UUID-Proxy\',$,\'P-1\',\'sample proxy\',$,$,#1010,$,$);',
          '#1000=IFCBUILDINGELEMENTPROXY(\'UUID-Proxy\',$,\'P-1\',\'sample proxy\',$,#2000,#1010,$,$);\n' +
              '#2000=IFCLOCALPLACEMENT($,#2001);\n#2001=IFCAXIS2PLACEMENT3D(#2002,$,$);\n' +
              '#2002=IFCCARTESIANPOINT((2600000.,1200000.,0.));')
        .replace('#9010=IFCGRID(\'UUID-Grid\',$,\'Grid\',$,$,$,', '#9010=IFCGRID(\'UUID-Grid\',$,\'Grid\',$,$,#2000,')
      expect(georeferenced(fs.readFileSync(GRID_FIXTURE, 'latin1'))).toContain('#9010=IFCGRID(\'UUID-Grid\',$,\'Grid\',$,$,#2000,')
      for (const make of [conwayEngine, workerEngine]) {
        const {engine, model} = await parseGrid(make, georeferenced)
        const frame = gridFrameOf(model)
        // A really recentred: its translation is the -2600 km easting.
        expect(frame.applied[12]).toBe(-EASTING)
        const positions = Array.from(gridLinePositions(validGridRecords(await engine.gridAxes()), frame))
        expect(positions.map((v) => (Math.round(v * MICRO) / MICRO) + 0)).toEqual([
          0, 0, 1, 0, 0, -2,
          0, 0, -2, 2, 0, 0,
          -1, 0, 0, 2, 0, 0,
        ])
        await engine.close()
      }
    } finally {
      logs.forEach((spy) => spy.mockRestore())
    }
  }, TIMEOUT_MS)
})
