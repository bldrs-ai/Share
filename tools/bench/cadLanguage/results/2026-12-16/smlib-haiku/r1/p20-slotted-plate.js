const plate = Box(80, 40, 6)
// Slots run through z -5..7, which spans the 6 mm plate (z -3..3).
const slotL = extrude(Plane.XY.shifted(-25, 0, 0).offset(-5).mul(Slot(20, 6.5)), 12)
const slotR = extrude(Plane.XY.shifted(25, 0, 0).offset(-5).mul(Slot(20, 6.5)), 12)
const part = plate.cut(slotL, slotR)
