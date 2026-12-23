// 13 mm across flats: corner radius = 6.5 / cos(30) = 7.5056.
const hexPrism = extrude(RegularPolygon(7.5056, 6), 6.5)
const part = hexPrism.cut(Cylinder(4, 20))
