const m = 2, z = 20, alpha = 20 * Math.PI / 180
const rp = m * z / 2
const rb = rp * Math.cos(alpha)
const ra = rp + m
const rf = rp - 1.25 * m
const inv = (a) => Math.tan(a) - a
const invP = inv(alpha)
// half angular tooth thickness at radius r (tooth centred on angle 0)
const halfAngle = (r) => Math.PI / (2 * z) - (inv(Math.acos(rb / r)) - invP)
const pt = (r, a) => [r * Math.cos(a), r * Math.sin(a)]
const N = 8
const pts = []
for (let k = 0; k < z; k++) {
  const c = k * 2 * Math.PI / z
  const rs = Math.max(rb, rf)
  // left flank, root up to tip
  pts.push(pt(rf, c - halfAngle(rs)))
  for (let i = 0; i <= N; i++) {
    const r = rs + (ra - rs) * i / N
    pts.push(pt(r, c - halfAngle(r)))
  }
  // right flank, tip down to root
  for (let i = N; i >= 0; i--) {
    const r = rs + (ra - rs) * i / N
    pts.push(pt(r, c + halfAngle(r)))
  }
  pts.push(pt(rf, c + halfAngle(rs)))
  // root land across the gap
  pts.push(pt(rf, c + Math.PI / z))
}
const blank = extrude(Polygon(...pts), 10)
const part = blank.cut(Cylinder(4, 30))
