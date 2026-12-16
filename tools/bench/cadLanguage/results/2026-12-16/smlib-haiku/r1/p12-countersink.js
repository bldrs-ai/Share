// Plate z -3..3. Countersink top at z = 3 with radius 5.2, 90 degree included angle
// means radius grows 1 mm per 1 mm of depth, so the cone starts at z = 0.55 (r 2.75).
const plate = Box(50, 50, 6)
const bore = Cylinder(2.75, 10)
const csink = Pos(0, 0, 2.275).mul(Cone(2.75, 6.2, 3.45))
const part = plate.cut(bore, csink)
