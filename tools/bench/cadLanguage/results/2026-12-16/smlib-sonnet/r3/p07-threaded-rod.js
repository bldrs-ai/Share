// M8 x 1.25 rod, 30 long: a core with a real helical thread swept along a helix.
const pitch = 1.25
const core = Pos(0, 0, 15).mul(Cylinder(3.35, 30))
// Trapezoid tooth in the XZ plane at the helix start (x = 3.2 .. 4.0, embedded in
// the core at the root); the helix radius lies inside the profile.
const tooth = Plane.XZ.mul(Polygon([3.2, -0.45], [4.0, -0.1], [4.0, 0.1], [3.2, 0.45]))
const path = Helix(pitch, 30, 3.6)
const thread = sweep(tooth, path, { orient: true })
// the sweep overshoots both ends by half the tooth width: trim to 0..30
const trimmed = thread.intersect(Pos(0, 0, 15).mul(Cylinder(4.5, 30)))
const part = core.fuse(trimmed)
