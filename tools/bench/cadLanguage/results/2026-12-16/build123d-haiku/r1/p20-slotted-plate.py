plate = Box(80, 40, 6)
with BuildPart() as cutter:
    with BuildSketch(Plane.XY):
        with Locations((-25, 0), (25, 0)):
            SlotOverall(20, 6.5)
    extrude(amount=10, both=True)
part = plate - cutter.part
