with BuildPart() as body:
    with BuildSketch(Plane.XZ):
        Polygon((20, 0), (60, 0), (60, 12), (30, 12), (30, 22), (20, 22))
    revolve(axis=Axis.Z)
part = body.part
for k in range(6):
    a = math.radians(60 * k)
    part = part - Pos(45 * math.cos(a), 45 * math.sin(a), 6) * Cylinder(4.5, 20)
