// Score measured answers against references.json.

// How far the slab volumes of a helical part may spread, as (max - min) / mean.
// In theory a helix measures 0. In practice OCCT's volumes of a swept tube cut
// by a slab spread 2.8-4.3% (a Frenet and a non-Frenet sweep of the p16 spring,
// whose whole volume is exact), and SMLib's a few percent likewise; revolved
// rings measured 20-25% in the first runs. 10% sits in that gap.
const HELICAL_SPREAD = 0.1

/**
 * @param {object} ref a references.json entry
 * @param {object} got runOne's measurements
 * @return {object} {pass, built, valid, oneSolid, extentsOk, volumeOk, helicalOk, annuliOk, why}
 */
export function scoreOne(ref, got) {
  if (!got?.ok) {
    return {pass: false, built: false, why: got?.error ?? 'no answer'}
  }
  const {volTol, extTol, anyOrientation} = ref.check
  const order = (v) => (anyOrientation ? [...v].sort((a, b) => a - b) : v)
  const want = order(ref.refExtents)
  const have = order(got.extents)
  const extentsOk = want.every((w, i) => Math.abs(w - have[i]) <= extTol)
  const volumeErr = (got.volume - ref.refVolume) / ref.refVolume
  const volumeOk = Math.abs(volumeErr) <= volTol
  const oneSolid = got.solids === null || got.solids === 1
  let helicalOk = true
  let spread = null
  if (ref.check.helicalPitch) {
    const slabs = got.slabs ?? []
    const mean = slabs.reduce((a, b) => a + b, 0) / (slabs.length || 1)
    spread = mean > 0 ? (Math.max(...slabs) - Math.min(...slabs)) / mean : Infinity
    helicalOk = spread <= HELICAL_SPREAD
  }
  let annuliOk = true
  let annulusErrs = null
  if (ref.check.annuli) {
    annulusErrs = ref.refAnnuli.map((tube, i) => ((got.annuli?.[i] ?? 0) - tube) / tube)
    annuliOk = annulusErrs.every((e) => Math.abs(e) <= ref.check.annulusTol)
  }
  const why = []
  if (!got.valid) {
    why.push('invalid solid')
  }
  if (!oneSolid) {
    why.push(`${got.solids} solids`)
  }
  if (!extentsOk) {
    why.push(`extents ${have.map((x) => x.toFixed(2)).join(' x ')} (want ${want.map((x) => x.toFixed(2)).join(' x ')})`)
  }
  if (!helicalOk) {
    why.push(`not helical: material per half-pitch slab varies ${(spread * 100).toFixed(1)}% along Z`)
  }
  if (!annuliOk) {
    const rings = annulusErrs.map((e, i) => `${ref.check.annuli[i].join('-')} mm ${(e * 100).toFixed(1)}%`)
    why.push(`material off by radius about the axis: ${rings.join(', ')}`)
  }
  if (!volumeOk) {
    why.push(`volume ${got.volume.toFixed(1)} (want ${ref.refVolume.toFixed(1)}, ${(volumeErr * 100).toFixed(1)}%)`)
  }
  return {pass: got.valid && oneSolid && extentsOk && volumeOk && helicalOk && annuliOk, built: true, valid: got.valid,
    oneSolid, extentsOk, volumeOk, helicalOk, spread, annuliOk, annulusErrs, volumeErr, why: why.join('; ')}
}
