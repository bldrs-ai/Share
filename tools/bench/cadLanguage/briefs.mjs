// Print the brief a model is given for one arm: the common task framing, the
// arm's reference, the answer format and the prompts.
//   node briefs.mjs <json|smlib|build123d> [ids...]
// The JSON arm's reference is cad.buildPart's own tree description, read from
// src/tools/cadTools.js so the bench gives the model what the product does.
import {readFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'


const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..', '..', '..')
const [arm, ...ids] = process.argv.slice(2)

/** @return {Promise<string>} cad.buildPart's TREE_DESCRIPTION, evaluated */
async function treeDescription() {
  const source = readFileSync(join(repo, 'src/tools/cadTools.js'), 'utf8')
  const match = source.match(/const TREE_DESCRIPTION =\s*([\s\S]*?)\n\n/)
  if (!match) {
    throw new Error('TREE_DESCRIPTION not found in cadTools.js')
  }
  const out = await build({stdin: {contents: `export * from './src/model/cad/partTree.js'`, resolveDir: repo},
    bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'error'})
  const mod = await import(`data:text/javascript,${encodeURIComponent(out.outputFiles[0].text)}`)
  return new Function('PartSelector', 'FACE_SELECTORS', 'MAX_PART_NODES', `return ${match[1]}`)(
    mod.PartSelector, mod.FACE_SELECTORS, mod.MAX_PART_NODES)
}

const FORMAT = {
  json: 'Answer each task with one JSON object: the part tree (the value of cad.buildPart\'s `tree` argument).',
  smlib: 'Answer each task with JavaScript that leaves the solid in `part`.',
  build123d: 'Answer each task with Python that leaves the solid in `part`.',
}
if (!FORMAT[arm]) {
  throw new Error('arm must be json, smlib or build123d')
}
const reference = arm === 'json' ?
  `## Reference: cad.buildPart's part tree (JSON)\n\n${await treeDescription()}` :
  readFileSync(join(here, 'briefs', `${arm}.md`), 'utf8').trim()
const prompts = JSON.parse(readFileSync(join(here, 'prompts.json'), 'utf8'))
  .filter((p) => ids.length === 0 || ids.includes(p.id))
process.stdout.write(`${[
  readFileSync(join(here, 'briefs', 'common.md'), 'utf8').trim(),
  reference,
  `## Answer format\n\n${FORMAT[arm]}`,
  `## Tasks\n\n${prompts.map((p) => `### ${p.id}\n\n${p.text}`).join('\n\n')}`,
].join('\n\n')}\n`)
