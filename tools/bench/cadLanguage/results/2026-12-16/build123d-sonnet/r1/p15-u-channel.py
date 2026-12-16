outer = Box(100, 40, 30)
outer = fillet(outer.edges().filter_by(Axis.X).group_by(Axis.Z)[0], 6)
inner = Box(100, 34, 30)
inner = fillet(inner.edges().filter_by(Axis.X).group_by(Axis.Z)[0], 3)
# outer spans z -15..15; inner floor at z = -12, open above the top
part = outer - Pos(0, 0, 3) * inner
