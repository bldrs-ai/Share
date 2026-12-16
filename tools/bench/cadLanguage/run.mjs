// Build every answer of one arm and score it.
//   node run.mjs <arm: json|smlib|build123d> <answersDir> <out.json>
// build123d answers need BUILD123D_PYTHON, a Python with build123d installed.
import {spawnSync} from 'node:child_process'
import {existsSync, readFileSync, writeFileSync, mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {scoreOne} from './score.mjs'


const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..', '..', '..')
const [arm, answersDir, outFile] = process.argv.slice(2)
const ext = {json: 'json', smlib: 'js', build123d: 'py'}[arm]
if (!ext) {
  throw new Error('arm must be json, smlib or build123d')
}
const refs = JSON.parse(readFileSync(join(here, 'references.json'), 'utf8'))
const env = {...process.env}
if (arm === 'json') {
  // buildPart.js is the product's own evaluator, bundled as sourceModes' run.mjs bundles its helpers.
  const out = join(mkdtempSync(join(tmpdir(), 'cadlang-')), 'buildPart.mjs')
  await build({entryPoints: [join(repo, 'src/model/cad/buildPart.js')], bundle: true, format: 'esm',
    platform: 'node', outfile: out, logLevel: 'error'})
  env.BUILD_PART_BUNDLE = out
}
const TIMEOUT_MS = 120000
const results = []
for (const ref of refs) {
  const file = join(answersDir, `${ref.id}.${ext}`)
  let got
  if (!existsSync(file)) {
    got = {ok: false, error: 'no answer'}
  } else {
    const probes = [JSON.stringify({helicalPitch: ref.check.helicalPitch, annuli: ref.check.annuli})]
    const [cmd, args] = arm === 'build123d' ?
      [env.BUILD123D_PYTHON ?? 'python3', [join(here, 'runOne.py'), file, ...probes]] :
      [process.execPath, [join(here, 'runOne.mjs'), arm, file, ...probes]]
    const t0 = Date.now()
    const r = spawnSync(cmd, args, {cwd: repo, env, encoding: 'utf8', timeout: TIMEOUT_MS})
    const line = (r.stdout ?? '').trim().split('\n').filter((l) => l.startsWith('{')).pop()
    got = line ? JSON.parse(line) :
      {ok: false, error: r.error ? `${r.error.code}` : `exit ${r.status}: ${(r.stderr ?? '').slice(-300)}`}
    got.ms = Date.now() - t0
  }
  const score = scoreOne(ref, got)
  results.push({id: ref.id, ...score, measured: got})
  process.stdout.write(`${score.pass ? 'PASS' : 'FAIL'} ${ref.id}${score.why ? `  ${score.why}` : ''}\n`)
}
writeFileSync(outFile, JSON.stringify({arm, answersDir, results}, null, 1))
process.stdout.write(`${results.filter((r) => r.pass).length}/${results.length} pass\n`)
