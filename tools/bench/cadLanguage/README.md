# CAD language fluency benchmark

Which language should the assistant write parts in? This bench measures how
often a model, given only a short reference, writes a part that builds into the
solid a prompt asks for. It is the spike #2636 asked for; the decision it feeds
is create-engine.md §"The language the assistant writes".

It is run by hand, like the sibling `sourceModes` bench. Nothing here runs in CI.

## Arms

| Arm | What the model writes | Built by |
|---|---|---|
| `json` | a `cad.buildPart` part tree, the product's tool today | `src/model/cad/buildPart.js` on SMLib |
| `smlib` | JavaScript against `@classcad/smlibwasm`'s build123d-shaped API | SMLib |
| `build123d` | Python build123d 0.14, the language the JS direction copies | OCCT |

The JSON arm's reference is `TREE_DESCRIPTION` read out of
`src/tools/cadTools.js`, so the bench gives a model what the product does.
The SMLib reference (`briefs/smlib.md`) is hand-written; every claim in it was
checked by running it, since the package's own docs are thin. The build123d
brief only names the version, because models already know build123d.

## Prompts and references

`prompts.json` holds 20 parts with exact dimensions, from a plate with holes to
a spur gear, an M8 thread and a spring. `refs.py` builds each in build123d;
`mkref.py` writes `references.json`.

- 16 references are checked against a closed-form volume, to machine precision.
- The other 4 (p01, p04, p11, p17) were cross-checked by building them a
  second time in SMLib, agreeing to 1e-14.
- p07 (thread) and p16 (spring) are scored against their closed-form volume
  only.

## Scoring

`score.mjs` passes an answer when all of these hold:

- the part builds;
- it is a valid single solid;
- its extents are within `extTol` (sorted, when the prompt names no axes);
- its volume is within `volTol` (0.5% by default; looser where a prompt leaves
  the tooth or thread form to standard practice; `mkref.py#CHECK`).

Two shape probes catch answers tuned to the volume. In the first feedback
round, models did exactly that: a thread turned into revolved rings, and a
gear's teeth narrowed until the volume matched.

- **Helical** (p07, p16): the material in a slab half a pitch thick, at six
  heights. A helix holds about the same amount in each, rings do not
  (`runOne.mjs#slabVolumes`). The 10% limit, and the kernel noise it sits
  above, are explained at `score.mjs#HELICAL_SPREAD`. A helix chained from
  straight pieces passes.
- **Annuli** (p06): the material in tubes about the axis, from the root circle
  to the tip, each within 3% of the reference gear's. This compares tooth form
  without lining the teeth up (`runOne.mjs#annulusVolumes`).

The probes run in both kernels: `runOne.mjs` for SMLib and `probes.py` for
build123d, which `mkref.py` also uses to measure the reference.

What the score does not see: a polygon tooth close enough to an involute to fit
every tube, or a fillet on another edge than the prompt meant when the volume
matches either way. The write-up reads the answers for that.

## Running it

```bash
node tools/bench/cadLanguage/briefs.mjs smlib > brief-smlib.md
```

Give a model the brief and have it write one file per prompt
(`<id>.json`, `<id>.js` or `<id>.py`) into `<runs>/<run>/r1/`, running nothing.
Then score:

```bash
BUILD123D_PYTHON=/path/to/venv/bin/python node tools/bench/cadLanguage/run.mjs smlib <runs>/<run>/r1 <runs>/<run>/r1.json
```

Each answer runs in its own process with a 120 s limit, so a crash or a
runaway loop costs one answer. Answers run unsandboxed: run only answers you
asked for.

For a feedback round, copy `r1/` to `r2/`, give the model each failure's `why`
line and have it rewrite only those files, then score `r2`. The `why` names
the measured and wanted volume and extents, which is more than the product's
runtime tells a model today (it sees a kernel error or the built part). Then:

```bash
node tools/bench/cadLanguage/summarize.mjs <runs>
```

This prints passes per try and the try on which each run first passed each prompt.

## build123d in a venv

```bash
python3 -m venv venv && venv/bin/pip install build123d==0.14.0
```

Regenerate the references after changing a prompt:

```bash
cd tools/bench/cadLanguage && ../../../venv/bin/python mkref.py
```

## Results

`results/2026-12-16/` is the first run: each run's round-1 answers, the files
rewritten in rounds 2 and 3, and each round's scores (`node summarize.mjs
results/2026-12-16` prints the tables). The helical and annulus probes were
added after round 2, when models began tuning shapes to the volume, and the
scores of all three rounds are from the final scorer. The SMLib brief's
`Polygon` and `sweep` notes were corrected after these runs. What the results
say is in create-engine.md §"The language the assistant writes".
