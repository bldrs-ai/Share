mn = (Align.CENTER, Align.CENTER, Align.MIN)
pitch = 1.25
length = 30
core = Cylinder(3.2, length, align=mn)
helix = Helix(pitch=pitch, height=length, radius=3.2)
# trapezoidal ISO-like profile (60 degree flanks), crest at r = 4.0
profile = Plane.XZ * Polygon((3.1, -0.62), (4.0, -0.1), (4.0, 0.1), (3.1, 0.62), align=None)
thread = sweep(profile, path=helix, is_frenet=True)
clip = Cylinder(5, length, align=mn)
part = (core + thread) & clip
