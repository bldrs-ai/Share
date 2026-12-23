with BuildPart() as pulley:
    with BuildSketch(Plane.XZ):
        Polygon((6, 0), (30, 0), (30, 3), (22, 5.7546), (22, 10.2454), (30, 13), (30, 16), (6, 16))
    revolve(axis=Axis.Z)
part = pulley.part
