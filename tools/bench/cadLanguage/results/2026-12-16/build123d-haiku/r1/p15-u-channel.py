def bend(s):
    ring = Rot(0, 90, 0) * (Cylinder(6, 100) - Cylinder(3, 100))
    ring = Pos(0, s * 14, 6) * ring
    return ring & (Pos(0, s * 17, 3) * Box(100, 6, 6))


part = Pos(0, 0, 1.5) * Box(100, 28, 3)
for s in (-1, 1):
    part = part + Pos(0, s * 18.5, 18) * Box(100, 3, 24) + bend(s)
