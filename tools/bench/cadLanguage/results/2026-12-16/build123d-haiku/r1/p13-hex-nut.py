with BuildPart() as nut:
    with BuildSketch():
        RegularPolygon(13 / math.sqrt(3), 6)
    extrude(amount=6.5)
part = nut.part - Cylinder(4, 20)
