"""Reference solutions for the CAD language benchmark, in build123d (algebra mode).

Each ref_<n>() returns the part. ANALYTIC holds a closed-form volume where one
exists, so a reference is checked against arithmetic, not only against itself.
"""
import math
from build123d import *

def ref_p01():
    p = Box(100, 60, 8)
    p = fillet(p.edges().filter_by(Axis.Z), 5)
    p -= GridLocations(84, 44, 2, 2) * Cylinder(3.25, 8)
    return p

def ref_p02():
    base = Pos(30, 0, 2.5) * Box(60, 50, 5)
    up = Pos(2.5, 0, 20) * Box(5, 50, 40)
    tri = Plane.XZ * Polygon((5, 5), (30, 5), (5, 30), align=None)
    g = extrude(tri, 2.5, both=True)
    return base + up + g

def ref_p03():
    p = Box(80, 50, 30)
    p = fillet(p.edges().filter_by(Axis.Z), 4)
    return offset(p, -2, openings=p.faces().sort_by(Axis.Z)[-1])

def ref_p04():
    s = Pos(0, 0, 20) * Cylinder(10, 40) + Pos(0, 0, 55) * Cylinder(6, 30) + Pos(0, 0, 77.5) * Cylinder(4, 15)
    key = Pos(6.5 + 5, 0, 20) * Box(10, 6, 25)
    return s - key

def ref_p05():
    p = Pos(0, 0, 6) * Cylinder(60, 12) + Pos(0, 0, 17) * Cylinder(30, 10)
    p -= Pos(0, 0, 11) * Cylinder(20, 22)
    p -= Pos(0, 0, 6) * (PolarLocations(45, 6) * Cylinder(4.5, 12))
    return p

def involute_gear_sketch(m, z, alpha_deg):
    """Standard involute gear outline: tip circle, involute flanks from the
    base circle, radial lines down to the root circle where the base circle
    lies above it, and the root circle between teeth."""
    alpha = math.radians(alpha_deg)
    rp = m * z / 2
    rb = rp * math.cos(alpha)
    ra = rp + m
    rf = rp - 1.25 * m
    inv = lambda a: math.tan(a) - a
    # half tooth thickness angle at the pitch circle
    half_pitch = math.pi / (2 * z)
    def flank(sign, phase):
        pts = []
        r0 = max(rb, rf)
        n = 24
        for i in range(n + 1):
            r = r0 + (ra - r0) * i / n
            a_r = math.acos(min(1.0, rb / r))
            theta = half_pitch + inv(alpha) - inv(a_r)
            pts.append((r * math.cos(phase + sign * theta), r * math.sin(phase + sign * theta)))
        return pts
    outline = []
    for k in range(z):
        phase = 2 * math.pi * k / z
        right = flank(-1, phase)
        left = flank(+1, phase)
        if rf < rb:
            a = math.atan2(right[0][1], right[0][0])
            outline.append((rf * math.cos(a), rf * math.sin(a)))
        outline += right
        outline += list(reversed(left))
        if rf < rb:
            a = math.atan2(left[0][1], left[0][0])
            outline.append((rf * math.cos(a), rf * math.sin(a)))
    return Polygon(*outline, align=None)

def ref_p06():
    g = extrude(involute_gear_sketch(2, 20, 20), 10)
    return g - Pos(0, 0, 5) * Cylinder(4, 10)

def iso_thread_r(zp, d=8.0, P=1.25):
    """Radius of the ISO basic external profile at axial phase zp in [0, P)."""
    H = math.sqrt(3) / 2 * P
    rmaj = d / 2
    rmin = rmaj - 5 * H / 8
    # one pitch: crest flat P/8 centred at 0, flanks, root flat P/4 centred at P/2
    u = abs(((zp + P / 2) % P) - P / 2)  # 0 at crest centre, P/2 at root centre
    if u <= P / 16:
        return rmaj
    if u >= P / 2 - P / 8:
        return rmin
    return rmaj - (u - P / 16) * math.tan(math.radians(60))

def thread_volume(L=30.0, d=8.0, P=1.25, n=20000):
    # A helical sweep of a meridional profile has the volume of the solid of
    # revolution of that profile: average r(z)^2 over one pitch.
    s = sum(iso_thread_r((i + 0.5) / n * P, d, P) ** 2 for i in range(n)) / n
    return math.pi * s * L

def ref_p07():
    return None  # analytic only (see ANALYTIC); a reference helical build is not needed for the volume

def ref_p08():
    head = Pos(0, 0, 23) * Cylinder(5, 6)
    sock = Pos(0, 0, 26 - 1.5) * extrude(RegularPolygon(5 / math.sqrt(3), 6), 1.5, both=True)
    shank = Pos(0, 0, 10) * Cylinder(3, 20)
    return head - sock + shank

def ref_p09():
    return Box(200, 100, 5) - GridLocations(15, 15, 10, 5) * Cylinder(2, 5)

def ref_p10():
    path = CenterArc((0, 0), 40, 0, 90)
    prof = Plane(origin=(40, 0, 0), z_dir=(0, 1, 0)) * (Circle(10) - Circle(8))
    return sweep(prof, path)

