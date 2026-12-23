"""Build one build123d answer and print its measurements as one JSON line."""
import json, sys
from probes import measure_probes
src = open(sys.argv[1]).read()
probes = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}
try:
    ns = {}
    exec('from build123d import *\nimport math\n', ns)
    exec(src, ns)
    part = ns.get('part')
    if part is None or not hasattr(part, 'bounding_box'):
        raise TypeError('the answer did not leave a build123d shape in `part`')
    if hasattr(part, 'part') and not hasattr(part, 'volume'):
        part = part.part  # a BuildPart context
    bb = part.bounding_box()
    print(json.dumps({'ok': True, 'volume': part.volume, 'extents': [bb.size.X, bb.size.Y, bb.size.Z],
                      'valid': bool(part.is_valid), 'solids': len(part.solids()), **measure_probes(part, probes)}))
except BaseException as e:  # noqa: BLE001 - every failure is a result
    print(json.dumps({'ok': False, 'error': f'{type(e).__name__}: {str(e)[:500]}'}))
