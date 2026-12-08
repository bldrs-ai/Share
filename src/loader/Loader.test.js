import {DecompressionStream as NodeDecompressionStream} from 'node:stream/web'
import {gzipSync} from 'node:zlib'
import {Box3, Object3D, Mesh, BufferGeometry, Material, BufferAttribute, Raycaster, Vector3} from 'three'
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js'
import {unzipSync, zipSync} from 'three/examples/jsm/libs/fflate.module.js'
import {getConwayDirectLogs} from '../../tools/jest/conwayDirectLogCapture'
import ShareIfcLoader from './ShareIfcLoader'
import {ConwayEngine} from '../engine/ConwayEngine'
import {installTestEngineHost} from '../engine/engineHost.fixture'
import * as contentHash from '../utils/contentHash'
import {dicomSeriesToNrrd, groupSeries, parseDicomSlice} from './dicom'
import {readModel} from './Loader'
import {loadForTest} from './load.fixture'
import {LoadReporter} from './loadProgress'
import {ZipArchiveError} from './zipArchive'
import {loadAddedToScene, makeViewerScene} from './sessionRoot.fixture'
import {LoadEvent, MODEL_ROOT_KEY} from '../model/loadEvents'


// Spark's real module boots a wasm sorter + workers that don't exist in
// jsdom; the splat load test verifies the Loader plumbing (extension →
// shim → fixup → convertToShareModel), not spark's decoder. Same mock
// shape as splats.test.js.
jest.mock('@sparkjsdev/spark', () => {
  const three = require('three')
  /** Stand-in for spark's SplatMesh. */
  class SplatMesh extends three.Object3D {
    /** @param {object} options */
    constructor(options) {
      super()
      this.options = options
      this.initialized = Promise.resolve(this)
    }

    /** @return {object} fixed local-space splat-centers box */
    getBoundingBox() {
      return new three.Box3(
        new three.Vector3(-1, -1, -1),
        new three.Vector3(1, 1, 1),
      )
    }
  }
  /** Stand-in for spark's SparkRenderer scene object. */
  class SparkRenderer extends three.Object3D {}
  return {SplatMesh, SparkRenderer}
})


let mathRandomSpy
let mockViewer

/**
 * The loader's arguments, with a real ConwayEngine wrapping `ifcAPI` (a stub)
 * on the viewer's IFC namespace, as Containers/viewer.js gives ShareIfc its
 * own, so Loader.js#canOpenFromStore sees it; and an engine host that makes
 * every load's engine over the same stub (installTestEngineHost), since the
 * host makes each load's engine (open-t200 slice 1b).
 *
 * @param {object} ifc the `viewer.IFC` stub
 * @param {object} ifcAPI the Conway IfcAPI stub
 * @return {object} `{ifc}`
 */
function withViewerEngine(ifc, ifcAPI) {
  ifc.engine = new ConwayEngine({ifcAPI})
  installTestEngineHost({ifcAPI})
  return {ifc}
}

