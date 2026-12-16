// Base z 0..10; web z 10..30 up to the boss axis; boss axis along Y at z = 30.
const base = Pos(0, 0, 5).mul(Box(80, 30, 10))
const web = Pos(0, 0, 20).mul(Box(40, 30, 20))
const boss = Pos(0, 0, 30).mul(Rot(90, 0, 0).mul(Cylinder(20, 30)))
const footHoles = new Locations([-30, 0], [30, 0]).mul(Cylinder(4.5, 60))
const bore = Pos(0, 0, 30).mul(Rot(90, 0, 0).mul(Cylinder(11, 40)))
const part = base.fuse(web, boss).cut(footHoles, bore)
