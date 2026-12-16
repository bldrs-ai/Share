part = Box(60, 40, 20)
top = part.faces().sort_by(Axis.Z)[-1]
part = chamfer(top.edges(), 1)
pocket = Box(40, 20, 12)
pocket = fillet(pocket.edges().filter_by(Axis.Z), 3)
# block spans z -10..10; pocket from z=0 up through the top
part = part - Pos(0, 0, 6) * pocket