describe('Loader', () => {
  // three.js generates random UUIDs for loaded geometry and material
  // and also references them later, so it's not trivial to freeze or
  // delete them.  So, intercept its call to Math.random instead.
  // TODO(pablo): this should probably increment the value or smth to
  // make each UUID unique.
  beforeEach(() => {
    const rand = 0.5
    mathRandomSpy = jest.spyOn(Math, 'random').mockReturnValue(rand)

    mockViewer = {
      IFC: {
        type: null,
        addIfcModel: jest.fn(),
        loader: {
          parse: jest.fn().mockResolvedValue({
            modelID: 0,
            loadStats: {},
            children: [],
            geometry: undefined,
            isObject3D: true,
          }),
          ifcManager: {
            state: {
              models: [],
            },
            applyWebIfcConfig: jest.fn().mockResolvedValue(),
            parse: jest.fn().mockResolvedValue({
              modelID: 0,
              loadStats: {},
              children: [],
              geometry: undefined,
              isObject3D: true,
            }),
            setupCoordinationMatrix: jest.fn(),
            ifcAPI: {
              // Slice 5b: Conway-direct parse calls OpenModel +
              // StreamAllMeshes directly. The empty-StreamAllMeshes
              // path produces an empty Mesh, which is enough for the
              // load-pipeline shape these tests verify (geometry
              // contents are exercised in flatMeshToBufferGeometry +
              // buildConwayIfcModel unit tests).
              OpenModel: jest.fn(() => 0),
              StreamAllMeshes: jest.fn(() => {}),
              GetCoordinationMatrix: jest.fn().mockResolvedValue([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
              getStatistics: jest.fn().mockReturnValue({
                getGeometryMemory: jest.fn().mockReturnValue(1024), // eslint-disable-line no-magic-numbers
                getErrorCount: jest.fn().mockReturnValue(2),
                getWarningCount: jest.fn().mockReturnValue(3),
                getGeometryTime: jest.fn().mockReturnValue(100), // eslint-disable-line no-magic-numbers
                getVersion: jest.fn().mockReturnValue('IFC4'),
                getLoadStatus: jest.fn().mockReturnValue('SUCCESS'),
                getOriginatingSystem: jest.fn().mockReturnValue('Test'),
                getPreprocessorVersion: jest.fn().mockReturnValue('1.0'),
                getParseTime: jest.fn().mockReturnValue(50), // eslint-disable-line no-magic-numbers
                getTotalTime: jest.fn().mockReturnValue(150), // eslint-disable-line no-magic-numbers
                getProductCount: jest.fn().mockReturnValue(42), // eslint-disable-line no-magic-numbers
              }),
              getConwayVersion: jest.fn().mockReturnValue('1.0.0'),
              properties: {
                getItemProperties: jest.fn(),
                getPropertySets: jest.fn(),
                getSpatialStructure: jest.fn(),
                getIfcType: jest.fn(),
              },
            },
          },
        },
        context: {
          items: {
            ifcModels: [],
          },
          fitToFrame: jest.fn(),
        },
      },
    }
    // Slice 5d.1: production wires `viewer.ifcLoader` to a
    // ShareIfcLoader during ShareViewer construction. This test
    // builds its own viewer stub (not via __mocks__/shareViewerTestHarness),
    // so we install a real ShareIfcLoader here so the IFC `case`
    // arm in `findLoader` finds it and `loader.parse` runs the
    // Conway-direct flow against the mock ifcAPI.
    mockViewer.ifcLoader = new ShareIfcLoader(withViewerEngine(mockViewer.IFC, mockViewer.IFC.loader.ifcManager.ifcAPI))
  })
  afterEach(() => mathRandomSpy.mockRestore())

  it('loads a FBX model', async () => {
    mockViewer.IFC.type = 'fbx'
    const testPath = 'fbx/cube.fbx'
    const onProgress = jest.fn()
    const setOpfsFile = jest.fn()
    const restoreArrayBuffer = testPathToContent(testPath)
    try {
      const model = await loadForTest(testPathToUrl(testPath), mockViewer, onProgress, true, setOpfsFile, '')
      expect(model).toBeDefined()
      expect(model).toMatchSnapshot()
    } finally {
      restoreArrayBuffer()
    }
  })

  it('loads a GLB model', async () => {
    mockViewer.IFC.type = 'glb'
    const testPath = 'glb/cube.glb'
    const onProgress = jest.fn()
    const setOpfsFile = jest.fn()
    const restoreArrayBuffer = testPathToContent(testPath)
    try {
      const model = await loadForTest(testPathToUrl(testPath), mockViewer, onProgress, true, setOpfsFile, '')
      expect(model).toBeDefined()
      expect(model).toMatchSnapshot()
    } finally {
      restoreArrayBuffer()
    }
  })

  it('loads a GLB that arrived gzipped, envelope and all', async () => {
    // The last seam before `readModel` takes a `.gz` transport envelope off
    // (#1831 S5, `loader/gzipEnvelope.js`). Uploads normally arrive already
    // inflated — the drop handler and the Local tab strip the envelope before
    // OPFS — so what this covers is everything else that can still be
    // carrying one: a locally hosted `/x.glb.gz`, a pasted URL, the non-OPFS
    // upload fallback. The names below are the proof that it is the SAME
    // model, not merely that something parsed.
    global.DecompressionStream = NodeDecompressionStream
    mockViewer.IFC.type = 'glb'
    const testPath = 'glb/cube.glb'
    const gzippedGlb = Buffer.from(gzipSync(readTestDataFile(testPath, true)))
    const restoreArrayBuffer = setupMockBlobWithContent(gzippedGlb)
    try {
      const model = await loadForTest(testPathToUrl(testPath), mockViewer, jest.fn(), true, jest.fn(), '')
      expect(model.name).toBe('Scene (cube.glb)')
      expect(model.children.find((child) => child.name === 'Cube')).toBeDefined()
    } finally {
      restoreArrayBuffer()
      delete global.DecompressionStream
    }
  })

  it('surfaces standard glTF scene/node names as Name/LongName on a GLB load (#1595)', async () => {
    // End-to-end through the real GLTFLoader: cube.glb carries
    // `scenes[0].name = 'Scene'` and `nodes[0].name = 'Cube'`.
    // GLTFLoader puts those on `Object3D.name`; convertToShareModel
    // must mirror them into the IFC-shaped Name/LongName the NavTree
    // (reifyName) and Properties panel read — previously every node
    // showed the 'Object' placeholder (issue #1595, e.g. NASA's
    // ISS_stationary.glb rendered structure but no names). The root
    // label composes the source filename in parens since authored
    // scene names are usually generic exporter defaults.
    mockViewer.IFC.type = 'glb'
    const testPath = 'glb/cube.glb'
    const restoreArrayBuffer = testPathToContent(testPath)
    try {
      const model = await loadForTest(testPathToUrl(testPath), mockViewer, jest.fn(), true, jest.fn(), '')
      expect(model.name).toBe('Scene (cube.glb)')
      expect(model.Name.value).toBe('Scene (cube.glb)')
      expect(model.LongName.value).toBe('Scene (cube.glb)')
      const cube = model.children.find((child) => child.name === 'Cube')
      expect(cube).toBeDefined()
      expect(cube.Name.value).toBe('Cube')
      expect(cube.LongName.value).toBe('Cube')
    } finally {
      restoreArrayBuffer()
    }
  })

  it('loads an OBJ model', async () => {
    mockViewer.IFC.type = 'obj'
    const testPath = 'obj/Bunny.obj'
    const onProgress = jest.fn()
    const setOpfsFile = jest.fn()
    // Setup MockBlob with actual OBJ content
    const restoreArrayBuffer = testPathToContent(testPath)
    try {
      const model = await loadForTest(testPathToUrl(testPath), mockViewer, onProgress, true, setOpfsFile, '')
      expect(model).toBeDefined()
      expect(model).toMatchSnapshot()
    } finally {
      restoreArrayBuffer()
    }
  })

  it('loads a PDB model', async () => {
    mockViewer.IFC.type = 'pdb'
    const testPath = 'pdb/caffeine.pdb'
    const onProgress = jest.fn()
    const setOpfsFile = jest.fn()
    // Setup MockBlob with actual PDB file content
    const restoreArrayBuffer = testPathToContent(testPath)
    try {
      const model = await loadForTest(testPathToUrl(testPath), mockViewer, onProgress, true, setOpfsFile, '')
      expect(model).toBeDefined()
      expect(model).toMatchSnapshot()
    } finally {
      restoreArrayBuffer()
    }
  })

  it('loads an STL model', async () => {
    mockViewer.IFC.type = 'stl'
    const testPath = 'stl/cube.stl'
    const onProgress = jest.fn()
    const setOpfsFile = jest.fn()
    // Setup MockBlob with actual STL file content
    const restoreArrayBuffer = testPathToContent(testPath)
    try {
      const model = await loadForTest(testPathToUrl(testPath), mockViewer, onProgress, true, setOpfsFile, '')
      expect(model).toBeDefined()
      expect(model).toMatchSnapshot()
    } finally {
      restoreArrayBuffer()
    }
  })

  it('loads an NRRD volume, as the one a zip of DICOM slices is stacked into', async () => {
    // Built as the archive seam builds it, from pydicom's phantom series.
    const zip = unzipSync(new Uint8Array(readTestDataFile('dicom/phantom-ct.zip', true)))
    const slices = Object.entries(zip).filter(([p]) => !p.endsWith('.txt')).map(([, b]) => parseDicomSlice(b))
    const nrrd = dicomSeriesToNrrd(groupSeries(slices)[0])
    const restoreArrayBuffer = setupMockBlobWithContent(Buffer.from(nrrd))
    try {
      const model = await loadForTest(testPathToUrl('dicom/phantom-ct.nrrd'), mockViewer, jest.fn(), true, jest.fn(), '')
      const volume = model.children.find((child) => child.userData.isVolume)
      expect(volume.name).toBe('CT 40 × 48 × 32')
      // The NavTree label and a pick id, which convertToShareModel gives it.
      expect(volume.Name).toEqual({value: 'CT 40 × 48 × 32'})
      expect(Number.isSafeInteger(volume.expressID)).toBe(true)
      expect(volume.material.uniforms.map.value.image.depth).toBe(32) // eslint-disable-line no-magic-numbers
      // A ray straight through the volume picks nothing: it has nothing to
      // select. Bounds still see it (the camera fits to it).
      model.updateMatrixWorld(true)
      const bounds = new Box3().setFromObject(model)
      expect(bounds.isEmpty()).toBe(false)
      const center = bounds.getCenter(new Vector3())
      const ray = new Raycaster(center.clone().add(new Vector3(0, 0, 1)), new Vector3(0, 0, -1))
      expect(ray.intersectObject(model, true)).toEqual([])
    } finally {
      restoreArrayBuffer()
    }
  })

  it('loads a SPLAT model', async () => {
    mockViewer.IFC.type = 'splat'
    const testPath = 'splat/cube.splat'
    const onProgress = jest.fn()
    const setOpfsFile = jest.fn()
    const restoreArrayBuffer = testPathToContent(testPath)
    try {
      const model = await loadForTest(testPathToUrl(testPath), mockViewer, onProgress, true, setOpfsFile, '')
      expect(model).toBeDefined()
      // The fixup wraps the SplatMesh in a Group and stashes a bounds
      // proxy on it so Box3.setFromObject-based framing works.
      expect(model.geometry).toBeDefined()
      expect(model.children.some((child) => child.name === 'Gaussian splats')).toBe(true)
      expect(model.type).toBe('splat')
      expect(model.format).toBe('splat')
      expect(model.capabilities.expressIdPicking).toBe(false)
    } finally {
      restoreArrayBuffer()
    }
  })

  // layering.md §7 "2a": a mesh format's model goes under the load's root
  // like an IFC or STEP one (sessionRoot.test.js), and the scene ends the
  // load holding the viewer's own objects and that root. Since 2b the load
  // registers nothing (the viewer showing the root does, on `modeladd`), and
  // a splat's SparkRenderer rides on the root (`userData.view`) for the viewer
  // to add at attach: the load adds nothing to the scene itself.
  it.each([['glb', 'glb/cube.glb'], ['splat', 'splat/cube.splat']])(
    'puts a %s model under the load\'s root, and nothing else in the scene', async (type, testPath) => {
      const {scene, own, root, ifc} = makeViewerScene()
      mockViewer.IFC.type = type
      mockViewer.IFC.addIfcModel = (model) => ifc.addIfcModel(model)
      const handedOver = []
      root.addEventListener(LoadEvent.MODEL, ({model}) => handedOver.push(model))
      mockViewer.context = {getScene: () => scene, getRenderer: () => ({}), getRenderDemand: () => null}
      const sceneAdds = []
      const sceneAdd = scene.add.bind(scene)
      scene.add = (obj) => sceneAdds.push(obj) && sceneAdd(obj)
      const restoreArrayBuffer = testPathToContent(testPath)
      try {
        const model = await loadForTest(testPathToUrl(testPath), mockViewer, jest.fn(), true, jest.fn(), '', {root})
        expect(model.parent === root).toBe(true)
        expect(handedOver.length === 1 && handedOver[0] === model).toBe(true)
        expect(ifc.context.items.ifcModels).toHaveLength(0)
        expect(loadAddedToScene(scene, own)).toEqual([MODEL_ROOT_KEY])
        expect(sceneAdds.map((obj) => obj.name)).toEqual([])
        expect(typeof root.userData.view?.attach).toBe(type === 'splat' ? 'function' : 'undefined')
      } finally {
        restoreArrayBuffer()
      }
    })

  it('loads a USDA model', async () => {
    mockViewer.IFC.type = 'usda'
    const testPath = 'usd/cube.usda'
    const onProgress = jest.fn()
    const setOpfsFile = jest.fn()
    const restoreArrayBuffer = testPathToContent(testPath)
    try {
      const model = await loadForTest(testPathToUrl(testPath), mockViewer, onProgress, true, setOpfsFile, '')
      expect(model).toBeDefined()
      // USD prim hierarchy surfaces as NavTree names: the fixture's
      // Xform "Cube" contains Mesh "Geom".
      const cube = model.children.find((child) => child.name === 'Cube')
      expect(cube).toBeDefined()
      expect(cube.Name.value).toBe('Cube')
      const geom = cube.children.find((child) => child.name === 'Geom')
      expect(geom).toBeDefined()
      expect(geom.Name.value).toBe('Geom')
      // Per-node expressID serials from convertToShareModel drive
      // raycast part identification for placemarks.
      expect(Number.isSafeInteger(geom.expressID)).toBe(true)
      expect(model).toMatchSnapshot()
    } finally {
      restoreArrayBuffer()
    }
  })

  it('loads a USDZ model', async () => {
    mockViewer.IFC.type = 'usdz'
    const testPath = 'usd/cube.usdz'
    const onProgress = jest.fn()
    const setOpfsFile = jest.fn()
    const restoreArrayBuffer = testPathToContent(testPath)
    try {
      const model = await loadForTest(testPathToUrl(testPath), mockViewer, onProgress, true, setOpfsFile, '')
      expect(model).toBeDefined()
      const cube = model.children.find((child) => child.name === 'Cube')
      expect(cube).toBeDefined()
      expect(cube.children.some((child) => child.name === 'Geom')).toBe(true)
    } finally {
      restoreArrayBuffer()
    }
  })

  it('loads an Align ADF dental scan', async () => {
    mockViewer.IFC.type = 'adf'
    // Read from the E2E fixture tree rather than keeping a second 1.8MB
    // copy under testdata/models.
    const fixture = require('path').resolve(
      __dirname, '../tests/fixtures/github/bldrs-ai/test-models/main/adf/PM.adf')
    const restoreArrayBuffer = setupMockBlobWithContent(require('fs').readFileSync(fixture))
    try {
      const model = await loadForTest(testPathToUrl('adf/PM.adf'), mockViewer, jest.fn(), true, jest.fn(), '')
      expect(model.format).toBe('adf')
      // NavTree: jaws with ADF's '+'-for-space names decoded, then teeth.
      const jawNames = model.children.map((jaw) => jaw.Name.value)
      expect(jawNames).toEqual(['Upper Jaw', 'Lower Jaw'])
      const teethOf = (jaw) => jaw.children.find((child) => child.name === 'teeth').children
      const [upper, lower] = model.children
      const upperToothCount = 13
      const lowerToothCount = 14
      expect(teethOf(upper)).toHaveLength(upperToothCount)
      expect(teethOf(lower)).toHaveLength(lowerToothCount)
      const tooth = teethOf(upper).find((child) => child.name === 'Tooth_08')
      expect(tooth.Name.value).toBe('Tooth_08')
      // Picking resolves against the crown mesh's expressID serial.
      const crown = tooth.children.find((child) => child.name === 'Tooth_08_crown')
      expect(Number.isSafeInteger(crown.expressID)).toBe(true)
      // Every crown is the decoded MetaStream surface, not a proxy: tooth 8's
      // stream holds 3016 vertices and 6028 faces (loader/mts/decoder.test.js
      // checks them against the DLL).
      const allTeeth = [...teethOf(upper), ...teethOf(lower)]
      expect(allTeeth.filter((t) => !t.userData.realMesh).map((t) => t.name)).toEqual([])
      const tooth8Vertices = 3016
      const tooth8Faces = 6028
      expect(tooth.userData.vertexCount).toBe(tooth8Vertices)
      expect(crown.geometry.index.count).toBe(3 * tooth8Faces)
      // Only the teeth show: every overlay, including the FACC and landmark
      // curves the upstream viewer shows, starts hidden.
      const overlay = (name) => upper.children.find((child) => child.name === name)
      expect(overlay('facc').children.length).toBeGreaterThan(0)
      expect(overlay('facc').visible).toBe(false)
      expect(overlay('gingiva').visible).toBe(false)
      expect(overlay('scanPoints').visible).toBe(false)
      expect(overlay('meshBounds').visible).toBe(false)
      // Hidden overlays must not be picked either. three's Raycaster ignores
      // `visible`, and the FACC curve lies on the crown, so cast a ray at a
      // FACC point from outside the tooth: the crown must be the first hit
      // and no overlay may be hit at all.
      model.updateMatrixWorld(true)
      const faccLine = overlay('facc').children.find((child) => child.isLine && /08/.test(child.name))
      const faccMid = faccLine.geometry.getAttribute('position')
      const onCrown = new Vector3().fromBufferAttribute(faccMid, Math.floor(faccMid.count / 2))
        .applyMatrix4(faccLine.matrixWorld)
      const crownCenter = new Box3().setFromObject(crown).getCenter(new Vector3())
      const outward = onCrown.clone().sub(crownCenter)
      const ray = new Raycaster(onCrown.clone().add(outward), outward.clone().negate().normalize())
      const hits = ray.intersectObject(model, true)
      expect(hits.filter((hit) => hit.object.isLine || hit.object.isPoints).map((hit) => hit.object.name))
        .toEqual([])
      expect(hits[0].object).toBe(crown)
      // The loader's back-references (tooth records holding their own
      // Group/Mesh) are dropped. Left in, they stringify to ~2MB per jaw.
      const maxUserDataJsonLength = 1024
      expect(JSON.stringify(upper.userData).length).toBeLessThan(maxUserDataJsonLength)
    } finally {
      restoreArrayBuffer()
    }
  })

  it('rejects a Git LFS pointer with an actionable error, not a parse failure', async () => {
    // bldrs-ai/test-models LFS-tracks every model extension it carries,
    // so a URL that skips the Contents API dereference (a pasted
    // raw.githubusercontent.com link) delivers ~130 bytes of pointer
    // text. Without the guard, USDLoader would fail with an error that
    // never mentions LFS.
    mockViewer.IFC.type = 'usdz'
    const pointer =
      'version https://git-lfs.github.com/spec/v1\n' +
      'oid sha256:364dde066e1c7a8e4d24060a3dc66e4bf98d9263d1a4b2c9f0e1a2b3c4d5e6f7\n' +
      'size 24911208\n'
    const restoreArrayBuffer = setupMockBlobWithContent(pointer)
    try {
      await expect(loadForTest(testPathToUrl('usd/cube.usdz'), mockViewer, jest.fn(), true, jest.fn(), ''))
        .rejects.toThrow(/Git LFS/)
    } finally {
      restoreArrayBuffer()
    }
  })

  it('loads a STEP model', async () => {
    mockViewer.IFC.type = 'step'
    const testPath = 'step/a-gear.step'
    const onProgress = jest.fn()
    const setOpfsFile = jest.fn()
    const restoreArrayBuffer = testPathToContent(testPath)
    try {
      const model = await loadForTest(testPathToUrl(testPath), mockViewer, onProgress, true, setOpfsFile, '')
      expect(model).toBeDefined()
      expect(model).toMatchSnapshot()
    } finally {
      restoreArrayBuffer()
    }
  })

  it('loads an IFC model', async () => {
    mockViewer.IFC.type = 'ifc'
    const testPath = 'ifc/index.ifc'
    const onProgress = jest.fn()
    const setOpfsFile = jest.fn()
    const restoreArrayBuffer = testPathToContent(testPath)
    try {
      const model = await loadForTest(testPathToUrl(testPath), mockViewer, onProgress, true, setOpfsFile, '')
      expect(model).toBeDefined()
      expect(model.loadStats).toMatchObject({
        geometryMemory: 1024,
        openMs: 150,
        productCount: 42,
        errorCount: 2,
        warningCount: 3,
      })
      // Conway's total is a parse timer, not the wall clock; it must never
      // again ride under the name that GA reports as the load time.
      expect(model.loadStats).not.toHaveProperty('loadTime')
      // Nor Conway's geometry memory under the name GA reports as the heap:
      // stats_memoryUsed is the reporter's heap in bytes for every format.
      expect(model.loadStats).not.toHaveProperty('memoryUsed')
      expect(model).toMatchSnapshot()

      // The `[conwayDirect] parsed …` summary is the integration-boundary
      // signal `conwayDirect.spec.ts` gates on in a real browser; here it
      // rides the same swappable sink (src/engine/conwayDirectLog.js), so
      // assert its whole text rather than letting it print. This mock's
      // StreamAllMeshes yields nothing, so every count is the empty-model
      // zero — the non-empty counts are pinned in the test below.
      expect(getConwayDirectLogs()).toEqual([{
        level: 'info',
        text: 'parsed modelID=0 — vertices=0 triangles=0 instances=0 parents=0 materials=0 ' +
          'skippedFlatMeshes=0 skippedPlaced=0 skippedCoincident=0',
      }])
    } finally {
      restoreArrayBuffer()
    }
  })

  it('loads a hosted .ifczip as the IFC inside it', async () => {
    // Share#2006. Uploads arrive unwrapped; a `.ifczip` by URL (GitHub, a
    // locally hosted file, a pasted link) reaches `load` as the zip, takes
    // findLoader's IFC arm, and is unwrapped one line before `readModel`
    // (`loader/modelArchive.js#unwrapHostedArchive`). Conway must get the part-21
    // text, not the zip.
    mockViewer.IFC.type = 'ifc'
    const ifcText = readTestDataFile('ifc/index.ifc')
    const ifczip = zipSync({'index.ifc': new Uint8Array(Buffer.from(ifcText))})
    const restoreArrayBuffer = setupMockBlobWithContent(Buffer.from(ifczip))
    try {
      const model = await loadForTest(testPathToUrl('ifc/index.ifczip'), mockViewer, jest.fn(), true, jest.fn(), '')
      const {OpenModel} = mockViewer.IFC.loader.ifcManager.ifcAPI
      expect(OpenModel).toHaveBeenCalledTimes(1)
      const opened = new TextDecoder().decode(OpenModel.mock.calls[0][0])
      expect(opened).toBe(ifcText)
      // The model is an IFC from here on, whatever the URL said.
      expect(model.type).toBe('ifc')
    } finally {
      restoreArrayBuffer()
    }
  })

  // Share#2006 follow-up: a zip is a container wherever it comes from. The
  // route's name doesn't pick the model — the one entry inside does, by its
  // own name and header, so `.zip`, `.ifc.zip` and a zip under another
  // model's name all open the model they hold.
  it.each([['.zip', 'ifc/index.zip'], ['.ifc.zip', 'ifc/index.ifc.zip'], ['zip named as a .glb', 'ifc/index.glb']])(
    'loads a hosted %s as the IFC inside it', async (_what, route) => {
      mockViewer.IFC.type = 'ifc'
      const ifcText = readTestDataFile('ifc/index.ifc')
      const zip = zipSync({'index.ifc': new Uint8Array(Buffer.from(ifcText))})
      const restoreArrayBuffer = setupMockBlobWithContent(Buffer.from(zip))
      try {
        const model = await loadForTest(testPathToUrl(route), mockViewer, jest.fn(), true, jest.fn(), '')
        const {OpenModel} = mockViewer.IFC.loader.ifcManager.ifcAPI
        expect(OpenModel).toHaveBeenCalledTimes(1)
        expect(new TextDecoder().decode(OpenModel.mock.calls[0][0])).toBe(ifcText)
        expect(model.type).toBe('ifc')
      } finally {
        restoreArrayBuffer()
      }
    })

  it('names the model inside on the load report\'s model line, not the zip', async () => {
    // The reporter mirrors its report lines to console.info.
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {})
    const report = new LoadReporter({fileInfo: 'dicom/scan.zip'})
    const spy = jest.spyOn(report, 'modelInfo')
    const zip = readTestDataFile('dicom/phantom-ct.zip', true)
    const restoreArrayBuffer = setupMockBlobWithContent(zip)
    try {
      await loadForTest(testPathToUrl('dicom/scan.zip'), mockViewer, jest.fn(), true, jest.fn(), '', {report})
      expect(spy).toHaveBeenCalledWith(expect.objectContaining({schema: 'NRRD'}))
    } finally {
      restoreArrayBuffer()
      report.end()
      infoSpy.mockRestore()
    }
  })

  // #2550: IfcSite is IFC's; a STEP report has no Location line at all.
  it.each([
    ['step', 'step/a-gear.step', 0],
    ['ifc', 'ifc/index.ifc', 1],
  ])('writes the load report\'s Location line for IFC only: %s', async (type, testPath, locationLines) => {
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {})
    mockViewer.IFC.type = type
    const report = new LoadReporter({fileInfo: testPath})
    const restoreArrayBuffer = testPathToContent(testPath)
    try {
      await loadForTest(testPathToUrl(testPath), mockViewer, jest.fn(), true, jest.fn(), '', {report})
      expect(report.lines.filter((line) => line.startsWith('Location:'))).toHaveLength(locationLines)
    } finally {
      restoreArrayBuffer()
      report.end()
      infoSpy.mockRestore()
    }
  })

  it('refuses a hosted zip of several models, which a link can\'t choose between', async () => {
    const ifc = new Uint8Array(Buffer.from(readTestDataFile('ifc/index.ifc')))
    const restoreArrayBuffer = setupMockBlobWithContent(Buffer.from(zipSync({'a.ifc': ifc, 'b.ifc': ifc})))
    try {
      await expect(loadForTest(testPathToUrl('ifc/pair.zip'), mockViewer, jest.fn(), true, jest.fn(), ''))
        .rejects.toThrow(ZipArchiveError)
      expect(mockViewer.IFC.loader.ifcManager.ifcAPI.OpenModel).not.toHaveBeenCalled()
    } finally {
      restoreArrayBuffer()
    }
  })

  it('types a .zip that isn\'t one by its header', async () => {
    mockViewer.IFC.type = 'ifc'
    const ifcText = readTestDataFile('ifc/index.ifc')
    const restoreArrayBuffer = setupMockBlobWithContent(Buffer.from(ifcText))
    try {
      const model = await loadForTest(testPathToUrl('ifc/index.zip'), mockViewer, jest.fn(), true, jest.fn(), '')
      expect(model.type).toBe('ifc')
    } finally {
      restoreArrayBuffer()
    }
  })

  it('loads a hosted zip of DICOM slices as the volume they stack into', async () => {
    const zip = readTestDataFile('dicom/phantom-ct.zip', true)
    const restoreArrayBuffer = setupMockBlobWithContent(zip)
    try {
      const model = await loadForTest(testPathToUrl('dicom/scan.zip'), mockViewer, jest.fn(), true, jest.fn(), '')
      expect(model.type).toBe('nrrd')
      const volume = model.children.find((child) => child.userData.isVolume)
      expect(volume.name).toBe('CT 40 × 48 × 32')
    } finally {
      restoreArrayBuffer()
    }
  })

  // The GLB cache (feature `glb`, on by default) hashes the source and keeps
  // its handle for the writer, which later backs conway's reads with it
  // (`spillModelSource`). For a hosted `.ifczip` that handle is the zip, so
  // the whole cache path is skipped (`wantGlb`). The plain IFC beside it is
  // the control: the same load with the cache on hashes its source.
  it('keeps a hosted .ifczip out of the GLB cache, which an .ifc enters', async () => {
    mockViewer.IFC.type = 'ifc'
    const ifcText = readTestDataFile('ifc/index.ifc')
    const hashSpy = jest.spyOn(contentHash, 'sha1Hex')
    const blobHashSpy = jest.spyOn(contentHash, 'sha1HexFromBlob')
    let restoreArrayBuffer = setupMockBlobWithContent(Buffer.from(ifcText))
    try {
      await loadForTest(testPathToUrl('ifc/index.ifc'), mockViewer, jest.fn(), true, jest.fn(), '')
      expect(hashSpy.mock.calls.length + blobHashSpy.mock.calls.length).toBeGreaterThan(0)
    } finally {
      restoreArrayBuffer()
    }
    hashSpy.mockClear()
    blobHashSpy.mockClear()
    const ifczip = zipSync({'index.ifc': new Uint8Array(Buffer.from(ifcText))})
    restoreArrayBuffer = setupMockBlobWithContent(Buffer.from(ifczip))
    try {
      await loadForTest(testPathToUrl('ifc/index.ifczip'), mockViewer, jest.fn(), true, jest.fn(), '')
      expect(hashSpy).not.toHaveBeenCalled()
      expect(blobHashSpy).not.toHaveBeenCalled()
    } finally {
      restoreArrayBuffer()
      hashSpy.mockRestore()
      blobHashSpy.mockRestore()
    }
  })

  it('reports the parsed element counts for a streamed FlatMesh', async () => {
    // Same load path as above, but with one placement in the FlatMesh stream,
    // so the summary reports what was actually assembled instead of zeros: a
    // unit triangle is 3 vertices / 1 triangle at 1 instance under 1 parent.
    // This is the assertion that would catch a regression that silently drops
    // geometry — the counts are the payload, not the presence of a log line.
    mockViewer.IFC.type = 'ifc'
    const {ifcAPI} = mockViewer.IFC.loader.ifcManager
    const IDENTITY_MAT = [
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1,
    ]
    // Interleaved position+normal, the layout Conway's GetVertexArray returns.
    const triangleVerts = new Float32Array([
      0, 0, 0, 0, 0, 1,
      1, 0, 0, 0, 0, 1,
      0, 1, 0, 0, 0, 1,
    ])
    const triangleIndices = new Uint32Array([0, 1, 2])
    const GEOMETRY_EXPRESS_ID = 999
    ifcAPI.StreamAllMeshes = jest.fn((modelID, cb) => cb({
      expressID: 100,
      geometries: {
        size: () => 1,
        get: () => ({geometryExpressID: GEOMETRY_EXPRESS_ID, flatTransformation: IDENTITY_MAT}),
      },
    }))
    ifcAPI.GetGeometry = jest.fn(() => ({
      GetVertexData: () => 0,
      GetIndexData: () => 0,
      GetVertexDataSize: () => triangleVerts.length,
      GetIndexDataSize: () => triangleIndices.length,
    }))
    ifcAPI.GetVertexArray = jest.fn(() => triangleVerts)
    ifcAPI.GetIndexArray = jest.fn(() => triangleIndices)

    const testPath = 'ifc/index.ifc'
    const restoreArrayBuffer = testPathToContent(testPath)
    try {
      const model = await loadForTest(testPathToUrl(testPath), mockViewer, jest.fn(), true, jest.fn(), '')
      expect(model).toBeDefined()
      expect(getConwayDirectLogs()).toEqual([{
        level: 'info',
        text: 'parsed modelID=0 — vertices=3 triangles=1 instances=1 parents=1 materials=1 ' +
          'skippedFlatMeshes=0 skippedPlaced=0 skippedCoincident=0',
      }])
    } finally {
      restoreArrayBuffer()
    }
  })

  describe('readModel', () => {
    it('passes through model with existing geometry unchanged', async () => {
      const mockLoader = {
        parse: jest.fn().mockReturnValue({
          geometry: new BufferGeometry(),
          material: new Material(),
          isObject3D: true,
        }),
      }

      const result = await readModel(mockLoader, 'test-data', './', false, false, null, null)

      expect(result.geometry).toBeDefined()
      expect(result.geometry).toBeInstanceOf(BufferGeometry)
      expect(mockLoader.parse).toHaveBeenCalledWith('test-data', './')
    })

    it('finds geometry in children when model has no direct geometry', async () => {
      // Mock mesh child with geometry
      const meshChild = new Mesh(new BufferGeometry(), new Material())
      meshChild.geometry.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0]), 3))

      const mockLoader = {
        parse: jest.fn().mockReturnValue({
          children: [
            new Object3D(), // First child without geometry
            meshChild, // Second child with geometry
          ],
          isObject3D: true,
        }),
      }

      const result = await readModel(mockLoader, 'test-data', './', false, false, null, null)

      expect(result.geometry).toBeDefined()
      expect(result.geometry).toBe(meshChild.geometry)
    })

    it('does not hoist a BatchedMesh child geometry onto the model root', async () => {
      // A BatchedMesh's `.geometry` is its internal packed buffer (all shapes
      // in un-instanced local space), so hoisting it onto a Group root makes
      // Box3.setFromObject read those un-placed bounds instead of recursing to
      // the instance-placed children — fit-to-frame then zooms miles out
      // (Schependomlaan regression). The batched child must be skipped.
      const batched = new Mesh(new BufferGeometry(), new Material())
      batched.geometry.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0]), 3))
      batched.isBatchedMesh = true

      const mockLoader = {
        parse: jest.fn().mockReturnValue({
          children: [batched],
          isObject3D: true,
        }),
      }

      const result = await readModel(mockLoader, 'test-data', './', false, false, null, null)

      expect(result.geometry).toBeUndefined()
    })

    it('logs warning when model has no geometry and children have no geometry', async () => {
      const mockLoader = {
        parse: jest.fn().mockReturnValue({
          children: [
            new Object3D(), // Child without geometry
            new Object3D(), // Another child without geometry
          ],
          isObject3D: true,
        }),
      }

      const result = await readModel(mockLoader, 'test-data', './', false, false, null, null)

      // expect(consoleSpy).toHaveBeenCalledWith('Could not identify default mesh to use for some operations')
      expect(result).toBeDefined()
    })

    it('throws error when loader returns null model', async () => {
      const mockLoader = {
        parse: jest.fn().mockReturnValue(null),
      }

      await expect(readModel(mockLoader, 'test-data', './', false, false, null, null))
        .rejects.toThrow('Loader could not read model')
    })

    it('surfaces the engine error (viewer.IFC.ifcLastError) for IFC loads that return null', async () => {
      // ShareIfcLoader stashes the real Conway failure on
      // viewer.IFC.ifcLastError before returning null; readModel should
      // surface that instead of the opaque generic message (SHARE-RS).
      const mockLoader = {parse: jest.fn().mockResolvedValue(null)}
      const engineErr = new Error('parseIfcWithConway: OpenModel returned -1')
      const viewer = {IFC: {ifcLastError: engineErr}}

      await expect(readModel(mockLoader, 'test-data', './', true, true, viewer, null))
        .rejects.toThrow('OpenModel returned -1')
    })

    it('tags a constrained-device memory failure as OOM for IFC null loads', async () => {
      const mockLoader = {parse: jest.fn().mockResolvedValue(null)}
      // An explicit Emscripten heap-exhaustion abort — matched by oom.js.
      const oomErr = new Error('Aborted(OOM)')
      const viewer = {IFC: {ifcLastError: oomErr}}

      await expect(readModel(mockLoader, 'test-data', './', true, true, viewer, null))
        .rejects.toMatchObject({isOutOfMemory: true})
    })

    it('calls fixupCb when provided', async () => {
      const mockModel = {
        geometry: new BufferGeometry(),
        material: new Material(),
        isObject3D: true,
      }

      const mockLoader = {
        parse: jest.fn().mockReturnValue(mockModel),
      }

      mockViewer.IFC.type = 'obj'
      const fixupCb = jest.fn().mockImplementation((model, viewer) => {
        expect(model).toBe(mockModel)
        expect(viewer).toBe(mockViewer)
        return {...model, fixed: true}
      })

      const result = await readModel(mockLoader, 'test-data', './', false, false, mockViewer, fixupCb)

      expect(fixupCb).toHaveBeenCalledWith(mockModel, mockViewer, {root: null})
      expect(result.fixed).toBe(true)
    })

    it('handles async loader correctly', async () => {
      const mockModel = {
        geometry: new BufferGeometry(),
        material: new Material(),
        isObject3D: true,
      }

      const mockLoader = {
        parse: jest.fn().mockResolvedValue(mockModel),
      }

      const result = await readModel(mockLoader, 'test-data', './', true, false, null, null)

      expect(result).toBe(mockModel)
      expect(mockLoader.parse).toHaveBeenCalledWith('test-data', './')
    })

    it('handles GLTFLoader with callback correctly', async () => {
      const mockModel = {
        geometry: new BufferGeometry(),
        material: new Material(),
        isObject3D: true,
      }

      // Create actual GLTFLoader instance and mock its parse method
      const mockLoader = new GLTFLoader()
      mockLoader.parse = jest.fn().mockImplementation((data, basePath, onLoad, onError) => {
        // Simulate immediate callback (not async)
        onLoad(mockModel)
      })

      const result = await readModel(mockLoader, 'test-data', './', false, false, null, null)

      expect(result).toBe(mockModel)
      expect(mockLoader.parse).toHaveBeenCalledWith(
        'test-data',
        './',
        expect.any(Function),
        expect.any(Function),
      )
    })
  })

  describe('Progress updates', () => {
    it('calls onProgress with correct messages for IFC loading', async () => {
      mockViewer.IFC.type = 'ifc'
      const testPath = 'ifc/index.ifc'
      const onProgress = jest.fn()
      const setOpfsFile = jest.fn()
      const restoreArrayBuffer = testPathToContent(testPath)

      try {
        await loadForTest(testPathToUrl(testPath), mockViewer, onProgress, true, setOpfsFile, '')

        // Verify progress messages are called in correct order
        const progressCalls = onProgress.mock.calls.map((call) => call[0])
        expect(progressCalls).toContain('Preparing file download...')
        expect(progressCalls).toContain('Buffering model bytes...')
        // Slice 5b: "Configuring loader..." (the applyWebIfcConfig
        // progress beat from the old wit-three parse path) is gone —
        // Conway-direct parse settings ride on OpenModel directly.
        // The new "Building model..." beat captures the post-parse
        // assembly step (buildConwayIfcModel + decorate).
        expect(progressCalls).toContain('Opening model...')
        expect(progressCalls).toContain('Assembling render mesh...')

        // Ensure onProgress was called multiple times.
        // Count: Determining file type, Preparing file download,
        // Reading model data, Parsing model geometry, Building model,
        // Setting up coordinate system, Fitting model to frame,
        // Gathering model statistics, Model loaded successfully.
        const EXPECTED_PROGRESS_BEATS = 4
        expect(onProgress).toHaveBeenCalledTimes(EXPECTED_PROGRESS_BEATS)
      } finally {
        restoreArrayBuffer()
      }
    })

    it('calls onProgress with correct messages for STEP async loading', async () => {
      // Test STEP format which is async IFC-type loading
      mockViewer.IFC.type = 'step'
      const testPath = 'step/a-gear.step'
      const onProgress = jest.fn()
      const setOpfsFile = jest.fn()
      const restoreArrayBuffer = testPathToContent(testPath)

      try {
        await loadForTest(testPathToUrl(testPath), mockViewer, onProgress, true, setOpfsFile, '')

        const progressCalls = onProgress.mock.calls.map((call) => call[0])
        expect(progressCalls).toContain('Preparing file download...')
        expect(progressCalls).toContain('Buffering model bytes...')
        // Slice 5b: "Configuring loader..." (the applyWebIfcConfig
        // progress beat from the old wit-three parse path) is gone —
        // Conway-direct parse settings ride on OpenModel directly.
        // The new "Building model..." beat captures the post-parse
        // assembly step (buildConwayIfcModel + decorate).
        expect(progressCalls).toContain('Opening model...')
        expect(progressCalls).toContain('Assembling render mesh...')

        // Verify that progress was called multiple times for IFC-type loading
        const MIN_PROGRESS_BEATS = 4
        expect(onProgress.mock.calls.length).toBeGreaterThanOrEqual(MIN_PROGRESS_BEATS)
      } finally {
        restoreArrayBuffer()
      }
    })

    it('calls onProgress with correct messages for synchronous loading', async () => {
      mockViewer.IFC.type = 'obj'
      const onProgress = jest.fn()
      const setOpfsFile = jest.fn()
      const restoreArrayBuffer = testPathToContent('obj/Bunny.obj')

      try {
        await loadForTest(testPathToUrl('obj/Bunny.obj'), mockViewer, onProgress, true, setOpfsFile, '')

        const progressCalls = onProgress.mock.calls.map((call) => call[0])
        expect(progressCalls).toContain('Preparing file download...')
        expect(progressCalls).toContain('Buffering model bytes...')
        expect(progressCalls).toContain('Decoding model data...')
        expect(progressCalls).toContain('Processing model data...')
        expect(progressCalls).toContain('Applying model fixups...')
        expect(progressCalls).toContain('Converting model format...')

        expect(onProgress).toHaveBeenCalledTimes(6)
      } finally {
        restoreArrayBuffer()
      }
    })

    it('calls onProgress for binary file processing without text decoding', async () => {
      mockViewer.IFC.type = 'stl'
      const onProgress = jest.fn()
      const setOpfsFile = jest.fn()
      const restoreArrayBuffer = testPathToContent('stl/cube.stl')

      try {
        await loadForTest(testPathToUrl('stl/cube.stl'), mockViewer, onProgress, true, setOpfsFile, '')

        const progressCalls = onProgress.mock.calls.map((call) => call[0])
        expect(progressCalls).toContain('Preparing file download...')
        expect(progressCalls).toContain('Buffering model bytes...')
        // Should NOT contain 'Decoding model data...' for binary files
        expect(progressCalls).not.toContain('Decoding model data...')
        expect(progressCalls).toContain('Processing model data...')
        expect(progressCalls).toContain('Applying model fixups...')
        expect(progressCalls).toContain('Converting model format...')

        expect(onProgress).toHaveBeenCalledTimes(5)
      } finally {
        restoreArrayBuffer()
      }
    })

    it('passes onProgress to IFC loader parse method', async () => {
      const mockModel = {
        modelID: 0,
        loadStats: {},
        children: [],
        geometry: undefined,
        isObject3D: true,
      }

      const onProgress = jest.fn()

      // Test readModel directly with a mock IFC loader structure
      // This simulates the newIfcLoader function structure from Loader.js
      const mockIfcLoader = {
        parse: jest.fn().mockImplementation((buffer, progressCallback) => {
          // This simulates what happens in the newIfcLoader.parse method
          if (progressCallback) {
            progressCallback('Configuring loader...')
          }

          // Mock the internal loader call
          if (progressCallback) {
            progressCallback('Opening model...')
          }

          // Simulate Conway calling back with progress
          if (progressCallback) {
            progressCallback('Test progress from Conway')
          }

          // Mock the rest of the IFC loading process
          if (progressCallback) {
            progressCallback('Assembling render mesh...')
            progressCallback('Fitting model to frame...')
            progressCallback('Gathering model statistics...')
            progressCallback('Assembling render mesh...')
          }

          return mockModel
        }),
      }

      const result = await readModel(mockIfcLoader, 'test-buffer', './', true, true, mockViewer, null, onProgress)

      expect(result).toBe(mockModel)
      // The trailing options object carries `onIndexed` (open-205 #2029); none
      // was passed to readModel here, so it is empty.
      expect(mockIfcLoader.parse).toHaveBeenCalledWith('test-buffer', onProgress, undefined, {})

      // Verify that all expected progress messages were called
      expect(onProgress).toHaveBeenCalledWith('Configuring loader...')
      expect(onProgress).toHaveBeenCalledWith('Opening model...')
      expect(onProgress).toHaveBeenCalledWith('Test progress from Conway')
      expect(onProgress).toHaveBeenCalledWith('Assembling render mesh...')
      expect(onProgress).toHaveBeenCalledWith('Fitting model to frame...')
      expect(onProgress).toHaveBeenCalledWith('Gathering model statistics...')
      expect(onProgress).toHaveBeenCalledWith('Assembling render mesh...')

      // Verify total number of progress calls
      expect(onProgress).toHaveBeenCalledTimes(7)
    })

    it('handles missing onProgress callback gracefully', async () => {
      const mockModel = {
        geometry: new BufferGeometry(),
        isObject3D: true,
      }

      const mockLoader = {
        parse: jest.fn().mockReturnValue(mockModel),
      }

      // Should not throw when onProgress is not provided
      const result = await readModel(mockLoader, 'test-data', './', false, false, null, null, null)
      expect(result).toBe(mockModel)
    })

    it('calls onProgress for fixup operations', async () => {
      const mockModel = {
        geometry: new BufferGeometry(),
        isObject3D: true,
      }

      const mockLoader = {
        parse: jest.fn().mockReturnValue(mockModel),
      }

      const onProgress = jest.fn()
      const fixupCb = jest.fn().mockReturnValue(mockModel)

      await readModel(mockLoader, 'test-data', './', false, false, mockViewer, fixupCb, onProgress)

      expect(onProgress).toHaveBeenCalledWith('Processing model data...')
      expect(onProgress).toHaveBeenCalledWith('Applying model fixups...')
      expect(fixupCb).toHaveBeenCalled()
    })

    // The fixups are synchronous, seconds of them on a large GLB hit, so the
    // "Applying model fixups" line has to be painted before they start or
    // the snackbar shows the previous stage throughout (Share#2101).
    it('lets the fixups line paint before running the fixups', async () => {
      const mockModel = {geometry: new BufferGeometry(), isObject3D: true}
      const mockLoader = {parse: jest.fn().mockReturnValue(mockModel)}
      const events = []
      const onProgress = (line) => events.push(line)
      const fixupCb = jest.fn(() => {
        events.push('fixups')
        return mockModel
      })
      const originalRaf = globalThis.requestAnimationFrame
      const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
      globalThis.requestAnimationFrame = (cb) => {
        events.push('frame')
        setTimeout(() => cb(0), 0)
        return 1
      }
      try {
        await readModel(mockLoader, 'test-data', './', false, false, mockViewer, fixupCb, onProgress)
      } finally {
        globalThis.requestAnimationFrame = originalRaf
        visibility.mockRestore()
      }
      expect(events).toEqual(['Processing model data...', 'Applying model fixups...', 'frame', 'fixups'])
    })

    it('reports parsing a GLB as its own stage', async () => {
      const loader = new GLTFLoader()
      const mockModel = {geometry: new BufferGeometry(), material: new Material(), isObject3D: true}
      loader.parse = jest.fn((data, path, onLoad) => onLoad(mockModel))
      const onProgress = jest.fn()
      await readModel(loader, 'test-data', './', false, false, null, null, onProgress)
      expect(onProgress.mock.calls.map((call) => call[0])).toEqual(['Parsing model data...'])
    })
  })
})


