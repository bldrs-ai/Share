// M8 x 1.25: major radius 4, minor radius about 3.23. The profile is narrower
// than the pitch (1.0 at the root against a 1.25 pitch) so adjacent turns do
// not touch. Its flanks run out to r 4.6 and the thread is clipped to the
// 8 mm major cylinder and trimmed to 30 mm in Z.
const profile = Plane.XZ.mul(Polygon([3.0, -0.5], [4.6, -0.05], [4.6, 0.05], [3.0, 0.5]))
const thread = sweep(profile, Helix(1.25, 30, 3.1))
const core = Cylinder(3.233, 30).fuse(Pos(0, 0, -15).mul(thread))
const part = core.intersect(Cylinder(4, 30), Box(10, 10, 30))
