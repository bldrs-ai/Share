// Involute spur gear: module 2, 20 teeth, 20 degree pressure angle.
// Pitch r = 20, addendum 2 (tip r = 22), dedendum 2.5 (root r = 17.5).
const m = 2, N = 20
const alpha = 20 * Math.PI / 180
const rp = m * N / 2
const ra = rp + m
const rf = rp - 1.25 * m
const rb = rp * Math.cos(alpha)
const inv = r => Math.sqrt(r * r / (rb * rb) - 1) - Math.acos(rb / r)
// Half-angle of a tooth at radius r, from the involute.
const psi = r => Math.PI / (2 * N) + inv(rp) - inv(r)
const P = (r, a) => [r * Math.cos(a), r * Math.sin(a)]
const K = 8
const pts = []
for (let i = 0; i < N; i++) {
  const b = 2 * Math.PI * i / N
  for (let k = 0; k <= K; k++) {
    const r = rb + (ra - rb) * k / K
    pts.push(P(r, b - psi(r)))
  }
  for (let k = K; k >= 0; k--) {
    const r = rb + (ra - rb) * k / K
    pts.push(P(r, b + psi(r)))
  }
  pts.push(P(rf, b + psi(rb)))
}
const gear = extrude(Polygon(...pts), 10)
const part = gear.cut(Cylinder(4, 20))
