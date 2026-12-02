/* eslint-disable require-await */
// ShareIfcLoader#parse given up by its owner (open-205 #2011 step A): an
// in-app switch (`spaModelNav`, on by default) aborts the load's signal. The
// load's lease is released, which closes its engine (a worker terminated; the
// page's engine stops its pump at the next batch), and either way the parse
// rejects as aborted with
// nothing registered and no failure recorded. IFC and STEP, and both
// engines, take the same parse; the engine load is mocked (its own abort is
// engine/engineModelLoad.abort.test.js's, and each engine's the contract
// test's and ConwayEngine.test.js's).
import ShareIfcLoader from './ShareIfcLoader'
import {createModelRoot, modelsOfRoot} from '../model/loadEvents'
import {assembleBatchedModel} from '../model/buildBatchedConwayModel'
import {IncrementalBatchedBuilder} from '../model/incrementalBatchedBuilder'
import {createEngineModelLoad} from '../engine/engineModelLoad'
import {makeFakeEngine, makeFakeEngineLoad} from './engineLoad.fixture'
import {installTestEngineHost, uninstallTestEngineHost} from '../engine/engineHost.fixture'
import {isFeatureEnabled} from '../FeatureFlags'
import {LoadAbortedError} from '../utils/loadAbort'


jest.mock('../engine/engineModelLoad', () => ({
  createEngineModelLoad: jest.fn(),
  engineFormatOf: jest.requireActual('../engine/engineModelLoad').engineFormatOf,
}))
jest.mock('../model/engineModelReads', () => ({
  decorateConwayDirectIfcModel: jest.fn(),
  makeIndexedModelHandle: jest.requireActual('../model/engineModelReads').makeIndexedModelHandle,
}))
jest.mock('../model/buildBatchedConwayModel', () => ({
  buildBatchedConwayModel: jest.fn(),
  assembleBatchedModel: jest.fn(),
}))
jest.mock('../model/buildConwayIfcModel', () => ({buildConwayIfcModel: jest.fn()}))
jest.mock('../model/incrementalBatchedBuilder', () => ({IncrementalBatchedBuilder: jest.fn()}))
jest.mock('../model/flatMeshToBufferGeometry', () => ({flatMeshToBufferGeometry: jest.fn()}))
jest.mock('../model/flatMeshToInstancedModel', () => ({flatMeshToInstancedModel: jest.fn()}))
jest.mock('../model/parsePreviewMesh', () => ({payloadToPreviewMesh: jest.fn(() => null)}))
jest.mock('../model/ifcItemsMapParity', () => ({runIfcItemsMapParityCheck: jest.fn()}))
jest.mock('../FeatureFlags', () => ({
  isFeatureEnabled: jest.fn(),
  flags: [{name: 'disableEngineWorker', isActive: false}],
}))
jest.mock('../utils/location', () => ({hasParams: jest.fn(() => false)}))
jest.mock('./ProgressiveLoadSession', () => jest.fn().mockImplementation(() => ({
  previewGroup: {add: jest.fn(), remove: jest.fn(), children: []},
  report: jest.fn(),
  beginAssembly: jest.fn(),
  notifyBounds: jest.fn(),
  addPreviewMesh: jest.fn(),
  setSummary: jest.fn(),
  finish: jest.fn(),
  abort: jest.fn(),
})))


const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]


/**
 * A `viewer.IFC` stub with the scene `parse` needs. It holds no engine and
 * tracks no load: the engine is a lease of the load's port (slice 1b).
 *
 * @return {object}
 */
function makeIfcNamespace() {
  return {
    ifcLastError: null,
    addIfcModel: jest.fn(),
    context: {
      items: {ifcModels: []},
      getScene: () => ({add: jest.fn(), remove: jest.fn()}),
      ifcCamera: {cameraControls: null, perspectiveCamera: null},
    },
  }
}


/** @return {object} the load's reads stub, for the tail of `parse` */
function makeReads() {
  return {GetCoordinationMatrix: jest.fn().mockResolvedValue(IDENTITY)}
}


