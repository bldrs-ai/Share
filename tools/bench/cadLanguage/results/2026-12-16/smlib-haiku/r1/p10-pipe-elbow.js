// Annular profile (OD 20, ID 16) at the arc start (40, 0, 0), normal to the tangent (+Y).
const path = CenterArc([0, 0], 40, 0, 90)
const profile = new Plane([40, 0, 0], [1, 0, 0], [0, 1, 0]).mul(Circle(10).cut(Circle(8)))
const part = sweep(profile, path)
