import fs from 'node:fs'
import * as path from 'node:path'
import esbuild from 'esbuild'
import {fileURLToPath} from 'url'
import {assertAiSdkNotInMain, assertGfmNotInMain} from './assistEntry.js'
import config, {staticCopyPlugin} from './common.js'
import {assertLazyOnlyNotInFirstLoad, pageBuilds} from './pageBuilds.js'
import {proModuleBuilds} from './proModules.js'


const repoRoot = path.resolve(fileURLToPath(import.meta.url), '../../../')

// Main build
// The one build that owns the `public/` → `docs/` copy. Every build below
// runs concurrently under the `Promise.all` at the foot of this file, and the
// copy plugin creates its destination with a check-then-`mkdir`, so sharing it
// across them races and intermittently fails the whole build with
// `EEXIST: mkdir docs`. The workers and pro modules emit single bundles and
// never needed the asset tree. See `plugins.js#makeStaticCopyPlugin`.
//
// The main page is code-split; the subscribe page and the two entries the
// assistant loads on demand are not. See `pageBuilds.js`. The Assist runtime
// (the AI SDK) is emitted as `docs/assist/runtime.js` and loaded only when the
// assistant first sends; `assertAiSdkNotInMain` fails the build if the SDK
// reaches either page. See `assistEntry.js`.
const pages = pageBuilds(config, staticCopyPlugin)
const checkLazyEntries = (result) => {
  assertAiSdkNotInMain(result.metafile)
  assertGfmNotInMain(result.metafile)
  return result
}
const mainBuild = esbuild.build(pages.index).then(checkLazyEntries).then((result) => {
  assertLazyOnlyNotInFirstLoad(result.metafile)
  return result
})
const otherEntriesBuild = esbuild.build(pages.otherEntries).then(checkLazyEntries)

// Workers
//
// Each worker entry produces TWO bundles: ESM (preferred, used when
// the browser supports module workers) + classic IIFE (fallback for
// old iOS, Samsung Internet, quirky Chromes). The service wrappers
// (`OPFSService.js`, `GlbWriterService.js`) feature-detect at
// runtime and pick the right URL.
const buildDir = path.resolve(repoRoot, 'docs')

/**
 * Stand up the ESM + classic-IIFE bundles for a worker source file.
 *
 * @param {string} sourceRelPath path relative to `src/`, e.g. `'OPFS/OPFS.worker.js'`
 * @param {string} bundleBaseName basename of the output, e.g. `'OPFS.worker'`
 *   — produces `<buildDir>/<bundleBaseName>.js` + `.classic.js`
 * @return {Array<Promise>} two esbuild build Promises
 */
function workerBuilds(sourceRelPath, bundleBaseName) {
  const sourceFile = path.resolve(repoRoot, 'src', sourceRelPath)
  const outBase = path.join(buildDir, bundleBaseName)
  return [
    esbuild.build({
      ...config,
      entryPoints: [sourceFile],
      outdir: undefined,
      outfile: `${outBase}.js`,
      format: 'esm',
    }),
    esbuild.build({
      ...config,
      entryPoints: [sourceFile],
      outdir: undefined,
      outfile: `${outBase}.classic.js`,
      format: 'iife',
    }),
  ]
}

const opfsBuilds = workerBuilds('OPFS/OPFS.worker.js', 'OPFS.worker')
// GlbWriter worker — runs JSON.stringify + pako.gzip + extension
// injection + Bldrs container packing off the main thread so
// hover-pick / camera-controls stay responsive during the post-IFC-
// parse write. See `src/loader/GlbWriter.worker.js`.
const glbWriterBuilds = workerBuilds('loader/GlbWriter.worker.js', 'GlbWriter.worker')
// Per-model engine worker (design/new/engine-worker.md, `?feature=engineWorker`):
// one Conway engine per model, terminated on eviction. ESM only, unlike the
// two above: where module workers are missing the engine runs in process on
// the main thread through the same protocol (`src/engine/transports.js`),
// so a classic bundle would be a second engine build nobody loads.
const engineWorkerBuild = esbuild.build({
  ...config,
  entryPoints: [path.resolve(repoRoot, 'src', 'engine', 'Engine.worker.js')],
  outdir: undefined,
  outfile: path.join(buildDir, 'Engine.worker.js'),
  format: 'esm',
  // Single-threaded engine, always (src/engine/engineThreading.js says why a
  // define alone is not enough and sets the guarded global too).
  define: {...config.define, 'process.env.FORCE_SINGLE_THREAD': '"true"'},
})

