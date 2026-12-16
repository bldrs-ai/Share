r = 6.5 / math.cos(math.radians(30))
part = extrude(RegularPolygon(r, 6), amount=6.5)
part = part - Pos(0, 0, 3) * Cylinder(4, 20)
