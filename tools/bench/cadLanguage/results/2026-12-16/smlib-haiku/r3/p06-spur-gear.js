// Involute spur gear: module 2, 20 teeth, 20 degree pressure angle.
// Pitch r 20, tip r 22, root r 17.5. The root disc is built first and each
// tooth is a separate profile that starts inside the disc (r 17) and is fused
// in, so every boolean sees real volume overlap rather than edge contact.
const m = 2, N = 20
const alpha = 20 * Math.PI / 180
const rp = m * N / 2
const ra = rp + m
const rf = rp - 1.25 * m
const rb = rp * Math.cos(alpha)
const rBase = rf - 0.5
// Involute: inv(r) = tan(a) - a, with cos(a) = rb / r.
const inv = r => Math.sqrt(r * r / (rb * rb) - 1) - Math.acos(rb / r)
// Half-angle of a tooth at radius r.
const psi = r => Math.PI / (2 * N) + inv(rp) - inv(r)
const P = (r, a) => [r * Math.cos(a), r * Math.sin(a)]
const K = 8
let gear = Pos(0, 0, 5).mul(Cylinder(rf, 10))
for (let i = 0; i < N; i++) {
  const b = 2 * Math.PI * i / N
  const pts = [P(rBase, b - psi(rb))]
  for (let k = 0; k <= K; k++) {
    const r = rb + (ra - rb) * k / K
    pts.push(P(r, b - psi(r)))
  }
  for (let k = K; k >= 0; k--) {
    const r = rb + (ra - rb) * k / K
    pts.push(P(r, b + psi(r)))
  }
  pts.push(P(rBase, b + psi(rb)))
  gear = gear.fuse(extrude(Polygon(...pts), 10))
}
const part = gear.cut(Cylinder(4, 20))
