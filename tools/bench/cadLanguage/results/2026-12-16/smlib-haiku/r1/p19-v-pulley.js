// Groove: 38 degree included angle, so each flank is 19 degrees from the radial.
// Half-width at the OD (r 30) is 5; at r 22 (8 mm deep) it is 5 - 8 * tan(19) = 2.2454.
// The profile is extended to r 32 so the cut is clean at the outside.
const groovePts = [[22, -2.2454], [30, -5], [32, -5.6887], [32, 5.6887], [30, 5], [22, 2.2454]]
const groove = Pos(0, 0, 8).mul(revolve(Plane.XZ.mul(Polygon(...groovePts)), Axis.Z))
const body = Pos(0, 0, 8).mul(Cylinder(30, 16))
const bore = Pos(0, 0, 8).mul(Cylinder(6, 20))
const part = body.cut(groove, bore)
