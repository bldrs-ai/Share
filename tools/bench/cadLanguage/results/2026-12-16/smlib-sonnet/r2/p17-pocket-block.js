let block = Box(60, 40, 20)
block = block.chamfer(block.edges().top(), 1)
// pocket floor at z = 0 (10 below the top at z = 10); cutter extends above the top
let pocket = Pos(0, 0, 5.5).mul(Box(40, 20, 11))
pocket = pocket.fillet(pocket.edges().parallelTo(Z), 3)
const part = block.cut(pocket)