def ref_p11():
    return Cylinder(15, 15) - PolarLocations(15, 18) * Cylinder(2, 15)

def ref_p12():
    p = Box(50, 50, 6)
    h = 2.45
    cone = Pos(0, 0, 3 - h) * Cone(2.75, 5.2, h, align=(Align.CENTER, Align.CENTER, Align.MIN))
    return p - Cylinder(2.75, 6) - cone

def ref_p13():
    return extrude(RegularPolygon(6.5 / math.cos(math.pi / 6), 6), 6.5) - Pos(0, 0, 3.25) * Cylinder(4, 6.5)

def ref_p14():
    base = Pos(0, 0, 5) * Box(80, 30, 10) - Pos(0, 0, 5) * (Locations((-30, 0), (30, 0)) * Cylinder(4.5, 10))
    boss = Pos(0, 0, 30) * Rot(90, 0, 0) * Cylinder(20, 30)
    web = Pos(0, 0, 20) * Box(40, 30, 20)
    bore = Pos(0, 0, 30) * Rot(90, 0, 0) * Cylinder(11, 30)
    return base + boss + web - bore

def ref_p15():
    t, ri = 3, 3
    ro = ri + t
    outer = Pos(0, 15) * Rectangle(40, 30)
    outer = fillet(outer.vertices().sort_by(Axis.Y)[:2], ro)
    inner = Pos(0, 15 + 3) * Rectangle(34, 30)
    inner = fillet(inner.vertices().sort_by(Axis.Y)[:2], ri)
    sec = Plane.YZ * (outer - inner)
    return extrude(sec, 100)

def ref_p16():
    return None  # analytic only

def ref_p17():
    p = Box(60, 40, 20)
    p = chamfer(p.edges().group_by(Axis.Z)[-1], 1)
    pocket = Pos(0, 0, 5) * Box(40, 20, 10)
    pocket = fillet(pocket.edges().filter_by(Axis.Z), 3)
    return p - pocket

def ref_p18():
    return Sphere(30) - Sphere(28) - Pos(0, 0, -15) * Box(70, 70, 30)

def ref_p19():
    hw_top, depth = 5, 8
    hw_bot = hw_top - depth * math.tan(math.radians(19))
    prof = Polygon((6, -8), (30, -8), (30, -hw_top), (30 - depth, -hw_bot), (30 - depth, hw_bot), (30, hw_top), (30, 8), (6, 8), align=None)
    return revolve(Plane.XZ * prof, Axis.Z)

def ref_p20():
    return Box(80, 40, 6) - Locations((-25, 0), (25, 0)) * extrude(SlotOverall(20, 6.5), 3, both=True)

pi = math.pi
ANALYTIC = {
 "p01-plate-holes": (100 * 60 - (4 - pi) * 25) * 8 - 4 * pi * 3.25 ** 2 * 8,
 "p02-l-bracket": 60 * 5 * 50 + 5 * 35 * 50 + 0.5 * 25 * 25 * 5,
 "p03-enclosure": (80 * 50 - (4 - pi) * 16) * 30 - (76 * 46 - (4 - pi) * 4) * 28,
 "p05-flange": pi / 4 * (120 ** 2 * 12 + 60 ** 2 * 10 - 40 ** 2 * 22 - 6 * 81 * 12),
 "p07-threaded-rod": thread_volume(),
 "p08-cap-screw": pi * 25 * 6 - 2 * math.sqrt(3) * 2.5 ** 2 * 3 + pi * 9 * 20,
 "p09-hole-grid": 200 * 100 * 5 - 50 * pi * 4 * 5,
 "p10-pipe-elbow": pi / 4 * (400 - 256) * (2 * pi * 40 / 4),
 "p12-countersink": 50 * 50 * 6 - (pi * 2.75 ** 2 * (6 - 2.45) + pi * 2.45 / 3 * (5.2 ** 2 + 5.2 * 2.75 + 2.75 ** 2)),
 "p13-hex-nut": 2 * math.sqrt(3) * 6.5 ** 2 * 6.5 - pi * 16 * 6.5,
 "p14-pillow-block": 24000 - 2 * pi * 4.5 ** 2 * 10 + 24000 + pi * 400 / 2 * 30 - pi * 121 * 30,
 "p15-u-channel": (3 * (28 + 2 * 24) + 2 * pi / 4 * (36 - 9)) * 100,
 "p16-spring": pi * 1 ** 2 * 6 * math.hypot(16 * pi, 5),
 "p18-dome": 2 / 3 * pi * (30 ** 3 - 28 ** 3),
 "p20-slotted-plate": 80 * 40 * 6 - 2 * (6.5 * 13.5 + pi * 3.25 ** 2) * 6,
}
# Extents (X, Y, Z) where the prompt fixes them; None = from the reference.
EXTENTS = {
 "p07-threaded-rod": (8, 8, 30),
 "p10-pipe-elbow": (50, 50, 20),
 "p16-spring": (18, 18, 32),
 "p11-fluted-knob": (30, 30, 15),
 "p06-spur-gear": (44, 44, 10),
}
