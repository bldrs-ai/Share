part = Pos(0, 0, 7.5) * Cylinder(15, 15)
for k in range(18):
    a = 2 * math.pi * k / 18
    part = part - Pos(15 * math.cos(a), 15 * math.sin(a), 7.5) * Cylinder(2, 17)
