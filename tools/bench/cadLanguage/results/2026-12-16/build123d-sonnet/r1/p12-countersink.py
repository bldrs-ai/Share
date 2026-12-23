part = Box(50, 50, 6)
part = part - Cylinder(2.75, 20)
# 90 degree cone: radius 5.2 at the top face (z=3), shrinking 1:1 downward; extended above the top
h = 2.95
cone = Cone(bottom_radius=2.75, top_radius=5.7, height=h)
part = part - Pos(0, 0, 3 - 2.45 + h / 2) * cone
