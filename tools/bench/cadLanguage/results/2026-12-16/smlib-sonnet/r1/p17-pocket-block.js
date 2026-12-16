let block = Box(60, 40, 20)
block = block.chamfer(block.edges().top(), 1)
const pocket = Pos(0, 0, 10).mul(extrude(Rectangle(40, 20, { fillet: 3 }), 11))
const part = block.cut(pocket)
