with BuildPart() as elbow:
    with BuildSketch(Plane.XY):
        Circle(10)
        Circle(8, mode=Mode.SUBTRACT)
    revolve(axis=Axis((40, 0, 0), (0, 1, 0)), revolution_arc=90)
part = elbow.part
