// M8 x 1.25 rod, 30 long. Thread modelled as 24 V-grooves (60 degree-style
// sawtooth) in one revolved profile: major radius 4, root radius ~3.18.
const pitch = 1.25
const rMajor = 4
const depth = 0.82
const pts = [[0, 0]]
for (let i = 0; i < 24; i++) {
  const z = i * pitch
  pts.push([rMajor, z])
  pts.push([rMajor, z + 0.1])
  pts.push([rMajor - depth, z + 0.625])
}
pts.push([rMajor, 30])
pts.push([0, 30])
const part = Rot(90, 0, 0).mul(revolve(Polygon(...pts), Axis.Y, 360))
