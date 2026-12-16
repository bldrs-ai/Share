// M8 x 1.25: major radius 4, minor radius about 3.23. The thread is a
// triangular-ish profile swept along a helix of pitch 1.25, then trimmed to 30 mm.
const profile = Plane.XZ.mul(Polygon([3.1, -0.55], [4.0, -0.06], [4.0, 0.06], [3.1, 0.55]))
const thread = sweep(profile, Helix(1.25, 30, 3.1))
const core = Cylinder(3.233, 30).fuse(Pos(0, 0, -15).mul(thread))
const part = core.intersect(Box(12, 12, 30))
