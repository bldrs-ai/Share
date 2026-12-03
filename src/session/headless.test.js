/** @jest-environment node */ // eslint-disable-line jsdoc/check-tag-names
import fs from 'node:fs'
import path from 'node:path'
import {BatchedMesh} from 'three'
import {getModelSessionHost, LoadState} from './index'
import {resetModelSessionHostForTest} from './modelSession'
import {EngineHost} from '../engine/EngineHost'
import {load} from '../loader/Loader'
import {registerInMemoryUpload, resetInMemoryUploadsForTest} from '../loader/inMemoryUploads'
import {installBvhPatches} from '../model/bvhPatch'
import {resolveBatchedHighlight} from '../model/batchedHighlight'
import {buildOccurrencePathIndex} from '../model/batchedInstanceTables'
import {occurrenceRef, parseRef} from '../model/visibilityRefs'
import {occurrencePathKey} from '../utils/occurrencePaths'


/**
 * The headless run (design/tracks/open-t200/layering.md §6; slice 3a): the
 * session layer and everything below it open an IFC and a STEP model under
 * Node, with no `window` and no `document`. The page's model session host,
 * the real loader over real Conway, the engine in process.
 *
 * It can fail: a module that touches the DOM at import (`utils/location.js`
 * before 3a) fails the import, one that touches it at call (`utils/event.js`'s
 * reload guard on an upload's load, before 3a) fails the load, and one that
 * defines `window` to get by fails the last assertion.
 */


const PUBLIC = path.resolve(__dirname, '../../public')
// A cold engine (wasm compile) and a parse per model.
const TIMEOUT_MS = 120_000


/**
 * A picked file, held in this process's memory: the path a browser without
 * OPFS takes (inMemoryUploads.js), so there is no fetch and no OPFS.
 *
 * @param {string} name a file under public/
 * @return {object} the source `session.load` takes
 */
function heldFile(name) {
  const bytes = fs.readFileSync(path.join(PUBLIC, name))
  const file = {
    name,
    size: bytes.length,
    lastModified: 1,
    arrayBuffer: () => Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)),
    text: () => Promise.resolve(bytes.toString('utf8')),
  }
  const storageId = registerInMemoryUpload(file, path.extname(name).substring(1))
  return {url: `http://localhost/${storageId}`, displayName: name}
}


/**
 * @param {object} root a session's root
 * @return {Array<BatchedMesh>} the batches under it
 */
function batchesUnder(root) {
  const out = []
  root.traverse((obj) => {
    if (obj instanceof BatchedMesh) {
      out.push(obj)
    }
  })
  return out
}


describe('session/headless: an IFC and a STEP open under Node', () => {
  let restoreBvh
  let consoleLog
  let engineHost
  let host

  beforeAll(() => {
    expect(typeof window).toBe('undefined')
    expect(typeof document).toBe('undefined')
    restoreBvh = installBvhPatches()
    // conway announces itself on console.log; not this test's subject.
    consoleLog = jest.spyOn(console, 'log').mockImplementation(() => undefined)
  })

  afterAll(() => {
    consoleLog.mockRestore()
    restoreBvh()
    resetInMemoryUploadsForTest()
    resetModelSessionHostForTest()
    expect(typeof window).toBe('undefined')
    expect(typeof document).toBe('undefined')
  })

  beforeEach(() => {
    engineHost = new EngineHost({installGate: false})
    host = getModelSessionHost().configure({load, engineHost})
  })

  it('opens index.ifc: ready, its tree, a property read, an e ref, its batches, and close releases', async () => {
    const session = host.open('index.ifc')
    const model = await session.load(heldFile('index.ifc'))

    expect(session.loadState).toBe(LoadState.READY)
    expect(session.state.get('isModelReady')).toBe(true)
    const rootElement = session.state.get('rootElement')
    expect(rootElement?.type).toBe('IFCPROJECT')
    const batches = batchesUnder(session.root)
    expect(batches.length).toBeGreaterThan(0)
    expect(batches.some((batch) => batch.instanceCount > 0)).toBe(true)

    const element = rootElement.children[0]
    const props = await model.getItemProperties(element.expressID)
    expect(props.GlobalId.value).toMatch(/^[0-9A-Za-z_$]{22}$/)

    const leaf = firstLeaf(rootElement)
    const ref = parseRef(`e${leaf.expressID}`)
    expect(resolveBatchedHighlight(session.root, [ref.id]).length).toBeGreaterThan(0)

    // The engine is in process: a WorkerEngine over the in-process transport,
    // spawnWorkerEngine's fallback with no Worker (layering.md §4.1).
    expect(engineHost.snapshot().filter((row) => row.owner === session.id).map((row) => row.kind))
      .toEqual(['inProcess'])
    host.closeActive()
    expect(engineHost.snapshot()).toEqual([])
  }, TIMEOUT_MS)

  it('opens index.step: ready, its tree, a product\'s name, an o ref, its batches, and close releases', async () => {
    const session = host.open('index.step')
    const model = await session.load(heldFile('index.step'))

    expect(session.loadState).toBe(LoadState.READY)
    const rootElement = session.state.get('rootElement')
    expect(rootElement).toBeTruthy()
    const batches = batchesUnder(session.root)
    expect(batches.some((batch) => batch.instanceCount > 0)).toBe(true)

    const product = rootElement.children[0]
    const props = await model.getItemProperties(product.expressID)
    expect(typeof (props.Name?.value ?? props.name)).toBe('string')

    // An `o` ref, as a link or the assistant names an occurrence, resolves to
    // the instances placed at that path.
    const withPaths = batches.find((batch) => batch.instanceOccurrencePaths)
    const placed = withPaths.instanceOccurrencePaths.find((p) => p?.length > 0)
    const ref = parseRef(occurrenceRef(placed))
    expect(ref?.kind).toBe('o')
    const batchIds = buildOccurrencePathIndex(withPaths).get(occurrencePathKey(ref.ids))
    expect(batchIds?.length).toBeGreaterThan(0)

    host.closeActive()
    expect(engineHost.snapshot()).toEqual([])
  }, TIMEOUT_MS)
})


/**
 * @param {object} node a spatial tree node
 * @return {object} its first leaf
 */
function firstLeaf(node) {
  let at = node
  while (at.children?.length > 0) {
    at = at.children[0]
  }
  return at
}
