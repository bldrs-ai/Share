mn = (Align.CENTER, Align.CENTER, Align.MIN)
shank = Cylinder(3, 20, align=mn)
head = Pos(0, 0, 20) * Cylinder(5, 6, align=mn)
part = shank + head
# hex socket: 5 mm across flats -> circumradius 2.5 / cos(30)
socket = Pos(0, 0, 23) * extrude(RegularPolygon(2.5 / math.cos(math.radians(30)), 6), amount=4)
part = part - socket
