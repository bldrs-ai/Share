mn = (Align.CENTER, Align.CENTER, Align.MIN)
part = Cylinder(60, 12, align=mn)
part = part + Pos(0, 0, 12) * Cylinder(30, 10, align=mn)
part = part - Pos(0, 0, 11) * Cylinder(20, 40)
for i in range(6):
    a = math.radians(60 * i)
    part = part - Pos(45 * math.cos(a), 45 * math.sin(a), 11) * Cylinder(4.5, 40)
