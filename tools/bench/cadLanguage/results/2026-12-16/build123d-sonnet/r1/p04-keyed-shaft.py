mn = (Align.CENTER, Align.CENTER, Align.MIN)
part = Cylinder(10, 40, align=mn)
part = part + Pos(0, 0, 40) * Cylinder(6, 30, align=mn)
part = part + Pos(0, 0, 70) * Cylinder(4, 15, align=mn)
# keyway: bottom at x = 10 - 3.5 = 6.5, z from 7.5 to 32.5
part = part - Pos(11.5, 0, 20) * Box(10, 6, 25)
