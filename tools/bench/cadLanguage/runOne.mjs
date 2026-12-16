// Build one answer and print its measurements as one JSON line.
// Run as a child of run.mjs, so a kernel crash or a runaway loop costs one
// answer, not the run. Arms: 'json' (a cad.buildPart part tree) and 'smlib'
// (JavaScript against the smlibwasm API).
import {readFileSync} from 'node:fs'


const [arm, file] = process.argv.slice(2)

/**
 * @param {object} part an SMLib Part
 * @return {object} its measurements
 */
function measure(part) {
  if (!part || typeof part.bbox !== 'function') {
    throw new TypeError(`the answer did not produce an SMLib Part (got ${typeof part})`)
  }
  const box = part.bbox()
  return {
    volume: part.volume,
    extents: [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z],
    valid: part.isValid(),
    solids: typeof part.solids === 'function' ? part.solids().length : null,
  }
}

try {
  const S = await import('@classcad/smlibwasm')
  const source = readFileSync(file, 'utf8')
  let part
  if (arm === 'json') {
    const {buildPart} = await import(process.env.BUILD_PART_BUNDLE)
    const answer = JSON.parse(source)
    part = buildPart(S, answer.tree ?? answer)
  } else if (arm === 'smlib') {
    // The answer's code runs with every smlibwasm export in scope and leaves
    // its solid in `part`. It runs in this process, not a sandbox: the bench
    // only runs answers it asked for; the product runs code in the CAD worker.
    const names = Object.keys(S).filter((n) => /^[A-Za-z_$][\w$]*$/.test(n))
    const fn = new Function(...names, `${source}\n;return typeof part === 'undefined' ? undefined : part`)
    part = fn(...names.map((n) => S[n]))
  } else {
    throw new Error(`unknown arm ${arm}`)
  }
  process.stdout.write(`${JSON.stringify({ok: true, ...measure(part)})}\n`)
} catch (e) {
  process.stdout.write(`${JSON.stringify({ok: false, error: `${e?.name ?? 'Error'}: ${String(e?.message ?? e).slice(0, 500)}`})}\n`)
}
