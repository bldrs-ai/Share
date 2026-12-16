path = CenterArc((40, 0), 40, 180, 90)   # starts at origin heading -Y
ring = Plane.XZ * (Circle(10) - Circle(8))
part = sweep(ring, path=path)
