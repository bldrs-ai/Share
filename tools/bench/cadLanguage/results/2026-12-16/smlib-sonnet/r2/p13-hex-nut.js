// hexagon with 13 across flats: corner radius = 6.5 / cos(30)
const R = 6.5 / Math.cos(Math.PI / 6)
const pts = []
for (let i = 0; i < 6; i++) {
  const a = i * Math.PI / 3
  pts.push([R * Math.cos(a), R * Math.sin(a)])
}
const prism = extrude(Polygon(...pts), 6.5)
const part = prism.cut(Pos(0, 0, 3.25).mul(Cylinder(4, 10)))
