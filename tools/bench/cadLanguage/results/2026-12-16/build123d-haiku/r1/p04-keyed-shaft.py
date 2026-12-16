shaft = (
    Pos(0, 0, 20) * Cylinder(10, 40)
    + Pos(0, 0, 55) * Cylinder(6, 30)
    + Pos(0, 0, 77.5) * Cylinder(4, 15)
)
keyway = Pos(8.75, 0, 20) * Box(4.5, 6, 25)
part = shaft - keyway
