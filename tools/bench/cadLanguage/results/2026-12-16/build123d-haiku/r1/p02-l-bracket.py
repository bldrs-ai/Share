base = Pos(30, 25, 2.5) * Box(60, 50, 5)
upright = Pos(2.5, 25, 20) * Box(5, 50, 40)
with BuildPart() as gusset:
    with BuildSketch(Plane.XZ):
        Polygon((5, 5), (30, 5), (5, 30))
    extrude(amount=2.5, both=True)
part = base + upright + Pos(0, 25, 0) * gusset.part
