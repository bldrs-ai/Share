base = Pos(0, 0, 5) * Box(80, 30, 10)
boss = Pos(0, 0, 30) * Rot(90, 0, 0) * Cylinder(20, 30)
web = Pos(0, 0, 20) * Box(40, 30, 20)
part = base + boss + web
for x in (-30, 30):
    part = part - Pos(x, 0, 5) * Cylinder(4.5, 20)
part = part - Pos(0, 0, 30) * Rot(90, 0, 0) * Cylinder(11, 40)