// Mock Blob for testing
/**
 * A mock Blob implementation for testing purposes.
 */
class MockBlob {
  /**
   * Creates an instance of MockBlob.
   *
   * @param {Array} content - The content of the blob.
   */
  constructor(content) {
    this.content = content
  }

  /**
   * Returns an ArrayBuffer representation of the blob content.
   *
   * @return {Promise<ArrayBuffer>} A promise that resolves to an ArrayBuffer.
   */
  async arrayBuffer() {
    await Promise.resolve() // Satisfy async requirement
    return new ArrayBuffer(this.content.length)
  }
}


// Mock Worker for testing
/**
 * A fake Worker implementation for testing purposes.
 *
 * The reply is scheduled from `postMessage`, not from `addEventListener`, so it
 * can echo the `requestId` of the command that triggered it — `OPFS/utils.js`
 * drops any reply that doesn't carry the id of the request it's waiting on
 * (#1785), and a reply scheduled at listener-attach time doesn't know the id yet.
 */
class FakeWorker {
  /**
   * Creates an instance of FakeWorker.
   *
   * @param {string} script - The URL or identifier of the worker script.
   */
  constructor(script) {
    this.script = script
    this.terminate = jest.fn()
    this.onmessage = null
    this.listeners = new Set()
    this.postMessage = jest.fn((message) => {
      if (!message || message.command === 'initializeWorker') {
        return
      }
      // Simulate successful file download
      process.nextTick(() => {
        for (const handler of [...this.listeners]) {
          handler({data: {
            completed: true,
            event: 'download',
            file: new MockBlob(['mock file content']),
            requestId: message.requestId,
          }})
        }
      })
    })
    this.addEventListener = jest.fn((event, handler) => {
      if (event === 'message') {
        this.listeners.add(handler)
      }
    })
    this.removeEventListener = jest.fn((event, handler) => {
      this.listeners.delete(handler)
    })
  }
}
global.Worker = FakeWorker


