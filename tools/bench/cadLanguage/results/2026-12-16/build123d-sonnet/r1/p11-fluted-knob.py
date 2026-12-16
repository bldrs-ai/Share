part = Cylinder(15, 15)
for i in range(18):
    a = math.radians(20 * i)
    part = part - Pos(15 * math.cos(a), 15 * math.sin(a), 0) * Cylinder(2, 30)
