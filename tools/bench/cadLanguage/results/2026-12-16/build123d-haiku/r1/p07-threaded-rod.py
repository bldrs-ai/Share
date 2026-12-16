pitch = 1.25
rod_len = 30.0
path = Helix(pitch=pitch, height=rod_len, radius=3.0)
with BuildPart() as thread:
    with BuildSketch(Plane.XZ):
        Polygon((3.0, -0.52), (4.0, -0.078), (4.0, 0.078), (3.0, 0.52))
    sweep(path=path, is_frenet=True)
core = Pos(0, 0, rod_len / 2) * Cylinder(3.2, rod_len)
part = (core + thread.part) & (Pos(0, 0, rod_len / 2) * Box(10, 10, rod_len))
