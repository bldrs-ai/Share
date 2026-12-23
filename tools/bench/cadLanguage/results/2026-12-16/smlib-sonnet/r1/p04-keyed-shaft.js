const s1 = Pos(0, 0, 20).mul(Cylinder(10, 40))
const s2 = Pos(0, 0, 55).mul(Cylinder(6, 30))
const s3 = Pos(0, 0, 77.5).mul(Cylinder(4, 15))
// keyway: floor at x = 6.5 (3.5 below the surface at x = 10), 25 long centred at z = 20
const key = Pos(8.75, 0, 20).mul(Box(4.5, 6, 25))
const part = s1.fuse(s2, s3).cut(key)
