import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import esbuild from 'esbuild'
import {WASM_DIR, externalizeWasm, makeConwayWasmPlugin} from './conwayWasm.js'


// Native ESM (jest-tools.config.js) has no `jest` global.
const {jest} = import.meta
const GLUE = fileURLToPath(new URL('../../node_modules/@bldrs-ai/conway/compiled/dependencies/conway-geom/' +
  'Dist/ConwayGeomWasmWeb.js', import.meta.url))
const MAX_GLUE_BYTES = 300000


describe('conwayWasm', () => {
  const source = fs.readFileSync(GLUE, 'utf8')

  it('moves the wasm out of the pinned Conway glue', () => {
    const {contents, fileName, wasm} = externalizeWasm(source)
    expect(WebAssembly.validate(wasm)).toBe(true)
    expect(fileName).toMatch(/^ConwayGeomWasmWeb-[0-9a-f]{16}\.wasm$/)
    expect(contents).toContain(`./${WASM_DIR}/${fileName}`)
    expect(contents.length).toBeLessThan(MAX_GLUE_BYTES)
  })

  it('fails when the glue is not the shape it knows, rather than shipping it unchanged', () => {
    expect(() => externalizeWasm(source.replace('return binaryDecode(', 'return decode(')))
      .toThrow(/expected ConwayGeomWasmWeb.js to contain exactly one/)
    expect(() => externalizeWasm(source.replace('async function instantiateAsync(', 'async function inst(')))
      .toThrow(/expected ConwayGeomWasmWeb.js to contain exactly one/)
  })

  describe('in a bundle', () => {
    let dir
    let load

    beforeAll(async () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conwayWasm-'))
      const result = await esbuild.build({
        entryPoints: [GLUE], bundle: true, format: 'esm', write: false, logLevel: 'silent',
        supported: {bigint: true}, plugins: [makeConwayWasmPlugin(dir)],
      })
      const text = result.outputFiles[0].text
      // Run the bundle as a site would serve it, at the root, but without
      // needing jest to load ESM.
      const body = text
        .replaceAll('import.meta.url', '"https://share.test/index.js"')
        .replace(/export\s*\{\s*(\w+) as default\s*\};?/, 'return $1')
      load = new Function('fetch', 'process', body)
    })

    afterAll(() => fs.rmSync(dir, {recursive: true, force: true}))

    const serve = (contentType) => jest.fn((url) => Promise.resolve(new Response(
      fs.readFileSync(path.join(dir, new URL(url).pathname)), {headers: {'content-type': contentType}})))

    // The second type is what a host that doesn't know .wasm sends; streaming
    // compilation would reject it.
    it.each(['application/wasm', 'application/octet-stream'])('starts the engine from %s', async (contentType) => {
      const fetch = serve(contentType)
      const module = await load(fetch, undefined)({noInitialRun: true})
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(fetch.mock.calls[0][0]).toMatch(/^https:\/\/share\.test\/wasm\/ConwayGeomWasmWeb-[0-9a-f]{16}\.wasm$/)
      expect(module.initializeGeometryProcessor()).toBe(true)
    })

    it('names the HTTP status when the file is missing', async () => {
      const fetch = () => Promise.resolve(new Response('Not Found', {status: 404}))
      await expect(load(fetch, undefined)({noInitialRun: true})).rejects.toThrow('Conway wasm: HTTP 404')
    })
  })
})
