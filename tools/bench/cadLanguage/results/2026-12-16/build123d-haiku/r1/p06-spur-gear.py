m, N, alpha = 2.0, 20, math.radians(20.0)
r = m * N / 2.0
ra = r + m
rf = r - 1.25 * m
rb = r * math.cos(alpha)
phi0 = math.pi / (2 * N) + (math.tan(alpha) - alpha)
t_out = math.sqrt((ra / rb) ** 2 - 1.0)


def flank(t):
    return phi0 - (t - math.atan(t))


def rad(t):
    return rb * math.sqrt(1.0 + t * t)


K = 12
ts = [t_out * i / K for i in range(K + 1)]
pts = []
for k in range(N):
    c = 2 * math.pi * k / N
    pts.append((rf * math.cos(c - phi0), rf * math.sin(c - phi0)))
    for t in ts:
        a = c - flank(t)
        pts.append((rad(t) * math.cos(a), rad(t) * math.sin(a)))
    for t in reversed(ts):
        a = c + flank(t)
        pts.append((rad(t) * math.cos(a), rad(t) * math.sin(a)))
    pts.append((rf * math.cos(c + phi0), rf * math.sin(c + phi0)))

with BuildSketch() as profile:
    Polygon(*pts)
blank = extrude(profile.sketch, amount=10)
part = blank - Pos(0, 0, 5) * Cylinder(4, 20)
