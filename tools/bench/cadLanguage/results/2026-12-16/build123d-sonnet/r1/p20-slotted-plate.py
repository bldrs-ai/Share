part = Box(80, 40, 6)
for x in (-25, 25):
    cutter = Pos(x, 0, 0) * extrude(SlotOverall(20, 6.5), amount=5, both=True)
    part = part - cutter
