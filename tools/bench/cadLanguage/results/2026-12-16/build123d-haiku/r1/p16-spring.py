helix = Helix(pitch=5, height=30, radius=8)
with BuildPart() as spring:
    with BuildSketch(Plane.XZ):
        with Locations((8, 0)):
            Circle(1)
    sweep(path=helix, is_frenet=True)
part = spring.part
