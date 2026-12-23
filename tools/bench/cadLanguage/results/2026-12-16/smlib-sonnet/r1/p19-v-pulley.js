// groove: 10 wide at r = 30, 8 deep, 38 degree included angle
const halfBottom = 5 - 8 * Math.tan(19 * Math.PI / 180)
// half-section in (radius, axial); revolved about Y then stood up to Z
const profile = Polygon([6, -8], [30, -8], [30, -5], [22, -halfBottom], [22, halfBottom], [30, 5], [30, 8], [6, 8])
const part = Rot(90, 0, 0).mul(revolve(profile, Axis.Y, 360))
