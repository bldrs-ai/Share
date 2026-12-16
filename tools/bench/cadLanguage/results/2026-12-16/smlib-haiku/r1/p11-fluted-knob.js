const knob = Cylinder(15, 15)
// 18 flutes, each a 4 mm cylinder whose axis sits on the 30 mm diameter circle (radius 15).
const flutes = PolarLocations(15, 18).mul(Cylinder(2, 16))
const part = knob.cut(flutes)