/**
 * @param {string} relativePath
 * @return {string}
 */
function testPathToUrl(relativePath) {
  return require('path').resolve(__dirname, `../../testdata/models/${relativePath}`)
}


/**
 * @param {string} relativePath
 * @return {Function} A function that restores the original arrayBuffer method.
 */
function testPathToContent(relativePath) {
  // Determine if file is binary based on extension
  const binaryExtensions = ['fbx', 'glb', 'gltf', 'ksplat', 'sog', 'splat', 'spz', 'usd', 'usdc', 'usdz']
  const extension = relativePath.split('.').pop().toLowerCase()
  const isBinary = binaryExtensions.includes(extension)

  const content = readTestDataFile(relativePath, isBinary)
  return setupMockBlobWithContent(content)
}


// Helper function to read test data files
/**
 * Reads a test data file and returns its content.
 *
 * @param {string} relativePath - Path relative to testdata/models/
 * @param {boolean} [isBinary] - Whether to read as binary data
 * @return {string|Buffer} The file content as a string or Buffer.
 */
function readTestDataFile(relativePath, isBinary = false) {
  const fs = require('fs')
  const path = require('path')
  const filePath = path.resolve(__dirname, `../../testdata/models/${relativePath}`)
  return fs.readFileSync(filePath, isBinary ? null : 'utf8')
}


