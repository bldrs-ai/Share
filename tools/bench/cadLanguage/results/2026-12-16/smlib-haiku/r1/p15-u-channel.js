// Outer U: 40 wide (Y), 30 tall (Z), 100 long (X). Sheet 3 mm, so the inside
// is 34 wide and starts at z = 3. Outer bends get R6, inner bends R3.
const outer = Pos(0, 0, 15).mul(Box(100, 40, 30))
const outerR = outer.fillet(outer.edges().parallelTo(X).bottom(), 6)
const inner = Pos(0, 0, 18).mul(Box(102, 34, 30))
const innerR = inner.fillet(inner.edges().parallelTo(X).bottom(), 3)
const part = outerR.cut(innerR)
