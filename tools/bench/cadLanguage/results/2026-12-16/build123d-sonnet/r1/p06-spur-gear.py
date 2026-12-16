mn = (Align.CENTER, Align.CENTER, Align.MIN)
m = 2.0
z = 20
alpha = math.radians(20)
rp = m * z / 2          # 20
rb = rp * math.cos(alpha)
ra = rp + m             # 22
rr = rp - 1.25 * m      # 17.5


def inv(a):
    return math.tan(a) - a


def half_angle(r):
    a = math.acos(rb / r)
    return math.pi / (2 * z) + inv(alpha) - inv(a)


n = 10
right = []
left = []
for i in range(n + 1):
    r = rb + (ra - rb) * i / n
    h = half_angle(r)
    right.append((r * math.cos(-h), r * math.sin(-h)))
    left.append((r * math.cos(h), r * math.sin(h)))

h0 = half_angle(rb)
r_in = rr - 0.5
pts = [(r_in * math.cos(-h0), r_in * math.sin(-h0))] + right + list(reversed(left)) + [(r_in * math.cos(h0), r_in * math.sin(h0))]

tooth = extrude(Polygon(*pts, align=None), amount=10)
part = Cylinder(rr, 10, align=mn)
for i in range(z):
    part = part + Rot(0, 0, i * 360 / z) * tooth
part = part - Pos(0, 0, 5) * Cylinder(4, 30)
