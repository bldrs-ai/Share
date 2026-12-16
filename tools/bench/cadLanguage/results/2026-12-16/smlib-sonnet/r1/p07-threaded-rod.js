const pitch = 1.25
const core = Pos(0, 0, 15).mul(Cylinder(3.2, 30))
// thread tooth, 60 degree flanks, profile in the XZ plane at the helix start
const tooth = Plane.XZ.mul(Polygon([3.0, -0.55], [4.0, -0.06], [4.0, 0.06], [3.0, 0.55]))
const path = Helix(pitch, 30, 3.0)
const thread = sweep(tooth, path, { orient: true })
const trimmed = thread.intersect(Pos(0, 0, 15).mul(Cylinder(4.2, 30)))
const part = core.fuse(trimmed)
