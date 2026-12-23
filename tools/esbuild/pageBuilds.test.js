import config, {staticCopyPlugin} from './common.js'
import {staticOutputsOf} from './metafile.js'
import {assertLazyOnlyNotInFirstLoad, pageBuilds} from './pageBuilds.js'


const SPARK = 'node_modules/.bun/@sparkjsdev+spark@2.1.0/node_modules/@sparkjsdev/spark/dist/spark.module.js'
const THREE = 'node_modules/.bun/three@0.184.0/node_modules/three/build/three.module.js'

/**
 * The index build's metafile, cut to a page, the chunk it shares with Spark,
 * and Spark's own chunk.
 *
 * @param {object} [opts]
 * @param {string} [opts.sparkImport] how the page reaches Spark's chunk
 * @param {Array<string>} [opts.shared] inputs of the shared chunk
 * @return {object}
 */
function metafile({sparkImport = 'dynamic-import', shared = [THREE]} = {}) {
  const inputs = (paths) => Object.fromEntries(paths.map((each) => [each, {bytesInOutput: 1}]))
  return {
    outputs: {
      'docs/index.js': {
        entryPoint: 'src/index.jsx',
        inputs: inputs(['src/index.jsx']),
        imports: [
          {path: 'docs/chunk-A.js', kind: 'import-statement'},
          {path: 'docs/spark.module-B.js', kind: sparkImport},
        ],
      },
      'docs/chunk-A.js': {inputs: inputs(shared), imports: []},
      'docs/spark.module-B.js': {
        entryPoint: SPARK,
        inputs: inputs([SPARK]),
        imports: [{path: 'docs/chunk-A.js', kind: 'import-statement'}],
      },
    },
  }
}


describe('esbuild/pageBuilds', () => {
  it('splits the main page only', () => {
    const {index, otherEntries} = pageBuilds(config, staticCopyPlugin)
    expect(index.splitting).toBe(true)
    expect(otherEntries.splitting).toBe(false)
  })

  it('puts chunks at the site root, where the workers they start are', () => {
    // `new URL('./Engine.worker.js', import.meta.url)` in a chunk under a
    // folder would ask for a file that isn't there.
    expect(pageBuilds(config, staticCopyPlugin).index.chunkNames).not.toContain('/')
  })

  it('has one build own the static-asset copy', () => {
    const {index, otherEntries} = pageBuilds(config, staticCopyPlugin)
    expect(index.plugins).toContain(staticCopyPlugin)
    expect(otherEntries.plugins).not.toContain(staticCopyPlugin)
  })

  it('follows static imports, not dynamic ones', () => {
    expect(staticOutputsOf(metafile(), 'docs/index.js')).toEqual(['docs/index.js', 'docs/chunk-A.js'])
  })

  it('passes while Spark is only imported on demand', () => {
    expect(() => assertLazyOnlyNotInFirstLoad(metafile())).not.toThrow()
  })

  it('fails the build when the page imports Spark statically, or a shared chunk holds it', () => {
    expect(() => assertLazyOnlyNotInFirstLoad(metafile({sparkImport: 'import-statement'})))
      .toThrow('docs/spark.module-B.js <- ')
    expect(() => assertLazyOnlyNotInFirstLoad(metafile({shared: [THREE, SPARK]}))).toThrow('docs/chunk-A.js <- ')
  })

  it('fails when the page has no output to check', () => {
    expect(() => assertLazyOnlyNotInFirstLoad({outputs: {}})).toThrow('no output for src/index.jsx')
  })
})
