/** @jest-environment node */ // eslint-disable-line jsdoc/check-tag-names
import fs from 'node:fs'
import path from 'node:path'


/**
 * The engine host is the one owner of every engine (open-t200 slice 1b;
 * design/tracks/open-t200/layering.md §4.1–§4.2, the static guards of its §7
 * "1b"). Read off the source, so a new owner fails here before it can leak:
 *   - `viewer/ifc/ShareIfc.js` constructs no engine and closes none: the
 *     viewer owns no engine (its build's is a lease Containers/viewer.js
 *     holds; a model's, its session's);
 *   - only `engine/EngineHost.js` imports `spawnEngine.js` or constructs a
 *     `ConwayEngine`, so every engine is a lease;
 *   - no production file outside `src/engine` reads a lease's or an engine's
 *     `kind`: a caller that must vary asks `engine.capabilities`, and one that
 *     prints where an engine runs goes through Engine.js#engineName.
 * Each is shown to fire on a planted line, because a guard that silently
 * stopped firing looks exactly like a codebase that obeys it.
 */


const SRC = path.resolve(__dirname, '..')


/**
 * @param {string} dir absolute
 * @return {Array<string>} every source file under it, absolute
 */
function sourceFiles(dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...sourceFiles(full))
    } else if (/\.(js|jsx|ts|tsx|mjs)$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}


/**
 * @param {string} rel path from `src/`
 * @return {boolean} production code: not a test, spec, fixture, mock or e2e helper
 */
function isProduction(rel) {
  return !rel.startsWith('tests/') && !/\.(test|spec|fixture)\./.test(rel) && !rel.includes('__mocks__/')
}


/**
 * @param {string} code
 * @return {string} the code with block and line comments blanked out, so prose
 *   that names what the guard forbids is not code
 */
function stripComments(code) {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
}


/** @return {Array<{rel: string, code: string}>} production files under src, comments stripped */
function productionSources() {
  return sourceFiles(SRC)
    .map((file) => ({rel: path.relative(SRC, file).split(path.sep).join('/'), file}))
    .filter(({rel}) => isProduction(rel))
    .map(({rel, file}) => ({rel, code: stripComments(fs.readFileSync(file, 'utf8'))}))
}


const SPAWN_IMPORT = /from\s+['"][^'"]*\/spawnEngine['"]|import\(\s*['"][^'"]*\/spawnEngine['"]\s*\)/
const CONSTRUCTS_CONWAY_ENGINE = /new\s+ConwayEngine\s*\(/
const CONSTRUCTS_WORKER_ENGINE = /new\s+WorkerEngine\s*\(/
const CONSTRUCTS_IFC_API = /new\s+IfcAPI\s*\(/
// Where each lower-level construction is the engine's own: spawnEngine.js
// makes the WorkerEngine the host asks for; ConwayEngine.js and the worker's
// handler each wrap one Conway IfcAPI (review of #2417, N3).
const MAY_CONSTRUCT_WORKER_ENGINE = new Set(['engine/spawnEngine.js'])
const MAY_CONSTRUCT_IFC_API = new Set(['engine/ConwayEngine.js', 'engine/engineHandler.js'])
const READS_KIND = /\b(?:engine|lease|Engine|Lease)\??\.kind\b/
// What constructing or closing an engine looks like in ShareIfc.js.
const SHARE_IFC_OWNS = [
  /new\s+ConwayEngine\s*\(/, /new\s+IfcAPI\s*\(/, /spawnWorkerEngine/, /\.close\s*\(/, /\.release\s*\(/,
  /CloseModel\s*\(/, /terminate\s*\(/,
]


/**
 * @param {Array<{rel: string, code: string}>} sources
 * @return {Array<string>} the files other than EngineHost.js that spawn or construct an engine
 */
function engineMakers(sources) {
  return sources
    .filter(({rel, code}) =>
      (rel !== 'engine/EngineHost.js' && rel !== 'engine/spawnEngine.js' &&
        (SPAWN_IMPORT.test(code) || CONSTRUCTS_CONWAY_ENGINE.test(code))) ||
      (!MAY_CONSTRUCT_WORKER_ENGINE.has(rel) && CONSTRUCTS_WORKER_ENGINE.test(code)) ||
      (!MAY_CONSTRUCT_IFC_API.has(rel) && CONSTRUCTS_IFC_API.test(code)))
    .map(({rel}) => rel)
}


/**
 * @param {Array<{rel: string, code: string}>} sources
 * @return {Array<string>} the files outside src/engine that read an engine's or a lease's kind
 */
function kindReaders(sources) {
  return sources.filter(({rel, code}) => !rel.startsWith('engine/') && READS_KIND.test(code)).map(({rel}) => rel)
}


describe('engine/EngineHost: the one owner of every engine (static guards)', () => {
  const sources = productionSources()

  it('reads the source tree it guards', () => {
    expect(sources.map(({rel}) => rel)).toEqual(expect.arrayContaining([
      'engine/EngineHost.js', 'viewer/ifc/ShareIfc.js', 'loader/Loader.js', 'session/modelSession.js',
    ]))
  })

  it('ShareIfc.js constructs no engine and closes none', () => {
    const {code} = sources.find(({rel}) => rel === 'viewer/ifc/ShareIfc.js')
    expect(SHARE_IFC_OWNS.filter((pattern) => pattern.test(code)).map(String)).toEqual([])
    // Fires on what ShareIfc did before slice 1b, and on the lower-level ways
    // to end an engine.
    for (const planted of [
      'this.engine = new ConwayEngine()', 'model?.engine?.close()', 'this.ifcAPI.CloseModel(0)',
      'worker.terminate()', 'this.ifcAPI = new IfcAPI()',
    ]) {
      expect(SHARE_IFC_OWNS.some((pattern) => pattern.test(planted)), planted).toBe(true)
    }
  })

  it('only EngineHost.js imports spawnEngine.js or constructs a ConwayEngine, and nothing else news an engine', () => {
    expect(engineMakers(sources)).toEqual([])
    expect(engineMakers([
      {rel: 'loader/ShareIfcLoader.js', code: 'import {spawnWorkerEngine} from \'../engine/spawnEngine\''},
      {rel: 'viewer/ifc/ShareIfc.js', code: 'this.engine = new ConwayEngine()'},
      {rel: 'app/engineDevHook.js', code: 'const session = new WorkerEngine(transport)'},
      {rel: 'engine/engineModelLoad.js', code: 'const api = new IfcAPI()'},
      {rel: 'engine/spawnEngine.js', code: 'const session = new WorkerEngine(transport)'},
      {rel: 'engine/engineHandler.js', code: 'created = new IfcAPI()'},
    ])).toEqual(['loader/ShareIfcLoader.js', 'viewer/ifc/ShareIfc.js', 'app/engineDevHook.js', 'engine/engineModelLoad.js'])
  })

  it('no production file outside src/engine reads a lease\'s or an engine\'s kind', () => {
    expect(kindReaders(sources)).toEqual([])
    expect(kindReaders([
      {rel: 'loader/Loader.js', code: 'glbVerbose(`ran in the ${engine.kind} engine`)'},
      {rel: 'session/modelSession.js', code: 'if (lease?.kind === \'worker\') {}'},
      {rel: 'engine/EngineHost.js', code: 'lease.kind'},
    ])).toEqual(['loader/Loader.js', 'session/modelSession.js'])
  })
})
