outer = Box(80, 50, 30)
outer = Pos(0, 0, 15) * fillet(outer.edges().filter_by(Axis.Z), 4)
inner = Pos(0, 0, 16.5) * fillet(Box(76, 46, 29).edges().filter_by(Axis.Z), 2)
part = outer - inner
