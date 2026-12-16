half = 5 - 8 * math.tan(math.radians(19))   # half groove width at the bottom
pts = [(6, -8), (30, -8), (30, -5), (22, -half), (22, half), (30, 5), (30, 8), (6, 8)]
# Plane.XZ: local x = X (radius), local y = Z
profile = Plane.XZ * Polygon(*pts, align=None)
part = revolve(profile, axis=Axis.Z)
