"""The shape probes of runOne.mjs (slabVolumes, annulusVolumes), in build123d.
Used by runOne.py on answers and by mkref.py on the references."""
from build123d import Box, Cylinder, Pos  # imported here, whatever an answer rebinds

# runOne.mjs#SLAB_OFFSETS, which says why.
SLAB_OFFSETS = [0, 0.13, 0.29, 0.41, 0.58, 0.77]


def measure_probes(part, probes):
    bb = part.bounding_box()
    c = bb.center()
    out = {'slabs': None, 'annuli': None}
    pitch = probes.get('helicalPitch')
    if pitch:
        side = max(bb.size.X, bb.size.Y) + 10
        out['slabs'] = [(part & (Pos(c.X, c.Y, c.Z + f * pitch) * Box(side, side, pitch / 2))).volume
                        for f in SLAB_OFFSETS]
    if probes.get('annuli'):
        h = bb.size.Z + 10
        out['annuli'] = [(part & (Pos(c.X, c.Y, c.Z) * (Cylinder(r1, h) - Cylinder(r0, h)))).volume
                         for r0, r1 in probes['annuli']]
    return out
