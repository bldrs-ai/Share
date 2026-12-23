import {createHash} from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'


// Conway's single-threaded web build (the one every deploy runs,
// src/engine/engineThreading.js) ships with its wasm embedded in the JS glue
// as a string. Share bundles that glue twice, into `index.js` for the
// main-thread fallback engine and into `Engine.worker.js`, so a visitor
// downloaded about 500 KB of compressed wasm with the page and again with the
// first model. This plugin writes the wasm to a file of its own at build time
// and has the glue fetch it, only when an engine starts.
//
// The file name carries a content hash. Emscripten minifies the import and
// export names the glue and the wasm share, so a glue paired with another
// build's wasm would fail or misbehave; the hash means a bundle can only ever
// ask for its own. It also makes the file safe to cache for good
// (netlify.toml, `/wasm/*`), which matters because each model has a worker,
// and so an engine start, of its own.


/** Directory under the build output, and URL path under the site root. */
export const WASM_DIR = 'wasm'

const GLUE_FILTER = /[\\/]ConwayGeomWasmWeb\.js$/
const HASH_LENGTH = 16

const EMBED_START = 'function findWasmBinary(){return binaryDecode('
const EMBED_END = ')}function getBinarySync('
const INSTANTIATE = 'async function instantiateAsync(binary,binaryFile,imports)' +
  '{return instantiateArrayBuffer(binaryFile,imports)}'

// Streaming compiles while downloading, but the browser refuses it unless the
// server labels the file `application/wasm`; any other label takes the
// ArrayBuffer path. A failure throws instead of going through Emscripten's
// `abort()`, whose "Aborted(" text engineModelLoad.js reads as out of memory.
const INSTANTIATE_BY_URL = 'async function instantiateAsync(binary,binaryFile,imports){' +
  'const response=await fetch(binaryFile,{credentials:"same-origin"});' +
  'if(!response.ok){throw new Error("Conway wasm: HTTP "+response.status)}' +
  'if(WebAssembly.instantiateStreaming&&' +
  '(response.headers.get("content-type")||"").startsWith("application/wasm"))' +
  '{return WebAssembly.instantiateStreaming(response,imports)}' +
  'return WebAssembly.instantiate(await response.arrayBuffer(),imports)}'


/**
 * Split Conway's web glue into the wasm it embeds and glue that fetches it.
 *
 * Throws unless each piece is found exactly once, so a Conway bump that
 * changes the glue fails the build rather than shipping the wasm embedded
 * again, or not at all.
 *
 * @param {string} source text of ConwayGeomWasmWeb.js
 * @return {{contents: string, fileName: string, wasm: Uint8Array}}
 */
export function externalizeWasm(source) {
  const start = indexOfOnly(source, EMBED_START)
  const end = indexOfOnly(source, EMBED_END)
  const literal = source.slice(start + EMBED_START.length, end)
  const wasm = decodeEmbedded(literal)
  if (!WebAssembly.validate(wasm)) {
    throw new Error('conwayWasm: the bytes embedded in ConwayGeomWasmWeb.js are not valid wasm')
  }
  const hash = createHash('sha256').update(wasm).digest('hex').slice(0, HASH_LENGTH)
  const fileName = `ConwayGeomWasmWeb-${hash}.wasm`
  // Relative to the bundle, not the page: the page's URL is a deep model
  // route, while every bundle holding this glue is emitted at the site root.
  const findByUrl = 'function findWasmBinary(){return new URL(' +
    `${JSON.stringify(`./${WASM_DIR}/${fileName}`)},import.meta.url).href`
  const glue = source.slice(0, start) + findByUrl + source.slice(end + 1)
  const at = indexOfOnly(glue, INSTANTIATE)
  return {
    contents: glue.slice(0, at) + INSTANTIATE_BY_URL + glue.slice(at + INSTANTIATE.length),
    fileName,
    wasm,
  }
}


/**
 * @param {string} buildDir site root of the build output
 * @return {object} an esbuild plugin
 */
export function makeConwayWasmPlugin(buildDir) {
  return {
    name: 'conwayWasm',
    setup(build) {
      build.onLoad({filter: GLUE_FILTER}, async (args) => {
        const {contents, fileName, wasm} = externalizeWasm(await fs.readFile(args.path, 'utf8'))
        const dir = path.join(buildDir, WASM_DIR)
        await fs.mkdir(dir, {recursive: true})
        // The page and worker builds run at once and both write this file.
        // Same name means same bytes, so whichever lands last is right.
        await fs.writeFile(path.join(dir, fileName), wasm)
        return {contents, loader: 'js'}
      })
    },
  }
}


/**
 * @param {string} source
 * @param {string} text
 * @return {number} index of the only occurrence of `text`
 */
function indexOfOnly(source, text) {
  const at = source.indexOf(text)
  if (at === -1 || source.indexOf(text, at + 1) !== -1) {
    throw new Error(`conwayWasm: expected ConwayGeomWasmWeb.js to contain exactly one "${text}". ` +
      'Conway\'s glue has changed; update tools/esbuild/conwayWasm.js to match.')
  }
  return at
}


/**
 * Undo Emscripten's binary string encoding, as the glue's own `binaryDecode`
 * does: one character per byte, with 256 standing for a zero byte.
 *
 * @param {string} literal the JS string literal, quotes included
 * @return {Uint8Array}
 */
function decodeEmbedded(literal) {
  // The literal is code from a pinned dependency that this build bundles and
  // runs anyway. Parsing it by hand would mean reimplementing JS escapes.
  const text = new Function(`return ${literal}`)()
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    bytes[i] = (~c >> 8) & c
  }
  return bytes
}
