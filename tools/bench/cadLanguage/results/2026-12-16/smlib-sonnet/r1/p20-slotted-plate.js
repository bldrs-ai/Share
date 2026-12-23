const plate = Box(80, 40, 6)
const slot = extrude(Slot(20, 6.5), 7)
const cutters = new Locations([-25, 0, -3.5], [25, 0, -3.5]).mul(slot)
const part = plate.cut(cutters)
