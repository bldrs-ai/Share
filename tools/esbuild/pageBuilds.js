import * as path from 'node:path'
import {fileURLToPath} from 'node:url'
import {ASSIST_RUNTIME_ENTRY, GFM_ENTRY} from './assistEntry.js'
import {staticOutputsOf} from './metafile.js'


// The builds behind Share's pages, shared by build.js and the dev server so
// both serve the same layout.
//
// Only the main page is code-split. A literal `import('pkg')` in `src/` then
// becomes a file fetched when it runs; with splitting off esbuild inlines it,
// which is how 5 MB of Spark (Gaussian splats, `src/loader/splats.js`) ended
// up in every visitor's first load. Spark can't be an entry of its own the way
// the Assist runtime is: it would bundle a second three, and the app needs one.
//
// The other entries stay unsplit, in a build of their own, so that they share
// no chunks with the page. That would break the page's eager code into more
// files for no gain. The workers and pro modules set `outfile`, which esbuild
// doesn't allow with splitting.

const repoRoot = path.resolve(fileURLToPath(import.meta.url), '../../../')

export const INDEX_ENTRY = path.resolve(repoRoot, 'src', 'index.jsx')
export const SUBSCRIBE_ENTRY = path.resolve(repoRoot, 'src', 'subscribe', 'index.jsx')


/**
 * @param {object} config the shared esbuild config (common.js)
 * @param {object} staticCopyPlugin the `public/` copy, which one build may own
 * @return {{index: object, otherEntries: object}} esbuild options
 */
export function pageBuilds(config, staticCopyPlugin) {
  return {
    index: {
      ...config,
      plugins: [...config.plugins, staticCopyPlugin],
      entryPoints: [INDEX_ENTRY],
      splitting: true,
      // At the site root, not in a folder: code that finds a worker or another
      // file with `new URL('./X', import.meta.url)` can land in any chunk, and
      // those files sit beside index.js.
      chunkNames: '[name]-[hash]',
    },
    otherEntries: {
      ...config,
      entryPoints: [SUBSCRIBE_ENTRY, ASSIST_RUNTIME_ENTRY, GFM_ENTRY],
    },
  }
}


// Packages the first load must not carry, under Bun's isolated node_modules
// layout and a hoisted one. One static import anywhere brings one back.
const LAZY_ONLY_INPUT = /(^|\/)node_modules\/(\.bun\/[^/]+\/node_modules\/)?@sparkjsdev\/spark\//


/**
 * Fail the build when a lazy-only package is in what the page loads up front.
 *
 * @param {object} metafile the index build's
 * @throws {Error} naming the outputs and inputs
 */
export function assertLazyOnlyNotInFirstLoad(metafile) {
  const index = path.relative(process.cwd(), INDEX_ENTRY).split(path.sep).join('/')
  const entry = Object.keys(metafile.outputs).find((output) => metafile.outputs[output].entryPoint === index)
  if (entry === undefined) {
    throw new Error(`pageBuilds: no output for ${index} in the metafile`)
  }
  const offenders = staticOutputsOf(metafile, entry).flatMap((output) =>
    Object.keys(metafile.outputs[output].inputs ?? {})
      .filter((input) => LAZY_ONLY_INPUT.test(input))
      .map((input) => `  ${output} <- ${input}`))
  if (offenders.length > 0) {
    throw new Error('A package meant to load on demand is in the page\'s first load. ' +
      `Import it with \`import()\`, never statically (tools/esbuild/pageBuilds.js).\n${offenders.join('\n')}`)
  }
}
