// Three coaxial sections along Z, starting at z = 0.
const s1 = Pos(0, 0, 20).mul(Cylinder(10, 40))
const s2 = Pos(0, 0, 55).mul(Cylinder(6, 30))
const s3 = Pos(0, 0, 77.5).mul(Cylinder(4, 15))
const shaft = s1.fuse(s2, s3)
// Flat bottom at x = 10 - 3.5 = 6.5; the box runs out past the surface at +X.
const keyway = Pos(9.25, 0, 20).mul(Box(5.5, 6, 25))
const part = shaft.cut(keyway)
