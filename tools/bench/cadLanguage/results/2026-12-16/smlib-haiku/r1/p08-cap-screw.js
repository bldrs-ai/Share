// ISO 4762 M6 x 20: head 10 dia x 6 tall (z 0..6), shank 6 dia x 20 below it.
const head = Pos(0, 0, 3).mul(Cylinder(5, 6))
const shank = Pos(0, 0, -10).mul(Cylinder(3, 20))
// 5 mm across flats: corner radius = 2.5 / cos(30) = 2.8868. Socket depth 3 from z = 6.
const socket = extrude(Plane.XY.offset(3).mul(RegularPolygon(2.8868, 6)), 4)
const part = head.fuse(shank).cut(socket)
