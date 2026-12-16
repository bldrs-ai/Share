const disc = Pos(0, 0, 6).mul(Cylinder(60, 12))
const hub = Pos(0, 0, 17).mul(Cylinder(30, 10))
const bolts = PolarLocations(45, 6).mul(Cylinder(4.5, 40))
const part = disc.fuse(hub).cut(Cylinder(20, 50), bolts)
