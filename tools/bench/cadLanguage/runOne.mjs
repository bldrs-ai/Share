// Build one answer and print its measurements as one JSON line.
// Run as a child of run.mjs, so a kernel crash or a runaway loop costs one
// answer, not the run. Arms: 'json' (a cad.buildPart part tree) and 'smlib'
// (JavaScript against the smlibwasm API).
import {readFileSync} from 'node:fs'


const [arm, file, probesArg] = process.argv.slice(2)
// The shape probes a reference asks for (references.json's check):
// helicalPitch and annuli. runOne.py measures the same ones.
const {helicalPitch: pitch, annuli} = probesArg ? JSON.parse(probesArg) : {}
// Where the helical probe's slabs sit, in pitches from the part's middle height.
// runOne.py keeps the same list.
const SLAB_OFFSETS = [0, 0.13, 0.29, 0.41, 0.58, 0.77]

/**
 * The volume of the part in slabs half a pitch thick at several heights. A
 * solid helical about Z with this pitch has the same volume in every one
 * (moving along Z is turning about it); rings do not. A helix chained from
 * straight inclined pieces passes too: each cuts every level in the same area.
 *
 * @param {object} S smlibwasm
 * @param {object} part an SMLib Part
 * @param {object} box its bbox
 * @return {Array<number>} slab volumes
 */
function slabVolumes(S, part, box) {
  const {Pos, Box} = S
  const cx = (box.min.x + box.max.x) / 2
  const cy = (box.min.y + box.max.y) / 2
  const mid = (box.min.z + box.max.z) / 2
  const side = Math.max(box.max.x - box.min.x, box.max.y - box.min.y) + 10
  return SLAB_OFFSETS.map((f) => {
    const slab = Pos(cx, cy, mid + (f * pitch)).mul(Box(side, side, pitch / 2)) // eslint-disable-line new-cap
    return part.intersect(slab).volume
  })
}

/**
 * The volume of the part inside tubes about the Z axis through its bbox
 * centre, one per [inner, outer] radius in `annuli`. Where the material sits
 * radially doesn't depend on where a gear's teeth start, so a tooth form can
 * be compared with the reference's without lining the two up.
 *
 * @param {object} S smlibwasm
 * @param {object} part an SMLib Part
 * @param {object} box its bbox
 * @return {Array<number>} tube volumes
 */
function annulusVolumes(S, part, box) {
  const {Pos, Cylinder} = S
  // eslint-disable-next-line new-cap
  const at = Pos((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2)
  const h = box.max.z - box.min.z + 10
  return annuli.map(([r0, r1]) => part.intersect(at.mul(Cylinder(r1, h).cut(Cylinder(r0, h)))).volume) // eslint-disable-line new-cap
}

/**
 * @param {object} S smlibwasm
 * @param {object} part an SMLib Part
 * @return {object} its measurements
 */
function measure(S, part) {
  if (!part || typeof part.bbox !== 'function') {
    throw new TypeError(`the answer did not produce an SMLib Part (got ${typeof part})`)
  }
  const box = part.bbox()
  return {
    volume: part.volume,
    extents: [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z],
    valid: part.isValid(),
    solids: typeof part.solids === 'function' ? part.solids().length : null,
    slabs: pitch ? slabVolumes(S, part, box) : null,
    annuli: annuli ? annulusVolumes(S, part, box) : null,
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
  process.stdout.write(`${JSON.stringify({ok: true, ...measure(S, part)})}\n`)
} catch (e) {
  process.stdout.write(`${JSON.stringify({ok: false, error: `${e?.name ?? 'Error'}: ${String(e?.message ?? e).slice(0, 500)}`})}\n`)
}
