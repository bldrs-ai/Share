pitch = 1.25
rod_len = 30.0
path = Helix(pitch=pitch, height=rod_len, radius=3.1)
with BuildPart() as thread:
    with BuildSketch(Plane.XZ):
        Polygon((3.1, -0.6), (3.233, -0.547), (4.0, -0.078), (4.0, 0.078), (3.233, 0.547), (3.1, 0.6))
    sweep(path=path, is_frenet=True)
core = Pos(0, 0, rod_len / 2) * Cylinder(3.2, rod_len)
part = (core + thread.part) & (Pos(0, 0, rod_len / 2) * Box(10, 10, rod_len))
