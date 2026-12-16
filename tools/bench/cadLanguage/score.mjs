// Score measured answers against references.json.

/**
 * @param {object} ref a references.json entry
 * @param {object} got runOne's measurements
 * @return {object} {pass, built, valid, oneSolid, extentsOk, volumeOk, why}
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
  if (!volumeOk) {
    why.push(`volume ${got.volume.toFixed(1)} (want ${ref.refVolume.toFixed(1)}, ${(volumeErr * 100).toFixed(1)}%)`)
  }
  return {pass: got.valid && oneSolid && extentsOk && volumeOk, built: true, valid: got.valid,
    oneSolid, extentsOk, volumeOk, volumeErr, why: why.join('; ')}
}
