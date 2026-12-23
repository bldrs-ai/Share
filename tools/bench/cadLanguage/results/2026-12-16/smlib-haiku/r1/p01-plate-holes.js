let plate = Box(100, 60, 8)
plate = plate.fillet(plate.edges().parallelTo(Z), 5)
const part = plate.cut(GridLocations(84, 44, 2, 2).mul(Cylinder(3.25, 20)))
