const base = Pos(30, 0, 2.5).mul(Box(60, 50, 5))
const upright = Pos(2.5, 0, 20).mul(Box(5, 50, 40))
const gusset = extrude(Plane.XZ.mul(Polygon([5, 5], [30, 5], [5, 30])), 2.5, { both: true })
const part = base.fuse(upright, gusset)
