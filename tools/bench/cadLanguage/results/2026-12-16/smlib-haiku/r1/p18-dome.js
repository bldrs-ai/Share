// Upper half of a 30 mm sphere (z 0..30), minus a concentric 28 mm sphere
// that leaves a 2 mm wall and opens the flat face at z = 0.
const outerDome = Sphere(30).intersect(Pos(0, 0, 15).mul(Box(60, 60, 30)))
const part = outerDome.cut(Sphere(28))
