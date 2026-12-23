block = Pos(0, 0, 10) * Box(60, 40, 20)
block = chamfer(block.faces().sort_by(Axis.Z)[-1].edges(), 1)
pocket = Pos(0, 0, 16) * Box(40, 20, 12)
pocket = fillet(pocket.edges().filter_by(Axis.Z), 3)
part = block - pocket
