const prism = extrude(RegularPolygon(6.5 / Math.cos(Math.PI / 6), 6), 6.5)
const part = prism.cut(Cylinder(4, 10))
