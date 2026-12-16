outer = Box(80, 50, 30)
outer = fillet(outer.edges().filter_by(Axis.Z), 4)
inner = Box(76, 46, 30)
inner = fillet(inner.edges().filter_by(Axis.Z), 2)
# outer spans z -15..15; cavity spans z -13..17 (open top, 2 mm floor)
part = outer - Pos(0, 0, 2) * inner