// CAD kernel worker (create-320 Tier 2; design/new/create-engine.md
// §"Tier 2: SMLib"): SMLib's wasm, loaded only when a part is first built.
// ESM only, because `@classcad/smlibwasm` instantiates its wasm in a
// top-level await, which a classic worker cannot hold; every browser that
// runs Share's engine has module workers. Two settings no other bundle
// needs: the top-level await is allowed past the 2018 target (as `bigint`
// is in common.js, for the same reason), and the Emscripten glue's `node:`
// imports, reached only under Node, are left unresolved. The module finds
// its wasm with `new URL('smlibwasm.wasm', import.meta.url)`, which esbuild
// leaves as it is, so the file is copied beside the bundle.
const cadWorkerBuild = esbuild.build({
  ...config,
  entryPoints: [path.resolve(repoRoot, 'src', 'model', 'cad', 'Cad.worker.js')],
  outdir: undefined,
  outfile: path.join(buildDir, 'Cad.worker.js'),
  format: 'esm',
  supported: {...config.supported, 'top-level-await': true},
  external: ['node:*'],
}).then((result) => {
  const wasm = path.resolve(repoRoot, 'node_modules', '@classcad', 'smlibwasm', 'wasm', 'smlibwasm.wasm')
  fs.copyFileSync(wasm, path.join(buildDir, 'smlibwasm.wasm'))
  return result
})

// Render-worker measurement page (open-205 §9.1; offscreen-rendering.md §5b,
// tools/spikes/offscreen/README.md), served at /spike/offscreen/: its two
// bundles and its static index.html. Only when MEASUREMENT_TOOLS is set
// (vars.prod.js), so a normal build ships none of it. The page lives beside
// its source rather than in public/, which every build copies whole.
const withMeasurementTools = config.define['process.env.MEASUREMENT_TOOLS'] === 'true'
const spikeDir = path.resolve(repoRoot, 'tools', 'spikes', 'offscreen')
const spikeOutDir = path.join(buildDir, 'spike', 'offscreen')
const spikeBuilds = !withMeasurementTools ? [] : ['main', 'renderWorker'].map((name) => esbuild.build({
  ...config,
  entryPoints: [path.join(spikeDir, `${name}.js`)],
  outdir: undefined,
  outfile: path.join(spikeOutDir, `${name}.js`),
  format: 'esm',
}).then((result) => {
  fs.copyFileSync(path.join(spikeDir, 'index.html'), path.join(spikeOutDir, 'index.html'))
  return result
}))

// Pro modules — premium export code, built OUTSIDE `docs/` so it is never
// published; the authenticated `pro-module` Netlify Function is the only
// thing that can hand it out. See `proModules.js` and
// design/new/glb-export-premium.md §4.2.
const proBuilds = proModuleBuilds()


// Wait for every build to complete
Promise.all([
  mainBuild, otherEntriesBuild, ...opfsBuilds, ...glbWriterBuilds, engineWorkerBuild, cadWorkerBuild, ...proBuilds, ...spikeBuilds,
])
  .then(([result]) => {
    // Remove development resources from non-development builds
    if (config.define['process.env.MSW_IS_ENABLED'] !== 'true') {
      // eslint-disable-next-line no-console
      console.log('Removing MSW from build')
      fs.unlink(path.join(config.outdir, 'mockServiceWorker.js'), (err) => {
        if (err !== null) {
          console.warn('Unknown return from MSW unlink.  Expected null on success, got:', err)
        }
      })
    }
    if (process.env.ANALYZE === 'true') {
      const metaFilename = './tools/esbuild/bundle-analysis.json'
      fs.writeFileSync(metaFilename, JSON.stringify(result.metafile))
      // eslint-disable-next-line no-console
      console.log(`Bundle analysis at: ${metaFilename}`)
    }
    // eslint-disable-next-line no-console
    console.log('Build succeeded.')
  })
  .catch((err) => {
    console.error('Build failed:', err)
    process.exit(1)
  })
