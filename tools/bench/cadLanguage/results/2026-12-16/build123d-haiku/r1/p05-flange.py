disc = Pos(0, 0, 6) * Cylinder(60, 12)
hub = Pos(0, 0, 17) * Cylinder(30, 10)
part = disc + hub
part = part - Cylinder(20, 40)
for k in range(6):
    a = math.radians(60 * k)
    part = part - Pos(45 * math.cos(a), 45 * math.sin(a), 6) * Cylinder(4.5, 20)
