const path = Helix(5, 30, 8)
const wire = Plane.YZ.offset(8).mul(Circle(1))
const part = sweep(wire, path, { orient: true })