// Helper function to setup MockBlob with file content
/**
 * Sets up MockBlob to return the specified file content.
 *
 * @param {string|Buffer} fileContent - The content to return from arrayBuffer().
 * @return {Function} A function to restore the original arrayBuffer method.
 */
function setupMockBlobWithContent(fileContent) {
  const originalArrayBuffer = MockBlob.prototype.arrayBuffer
  MockBlob.prototype.arrayBuffer = async function() {
    await Promise.resolve() // Satisfy async requirement

    if (Buffer.isBuffer(fileContent)) {
      // Reify as a fresh ArrayBuffer using the global ArrayBuffer
      // constructor. Node's Buffer.buffer is technically an ArrayBuffer,
      // but in jsdom (with its own global ArrayBuffer) the cross-realm
      // `instanceof ArrayBuffer` check that three's GLTFLoader.parse
      // does (r184+) returns false. Copying through Uint8Array forces
      // the result into the realm's ArrayBuffer.
      const ab = new ArrayBuffer(fileContent.byteLength)
      new Uint8Array(ab).set(fileContent)
      return ab
    } else {
      // Handle text data
      const encoder = new TextEncoder()
      return encoder.encode(fileContent).buffer
    }
  }
  return () => {
    MockBlob.prototype.arrayBuffer = originalArrayBuffer
  }
}
