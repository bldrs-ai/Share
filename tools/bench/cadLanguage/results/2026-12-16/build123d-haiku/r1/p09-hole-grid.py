part = Box(200, 100, 5)
for i in range(10):
    for j in range(5):
        x = (i - 4.5) * 15
        y = (j - 2) * 15
        part = part - Pos(x, y, 0) * Cylinder(2, 10)
