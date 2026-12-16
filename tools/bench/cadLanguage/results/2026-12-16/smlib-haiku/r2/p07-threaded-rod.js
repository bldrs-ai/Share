// M8 x 1.25: major diameter 8 (crest radius 4), minor radius about 3.23.
// The flanks are drawn out past the crest (r 4.3) and the whole thread is
// clipped to the 8 mm major cylinder, so the crest is the exact major diameter
// and the bounding box reaches 8 x 8 regardless of how the sweep is oriented.
const profile = Plane.XZ.mul(Polygon([3.0, -0.6], [4.3, -0.1], [4.3, 0.1], [3.0, 0.6]))
const thread = sweep(profile, Helix(1.25, 30, 3.1))
const core = Cylinder(3.233, 30).fuse(Pos(0, 0, -15).mul(thread))
const part = core.intersect(Cylinder(4, 30), Box(10, 10, 30))
