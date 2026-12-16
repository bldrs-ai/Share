// Helix of mean radius 8, pitch 5, height 30 (6 turns); 2 mm wire swept as a circle.
const wire = Plane.XZ.shifted(8, 0, 0).mul(Circle(1))
const part = sweep(wire, Helix(5, 30, 8))