describe.each(['ifc', 'step'])('loader/ShareIfcLoader abort, %s', (type) => {
  let infoSpy
  let errorSpy

  beforeEach(() => {
    jest.clearAllMocks()
    infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {})
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    IncrementalBatchedBuilder.mockImplementation(() => ({
      root: {parent: null},
      appendBatch: jest.fn(),
      setPumpProgress: jest.fn(),
      hasContent: () => true,
      finalize: () => ({batches: [], stats: {vertexCount: 3, triangleCount: 1}}),
    }))
    assembleBatchedModel.mockImplementation(() => ({matrix: null, geometry: null, capabilities: {}, userData: {}}))
  })

  afterEach(() => {
    infoSpy.mockRestore()
    errorSpy.mockRestore()
    uninstallTestEngineHost()
  })

  describe('in the engine worker', () => {
    let engineLoad
    let rejectParse

    beforeEach(() => {
      isFeatureEnabled.mockImplementation((name) => name === 'demandGeometry' || name === 'engineWorker')
      engineLoad = {
        reads: makeReads(),
        engine: makeFakeEngine({kind: 'worker'}),
        parse: jest.fn(() => new Promise((resolve, reject) => {
          rejectParse = reject
        })),
        // As engineModelLoad's: the parse rejects once the engine is gone.
        abort: jest.fn(() => rejectParse(new Error('engine session closed'))),
        release: jest.fn(),
        get aborted() {
          return this.abort.mock.calls.length > 0
        },
      }
      createEngineModelLoad.mockImplementation(() => engineLoad)
    })

    it('terminates the engine and rejects as aborted, registering nothing', async () => {
      const ifc = makeIfcNamespace()
      const loader = new ShareIfcLoader({ifc})
      loader.type = type
      const onError = jest.fn()
      const controller = new AbortController()
      const root = createModelRoot()
      const parsing = loader.parse(new ArrayBuffer(4), jest.fn(), onError, {signal: controller.signal, root})
      await Promise.resolve()

      controller.abort()

      await expect(parsing).rejects.toBeInstanceOf(LoadAbortedError)
      expect(engineLoad.abort).toHaveBeenCalledTimes(1)
      expect(modelsOfRoot(root)).toEqual([])
      // Not a failure: nothing for readModel or CadView to report.
      expect(ifc.ifcLastError).toBeNull()
      expect(loader.ifcLastError).toBeNull()
      expect(onError).not.toHaveBeenCalled()
    })

    // Review of #2417, round 2 (N-b): the engine port rejects as aborted when
    // the lease landed after its run was superseded (EngineHost#portFor),
    // with no signal of its own and the load never aborted.
    it('takes a LoadAbortedError from the load as an abort, not a failure', async () => {
      engineLoad.parse.mockRejectedValue(new LoadAbortedError())
      const ifc = makeIfcNamespace()
      const loader = new ShareIfcLoader({ifc})
      loader.type = type
      const onError = jest.fn()
      await expect(loader.parse(new ArrayBuffer(4), jest.fn(), onError)).rejects.toBeInstanceOf(LoadAbortedError)
      expect(onError).not.toHaveBeenCalled()
      expect(ifc.ifcLastError).toBeNull()
      expect(loader.ifcLastError).toBeNull()
    })

    it('a load whose signal is never aborted completes and stops listening', async () => {
      engineLoad.parse.mockImplementation(async (buffer, {onMeshBatch}) => {
        onMeshBatch?.([{expressID: 101, geometries: {size: () => 1}}], 0, {done: 1, total: 1})
        return {modelID: 0, recapture: async () => [], summary: {}}
      })
      const ifc = makeIfcNamespace()
      const loader = new ShareIfcLoader({ifc})
      loader.type = type
      const controller = new AbortController()
      const root = createModelRoot()
      const model = await loader.parse(new ArrayBuffer(4), jest.fn(), jest.fn(), {signal: controller.signal, root})
      expect(model).toBeTruthy()
      expect(modelsOfRoot(root)).toEqual([model])
      controller.abort()
      expect(engineLoad.abort).not.toHaveBeenCalled()
    })

    it('never starts for a signal aborted before the parse', async () => {
      const ifc = makeIfcNamespace()
      const loader = new ShareIfcLoader({ifc})
      loader.type = type
      const controller = new AbortController()
      controller.abort()
      const root = createModelRoot()
      await expect(loader.parse(new ArrayBuffer(4), jest.fn(), jest.fn(), {signal: controller.signal, root}))
        .rejects.toBeInstanceOf(LoadAbortedError)
      expect(createEngineModelLoad).not.toHaveBeenCalled()
    })
  })

  describe('on the main-thread engine (?feature=disableEngineWorker)', () => {
    beforeEach(() => {
      isFeatureEnabled.mockImplementation((name) => name === 'demandGeometry' || name === 'disableEngineWorker')
    })

    it('runs on a main-thread engine of its own, releases it on the abort, and drops a parse that returns after it', async () => {
      const controller = new AbortController()
      const finalize = jest.fn(() => ({batches: [], stats: {vertexCount: 3, triangleCount: 1}}))
      IncrementalBatchedBuilder.mockImplementation(() => ({
        root: {parent: null},
        appendBatch: jest.fn(),
        setPumpProgress: jest.fn(),
        hasContent: () => true,
        finalize,
      }))
      const loadEngine = makeFakeEngine()
      const spawnWorker = jest.fn()
      const host = installTestEngineHost({makeConwayEngine: () => loadEngine, spawnWorker})
      let load
      createEngineModelLoad.mockImplementation(({acquire}) => {
        load = makeFakeEngineLoad({
          reads: makeReads(),
          acquire,
          play: ({onMeshBatch}) => {
            onMeshBatch([{expressID: 101, geometries: {size: () => 1}}], 0, {done: 1, total: 1})
            // The open cannot be interrupted; it returns after the user left.
            controller.abort()
            return {modelID: 0}
          },
        })
        return load
      })
      const ifc = makeIfcNamespace()
      const loader = new ShareIfcLoader({ifc})
      loader.type = type

      const root = createModelRoot()
      await expect(loader.parse(new ArrayBuffer(4), jest.fn(), jest.fn(), {signal: controller.signal, root}))
        .rejects.toBeInstanceOf(LoadAbortedError)

      // The host gave the load a page engine of its own, not a worker, and
      // the abort released that lease, which closed it and left the host's
      // table empty.
      expect(load.engine).toBe(loadEngine)
      expect(spawnWorker).not.toHaveBeenCalled()
      expect(load.abort).toHaveBeenCalledTimes(1)
      expect(loadEngine.close).toHaveBeenCalled()
      expect(host.snapshot()).toEqual([])
      // Dropped straight after the parse, before the streamed batches are
      // even assembled into a model.
      expect(finalize).not.toHaveBeenCalled()
      expect(modelsOfRoot(root)).toEqual([])
      expect(ifc.ifcLastError).toBeNull()
    })
  })
})
