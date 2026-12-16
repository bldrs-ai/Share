part = Box(100, 60, 8)
part = fillet(part.edges().filter_by(Axis.Z), 5)
for x in (-42, 42):
    for y in (-22, 22):
        part = part - Pos(x, y, 0) * Cylinder(3.25, 20)
