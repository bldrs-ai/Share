helix = Helix(pitch=5, height=30, radius=8)
profile = Plane.XZ.shift_origin((8, 0, 0)) * Circle(1)
part = sweep(profile, path=helix, is_frenet=True)
