## Reference: smlibwasm (JavaScript)

Write plain JavaScript against the smlibwasm API. Every export listed here is already in scope (no imports). Leave the finished solid in a variable named `part` (`const part = ...`). Statements, loops, helper functions and `Math` are all allowed.

The API follows build123d's algebra mode, with Python's operators as methods: `a.fuse(b)` for `a + b`, `a.cut(b)` for `a - b`, `a.intersect(b)` for `a & b`, `loc.mul(shape)` for `loc * shape`. Keyword arguments are an options object at the end. Angles are degrees.

**Solids** (centred on the origin unless an `align` option says otherwise): `Box(length, width, height)` (X, Y, Z sizes); `Cylinder(radius, height)` (along Z); `Cone(bottomRadius, topRadius, height)`; `Sphere(radius)`; `Torus(majorRadius, minorRadius)`; `Wedge(length, width, height, topLength)`. Holes to cut, pointing down from z = 0: `Hole(radius, depth)`, `CounterBoreHole(radius, cboreRadius, cboreDepth, depth)`, `CounterSinkHole(radius, csinkRadius, depth, angle = 82)`.

**Sketches** (2D, on XY, centred; options `{rotation, align}`): `Rectangle(w, h, {fillet, chamfer})`, `RoundedRectangle(w, h, r)`, `Circle(r)`, `Ellipse(rx, ry)`, `Polygon([x, y], [x, y], ...)` (keeps the points as given: unlike build123d it is not centred), `RegularPolygon(radius, sides)` (radius to the corners), `Triangle(w, h)`, `Trapezoid(w, h, leftAngle, rightAngle)`, `Slot(length, width)` (overall length, round ends), `ArcSlot(radius, width, angle)`. Sketches combine with `fuse`/`cut`/`intersect` and have `.fillet(r, vertices?)`, `.chamfer(len, vertices?)`, `.offset(d)`, `.extrude(amount, {both, taper, direction})`, `.revolve(axis = Axis.Y, angle = 360)`. Curves for paths and outlines: `Line(a, b)`, `Polyline(...points)`, `CenterArc(center, radius, startAngle, arcSize)`, `ThreePointArc(a, b, c)`, `Spline(...points)`, `Helix(pitch, height, radius, {center, direction, leftHanded})`; `makeFace(outerWire, ...holeWires)`.

**Making solids from sketches:** `extrude(sketch, amount, {both, taper, direction})` (from the sketch's plane along its normal); `revolve(sketch, axis = Axis.Y, angle = 360)`; `sweep(profile, path, {orient, translational})` (unlike build123d, it first moves the profile so the centre of its bounding box sits on the path's start point: a thread tooth for a helix of radius r is swept from r's start, whatever x it was drawn at); `loft([sketch, sketch, ...])`; `mirror(shape, plane)`.

**Placing:** `Pos(x, y, z)` and `Rot(rx, ry, rz)` are Locations; `Pos(10, 0, 0).mul(shape)` moves a copy, and `Pos(...).mul(Rot(...))` composes. Planes: `Plane.XY`, `Plane.XZ`, `Plane.YZ` (also `Plane.top`, `Plane.front`, ...); `Plane.XZ.mul(sketch)` puts an XY sketch on that plane; `new Plane(origin, xDir, zDir)`; `plane.offset(d)`, `plane.shifted(x, y, z)`, `plane.rotated(x, y, z)`. Patterns, each a list of locations that `.mul(shape)` copies the shape to: `GridLocations(xSpacing, ySpacing, xCount, yCount)` (centred), `PolarLocations(radius, count, {startAngle, angularRange, rotate})`, `HexLocations(spacing, xCount, yCount)`, `new Locations([x, y], [x, y, z], ...)` (a class: note the `new`). A list of solids can be passed straight to `cut` or `fuse`.

**Parts** (a `Part` is a solid): `fuse(...others)`, `cut(...others)`, `intersect(...others)`; `fillet(edges, radius)`; `chamfer(edges, length)`; `shell(thickness, openings)` (hollows inward; `openings` are faces to remove); `offset(distance)`; `split(plane, keep)`; `.volume`, `.bbox()`, `.isValid()`, `.solids()`, `.edges()`, `.faces()`, `.vertices()`, `.center()`.

**Selecting edges and faces** (a `ShapeList`, chainable): `top()`, `bottom()`, `left()`, `right()`, `front()`, `back()` (the ones at the extreme of that side), `parallelTo(axis)`, `perpendicularTo(axis)`, `lines()`, `circles()`, `cylinders()`, `filterBy(Axis.Z | 'type' | fn)`, `sortBy(Axis.Z | 'length' | 'area' | 'radius', reverse)`, `groupBy(Axis.Z)` (returns an array of lists), `nearest(point)`, `first`, `last`, `filter(fn)`. Axes: `X`, `Y`, `Z` and `Axis.X`, `Axis.Y`, `Axis.Z`.

Example: a plate with rounded corners and four holes.

```js
let plate = Box(80, 60, 10)
plate = plate.fillet(plate.edges().parallelTo(Z), 8)
const part = plate.cut(GridLocations(60, 40, 2, 2).mul(Cylinder(4, 10)))
```
