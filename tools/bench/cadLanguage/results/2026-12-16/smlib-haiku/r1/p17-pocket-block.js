let block = Pos(0, 0, 10).mul(Box(60, 40, 20))
block = block.chamfer(block.edges().top(), 1)
// Pocket floor at z = 10, extended above the top face so the cut is clean.
let pocket = Pos(0, 0, 15.5).mul(Box(40, 20, 11))
pocket = pocket.fillet(pocket.edges().parallelTo(Z), 3)
const part = block.cut(pocket)
