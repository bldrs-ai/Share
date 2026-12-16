base = Pos(30, 0, 2.5) * Box(60, 50, 5)
upright = Pos(2.5, 0, 20) * Box(5, 50, 40)
# Plane.XZ local x = X, local y = Z; normal is -Y, so extrude both ways to centre in Y
gusset = extrude(Plane.XZ * Polygon((5, 5), (30, 5), (5, 30), align=None), amount=2.5, both=True)
part = base + upright + gusset
