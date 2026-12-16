const shellSolid = Sphere(30).cut(Sphere(28))
const upper = Pos(0, 0, 30).mul(Box(70, 70, 60))
const part = shellSolid.intersect(upper)
