import json, sys, refs
from probes import measure_probes
prompts = json.load(open('prompts.json'))
# Looser checks where the prompt leaves geometry to the writer's standard
# practice (tooth and thread forms, a fluted knob's extents depend on where
# a flute falls), and orientation-free extents where the prompt names no axes.
# helicalPitch: the part must be helical about Z with that pitch, not rings or a
# stack of pieces that happen to match the volume (see score.mjs#helicalOk).
# annuli: the material in each [inner, outer] tube about Z must match the
# reference's to annulusTol, so a gear tooth's form counts, not just its area
# (p06: root to base circle, base to pitch, pitch to an addendum's half, the tip).
CHECK = {
 'p06-spur-gear': {'volTol': 0.04, 'extTol': 0.3,
                   'annuli': [[17.5, 18.75], [18.75, 20], [20, 21.25], [21.25, 22]]},
 'p07-threaded-rod': {'volTol': 0.04, 'extTol': 0.3, 'helicalPitch': 1.25},
 'p10-pipe-elbow': {'anyOrientation': True, 'extTol': 0.2},
 'p11-fluted-knob': {'extTol': 0.5},
 'p13-hex-nut': {'anyOrientation': True},
 'p16-spring': {'volTol': 0.03, 'extTol': 0.5, 'helicalPitch': 5},
}
out = []
for p in prompts:
    n = p['id'][:3]
    part = getattr(refs, 'ref_' + n)()
    vol = ext = None; valid = None
    if part is not None:
        bb = part.bounding_box()
        vol, ext, valid = part.volume, [bb.size.X, bb.size.Y, bb.size.Z], part.is_valid
    ana = refs.ANALYTIC.get(p['id'])
    ref_vol = ana if ana is not None else vol
    ref_ext = list(refs.EXTENTS.get(p['id']) or ext)
    agree = None if (ana is None or vol is None) else abs(vol - ana) / ana
    print(f"{p['id']:20s} kernel={vol and round(vol,2)} analytic={ana and round(ana,2)} rel={agree and f'{agree:.2e}'} ext={[round(e,3) for e in ref_ext]} valid={valid}")
    check = {'volTol': 0.005, 'extTol': 0.1, 'anyOrientation': False, **CHECK.get(p['id'], {})}
    entry = {**p, 'refVolume': ref_vol, 'refExtents': ref_ext, 'check': check}
    if check.get('annuli'):
        check.setdefault('annulusTol', 0.03)
        entry['refAnnuli'] = measure_probes(part, check)['annuli']
        print('   annuli', [round(v, 1) for v in entry['refAnnuli']])
    out.append(entry)
json.dump(out, open('references.json', 'w'), indent=1)
