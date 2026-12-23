const ring = Torus(40, 10).cut(Torus(40, 8))
const quadrant = Pos(30, 30, 0).mul(Box(60, 60, 30))
const part = ring.intersect(quadrant)
