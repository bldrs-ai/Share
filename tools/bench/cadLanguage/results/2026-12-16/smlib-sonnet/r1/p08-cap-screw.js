const head = Pos(0, 0, 3).mul(Cylinder(5, 6))
const shank = Pos(0, 0, -10).mul(Cylinder(3, 20))
const socket = Pos(0, 0, 3).mul(extrude(RegularPolygon(2.5 / Math.cos(Math.PI / 6), 6), 4))
const part = head.fuse(shank).cut(socket)
