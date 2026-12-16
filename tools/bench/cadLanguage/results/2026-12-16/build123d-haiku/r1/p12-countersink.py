plate = Pos(0, 0, 3) * Box(50, 50, 6)
hole = Pos(0, 0, 3) * Cylinder(2.75, 10)
countersink = Pos(0, 0, 5.275) * Cone(2.75, 6.2, 3.45)
part = plate - hole - countersink
