head = Pos(0, 0, 23) * Cylinder(5, 6)
shank = Pos(0, 0, 10) * Cylinder(3, 20)
with BuildPart() as socket:
    with BuildSketch(Plane.XY.offset(23)):
        RegularPolygon(5 / math.sqrt(3), 6)
    extrude(amount=4)
part = head + shank - socket.part
