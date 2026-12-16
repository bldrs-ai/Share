# Create engine — CADAM review and Conway write-path scoping

**Status:** research complete (#1921, a story of `create-320` #1920), 2026-10-05.
**Lands through:** the `create-300` op log ([model-edit.md](model-edit.md)).

**Sources.** All read at a pinned commit:

- **CADAM:** [`Adam-CAD/CADAM`](https://github.com/Adam-CAD/CADAM) @ `eb21680`
  (2026-09-18, tag `v0.3.0`).
- **Conway:** [`bldrs-ai/conway`](https://github.com/bldrs-ai/conway) @ `e1d1fbe`
  (2026-10-01).
- **Share:** main @ `e6bbef6`.

Paths prefixed `CADAM/` and `conway/` are repo-relative at those commits;
unprefixed paths are Share's. Every claim is tagged **[V]** (verified in source,
with a reference) or **[I]** (inferred or recommended).


## Recommendation

1. **Don't adopt CADAM as an engine, an iframe app or a service. Borrow its
   ideas, and use the upstream OpenSCAD WASM directly.** CADAM is a thin
   React/Supabase shell around three things: the upstream OpenSCAD WASM, a
   well-tuned system prompt, and a "compile → render several views → let the LLM
   look → rewrite" loop. What it adds on top (Supabase auth/DB/storage, billing,
   fal.ai mesh generation, its own chat store) duplicates Share's `assist-t300`/`apps-t300` plans
   or crosses the data-sovereignty boundary. [I]
2. **Two generators, both landing as `create-300` ops** [I]. *(Tier 2 is now
   SMLib, not OpenSCAD: see §"As built", "Tier 2: SMLib, not OpenSCAD".)*
   - **Tier 1 (ship first): IFC-shaped extrusions.** The `create` payload *is*
     the extrusion: profile, depth, direction, placement, IFC class and psets.
     Share meshes it in JS. It maps 1:1 onto `IfcExtrudedAreaSolid`, so a Conway
     writer can export it later with no loss. This is model-edit.md L2's
     "create primitive", promoted to the agent-facing generator.
   - **Tier 2: embedded OpenSCAD WASM**, for freeform parametric parts
     (brackets, knobs, gears, fixtures). Payload
     `{generator: 'openscad', engineVersion, code, params, ifcClass, psets}`.
     A parameter edit is a `setProperty` that re-runs the compile. The mesh is a
     derived artifact, cached in OPFS by a hash of the payload, never the source
     of truth. IFC export is a triangulated mesh only
     (`IfcTriangulatedFaceSet` / `IfcFacetedBrep`), never B-rep.
3. **Conway has no writer, but has the hooks for a cheap, exact byte-splice
   writer** (§B1). About 1.5–2.5k lines of TypeScript including tests, no
   conway-geom (C++) change. *(Since 2026-12-11 the writer plan covers IFC
   and STEP together, one verb at a time, so users get one model of what an
   edit does in either format: §B2.)* [I]
4. **GlobalIds are minted when the `create` op is created**, stored in it as
   the element's ref (`g<GlobalId>`, model-edit.md §5), and never re-minted.
   Express ids are allocated only at export and never stored in the log. [I]


## As built

What has landed against the recommendation. The research below stays as
written.

### Tier 1: `edit.createExtrusion` (#2574)

The backend's extrusion generator (`model/extrusionGeometry.js`, from
`create-300` L2) is offered to the assistant as one tool in
`src/tools/editTools.js`, beside `edit.createBox`. It builds a `create` op
with the payload `{generator: 'extrusion', profile, depth, matrix, name,
ifcClass?, color?}` and goes through `applyEdit`, so it gets the approval
card, the log, undo and the saved log from `create-310` and `create-300`
with no code of its own.

- **Profile.** A rectangle (`xDim`, `yDim`), a circle (`radius`) or a
  polygon (`points`, one outline, no holes). The tool's schema is one flat
  object because Assist's validator has no `oneOf`; the tool copies only the
  fields the profile's `type` reads into the op, and the generator's own
  `extrusionError` is the check on the values.
- **Frame.** The tool takes scene coordinates: `base` is where the
  profile's origin lands and the sweep starts, `direction` (up when
  omitted) is the sweep, and `rotation` turns the profile about it.
  `Components/Edit/editActions.js#sceneExtrusionMatrix` turns that into the
  payload's matrix: local Z is the direction, local X is the scene's X made
  perpendicular to it (the scene's Z when the direction is the scene's X),
  local Y is Z × X. For the default that is profile x along scene X and
  profile y along scene −Z, a plan seen from above with north as −Z.
- **Class.** `ifcClass` is checked as an IFC entity name and stored on the
  element; the tree and Properties show it. Nothing checks it against a
  schema's entity list, and no pset is written yet.
- **Not built:** holes in a profile, the `IfcProfileDef` kinds beyond these
  three (I, L, T shapes), psets, and IFC export (Part B).

### Tier 2: SMLib, not OpenSCAD (decided 2026-12-08, provisional)

**Decision.** The owner chose SMLib (`@classcad/smlibwasm`) as the authoring
kernel, provisionally until there is evidence to compare it with. The
recommendation above (Tier 2 as OpenSCAD) is superseded. The reason is that
the goal grew to include **AI-assisted STEP authoring**: STEP parts are exact
B-rep, and OpenSCAD and Manifold, its kernel, make triangle meshes only. A
mesh written to STEP is a faceted body, not a part another CAD tool can work
with, and nothing turns it back into exact surfaces.

What each candidate gives (read from each package's type declarations on
2026-12-08; SMLib's fillet quality and LLM fluency with its API are not
measured yet):

| | OpenSCAD WASM | Manifold (`manifold-3d` 3.5.5) | SMLib (`smlibwasm` 0.2.3) | OCCT (`replicad` + `replicad-opencascadejs`) |
|---|---|---|---|---|
| Output | Mesh | Mesh | Exact B-rep; STEP AP214 out (`toStep`) | Exact B-rep; STEP |
| Size, license | 11–13 MB, GPL, no official npm build | 0.5 MB wasm, Apache-2.0 | 6.2 MB wasm (1.8 MB brotli), MIT + Apache-2.0 | ~49 MB unpacked, LGPL-2.1-only (compatibility with AGPL unchecked) |
| Booleans, extrude, revolve | ✔ | ✔ (fast) | ✔ (plus sweep, loft) | ✔ |
| Fillet, chamfer, shell, draft | ✗ | ✗ | ✔ (G2/G3 blends too), plus holes and sheet metal | ✔ |
| Identity through ops | One merged mesh, colour only | `originalID` per face | Named B-rep faces | Named B-rep faces |
| Language the LLM writes | OpenSCAD: fluent, large corpus, BOSL2 | None; ours to define | build123d-shaped API | CadQuery/build123d, the best known |

What building on SMLib costs: no ready-made language (we define one) and no
BOSL2-style parts library (gears, threads). How to close both gaps: §"The language the
assistant writes". OpenSCAD stays a possible later
mesh-only generator for IFC; Manifold a possible fast preview if SMLib's
builds are too slow while a part is iterated. Neither is planned. conway is
the reader and viewer, not an authoring kernel: it keeps no editable B-rep,
and its booleans computed union and intersection as difference until
geom#228 was fixed (2026-12-16).

**As built (#2576).** `cad.buildPart`, offered under `?feature=cad`
(`src/tools/cadTools.js`):

- **The recipe is a JSON part tree** (`src/model/cad/partTree.js`), not code:
  box, cylinder, cone, sphere, torus, extrusion (the Tier 1 profiles) and
  revolution at the leaves; union, subtract, intersect; fillet, chamfer and
  shell over one child with edge and face selectors that are SMLib's own
  ShapeList selections (`top`, `parallelZ`, `circles`, ...); `translate` and
  `rotate` on any node. Millimetres, Z up. JSON because a tree is safe to
  evaluate without a sandbox, is checked before the kernel loads, and can
  become a `create` op's payload as it is. Every leaf and boolean has an IFC
  geometry entity, so the same tree can later be written as IFC.
- **Evaluated on SMLib in a worker** (`model/cad/buildPart.js`,
  `Cad.worker.js`, `cadService.js`). One worker per page, made on the first
  build; the wasm is copied beside the worker bundle
  (`tools/esbuild/build.js`), which needs top-level await and leaves the
  Emscripten glue's `node:` imports unresolved. A build past 60 s ends the
  worker.
- **The result is a new STEP model**, stored and opened as a dropped file is
  (`app/openGeneratedModel.js`), so it reaches the screen through conway's
  STEP pipeline. The E2E (`tools/cadTools.spec.ts`) reads the bracket back at
  exactly 60 × 40 × 8 mm, which is the SMLib → conway round trip checked.
- **The asking turn outlives the switch.** Opening another model stops the
  chat's turn in flight and shows that model's chat (assistForward.js
  `attachAssistSession`). A build is the one exception: right before it
  navigates, the tool arms a carry (`carryAssistTurnToNextModel`), so the
  new model joins the chat it was asked in and the turn goes on to read the
  result back. The approval card says the part replaces the model on screen.
- **The tool reports the solid** (exact volume, bounding box, validity) so
  the assistant can check its work; a kernel refusal comes back with SMLib's
  message.
- **A part keeps its source in its own file.** The name and tree go in the
  STEP header, as one more string of `FILE_DESCRIPTION`'s list
  (`model/cad/partStepHeader.js`): `'bldrs-part/1:{"name":…,"tree":…}'`, JSON
  escaped to ASCII. The DATA section is SMLib's, untouched, and other STEP
  tools keep header descriptions. `cad.part` (a read, no card) reads it back
  from the model on screen, from this device's storage (OPFS, or memory
  without it), and checks the tree as a tree from the assistant is checked:
  a file is untrusted input. To change a part, the assistant edits that tree
  and builds again; each build is a new file, so the versions stay in
  Recents. An entry over 30,000 characters (a tree of long polygons) is
  built and opened without its source (`editable: false`): the cap is what
  `cad.part` can hand back under the assistant registry's 32,000-character
  result limit, not anything in STEP.
- **Measured** in headless Chromium, the kernel loaded: a plate with two
  holes and four rounds in 172 ms; a filleted box shelled open at the top in
  229 ms. The kernel's first load was not measured on its own.
- **Not built:** adding a part to an open model (an IFC element, or a part
  in an existing STEP assembly through the splice writer, §B2); reading a
  part back from a STEP file that isn't in this device's storage (one opened
  from GitHub, Drive or a URL: the header reader is source-agnostic, the
  read of the bytes is not); named parameters (a dimension the user changes
  without the assistant); assemblies; a preview in the chat before opening.


### The language the assistant writes (2026-12-16, first measured: #2636)

**The requirement.** An AI must be able to drop in and be productive: write a
part that builds and has the right dimensions, mostly on the first try. Three
things decide that [I]: a vocabulary the model already knows from its
training, a parts library so it never draws a gear or a thread by hand, and a
check loop (build, measure, look, fix). `cad.buildPart` has the third
(volume, box, validity back to the model); the first two are open.

**Why not OpenSCAD and BOSL2, though they have the corpus** [I]. OpenSCAD's
language describes CSG over meshes: union and difference, extrudes, hull,
minkowski, polyhedra. It has no edge fillet, shell or face. Its basic subset
could be interpreted on SMLib, but hull and minkowski have no clean exact
equivalent. BOSL2's valuable parts (gears, threads, rounded sweeps, textures)
are vertex-and-face lists computed in OpenSCAD code, so on an exact kernel
they would still be faceted bodies: the outcome SMLib was chosen to avoid.
What is worth taking from BOSL2 is its geometry and its tables (involute gear
profiles, thread forms, rounding curves, standard sizes): ported to JS they
make 2D profiles that SMLib extrudes, sweeps along a helix or revolves into
exact solids. BOSL2 is BSD-2-Clause as far as known; check before porting.

**The candidates** [I; fluency measured below for three of them]:

| Option | Exact solids | Fluency today | Parts library | Fit |
|---|---|---|---|---|
| OpenSCAD + BOSL2 | ✗ | Highest corpus | BOSL2 | A later mesh-only generator for IFC, as above |
| CadQuery / build123d (Python, OCCT) | ✔ | Highest among exact-solid languages; most text-to-CAD work uses CadQuery | cq_warehouse / bd_warehouse: fasteners, threads, gears, bearings, pipes | In the browser needs Pyodide and OCCT (~50+ MB, LGPL): a kernel change |
| build123d-shaped JS on SMLib | ✔ | Borrowed: SMLib's API already follows build123d | Ours to port | Keeps SMLib; code allows loops and patterns JSON can't |
| replicad (JS, OCCT) | ✔ | Small corpus | Few | Needs OCCT |
| KCL (Zoo) | ✔ | New language, little corpus | Small | Ties us to their engine |
| JSCAD | ✗ | Fair | Some | Mesh only |
| Our JSON part tree (built) | ✔ | Fine for simple parts; no sweep, so no thread; gears by hand (measured below) | None | Safe to evaluate without a sandbox |

**Direction, provisional; the first measurement below supports it** [I]:

- **Language:** a build123d-shaped JS subset over SMLib, run as code in the
  CAD worker with no DOM or network (`Box`, `Cylinder`, `extrude`, `revolve`,
  booleans, `fillet`/`chamfer`/`shell` with selectors, locations, loops). The
  JSON tree stays as the fallback and as a `create` op's recipe payload.
- **Parts library:** port the math, not the code. BOSL2's gear and thread
  generators and bd_warehouse's fastener and bearing tables become library
  calls (`spurGear(module, teeth, ...)`, `thread(...)`, `isoScrew('M6', 20)`)
  that produce exact solids on SMLib, named as build123d's warehouse names
  them so the model recognises them. Check each license before porting.
- **The deciding measurement (#2636):** about 20 part prompts with checked
  references, run on our JSON tree, the build123d-shaped JS and real
  build123d as the upper bound; scored on first-try validity, dimensions
  within tolerance, tries to a pass with the measurements fed back, and
  tokens. If the JS arm comes close to real build123d, SMLib stays. If it
  falls far behind, that is the evidence for OCCT and build123d, at OCCT's
  size and license cost.

**First measurement (2026-12-16)** [M: `tools/bench/cadLanguage/`, one run
per model, Sonnet and Haiku as sub-agents writing from the brief alone and
running nothing; round 2 and 3 get each failure's measurements back]. Passes
out of 20 after each try:

| Arm | Model | Try 1 | Try 2 | Try 3 | Answer size, all 20 |
|---|---|---|---|---|---|
| build123d (Python, OCCT) | Sonnet | 20 | 20 | 20 | 5.4 KB |
| build123d | Haiku | 18 | 20 | 20 | 5.0 KB |
| SMLib JS (build123d-shaped) | Sonnet | 17 | 19 | 19 | 5.0 KB |
| SMLib JS | Haiku | 18 | 18 | 19 | 6.4 KB |
| JSON part tree (`cad.buildPart`) | Sonnet | 19 | 19 | 19 | 23.3 KB |
| JSON part tree | Haiku | 17 | 17 | 19 | 14.8 KB |

What it says [M, except where marked]:

- **Simple parts don't separate the languages.** 14 of the 20 prompts
  (plates, brackets, a pillow block, a dome, a pulley) passed on the first try
  in every arm. The differences are in the gear, the thread and the spring,
  plus three slips that feedback fixed: two places that forgot solids are
  centred, in both languages' convention, and one flange.
- **The JSON tree cannot express a thread.** It has no sweep: `revolve` makes
  rings and `extrude` is straight. Sonnet said so when asked again; Haiku
  stacked 192 revolved sectors. Its gears and springs passed, but only as
  coordinates worked out by hand (a gear answer is ~5 KB of polygon points
  against ~0.9 KB of code), which is why its answers are 3 to 4 times the size.
- **The SMLib arm's thread misses start in our API, not the models.**
  SMLib's `sweep` does something build123d's doesn't: it moves the profile's
  bounding-box centre to the path start. Both models wrote the thread
  build123d's way and got a rod about 7.5 mm across instead of 8. Told only
  the measurements, neither found the cause in two more tries. The brief left this out and also said `Polygon` is
  centred, which in SMLib it isn't (now corrected in the brief, after the runs).
  Every borrowed name that behaves differently is a trap a model cannot see,
  and build123d needed no documentation at all.
- **Fed-back measurements fix most failures.** 11 failures on the first try
  became 4 by the third; the 4 left are all the thread.
- **Given a target volume, models tune the shape to it.** In round 2 a model
  turned its helical thread into revolved rings and another narrowed its gear
  teeth until the volume matched. The bench now probes the shape (material per
  half-pitch slab for helices, per tube about the axis for the gear). The
  product's check loop should do the same rather than offer the volume as a
  target [I].

What this changes [I]: the direction holds, with one rule added. The JS layer
over SMLib must **behave** like build123d wherever it uses build123d's names
(sweep placement, `Polygon` alignment, and anything else found), fixed in our
wrapper rather than explained in a prompt (#2638). The parts library is what removes
the thread and gear prompts, the only ones that separated the arms here.
Kernel choice: on these 20 parts SMLib built everything build123d built once
the sweep is understood, so nothing here argues for OCCT. Limits: one sample
per model, two models, our own prompts and briefs, and writers that could not
run their code; the product's loop can. A rerun with the corrected brief, and
with the wrapper fixed, is the next measurement.

## Direct modeling: editing faces (planned, 2026-12-15)

**What it is.** CAD solids are edited in one of two ways. *History-based*
(parametric) modeling replays a recipe: sketch, extrude, fillet, shell. To
change a part, you change a step and the rest re-runs. *Direct modeling*
edits the finished boundary (the B-rep) itself: pick faces, push, pull, move
or delete them, and the kernel heals the solid by extending, trimming and
re-intersecting the faces around the edit. A working definition that is
common in the field is four operations [I]:

1. **Face offset:** push or pull a face along its normal (a thicker wall, a
   taller boss); its neighbours stretch to follow.
2. **Face move/rotate:** move or turn a face or a set of faces (slide a hole,
   tilt a flange); the neighbours re-intersect around it.
3. **Change a fillet's radius without a feature tree:** recognise a blend
   face as a fillet of radius r between two walls, take it out, round the
   edge again at the new radius.
4. **Delete a set of faces:** remove a hole, a pocket, a boss, a fillet or a
   logo and close the gap with the faces around it ("defeaturing").

**Why it fits us** [I]. Every STEP file a user opens has no history: a
supplier's part is its surfaces and nothing else, so a history edit can't
apply to it and a face edit can. The op log is already history-free
(model-edit.md: `{kind, targets, payload}` over refs to an immutable
source), so a face edit is one more op kind whose targets are faces. The
assistant's requests ("make this hole 2 mm bigger", "remove the fillets on
this bracket", "make this plate 6 mm") map one-to-one onto the four
operations. And the kernel was picked for this: SMLib keeps an exact B-rep
with named faces (§"Tier 2: SMLib, not OpenSCAD"); a mesh kernel could do
none of it.

**What SMLib 0.2.3 offers**, read from its type declarations on 2026-12-15,
nothing run yet [V for the API, not for behaviour]:

| Need | SMLib | Where |
|---|---|---|
| Read a STEP body someone else wrote, in the browser | ✔ `fromStepModel(bytes, {heal})`: bodies, frames, curves, points; invalid bodies repaired | `dist/step_import.d.ts` |
| Delete faces and heal | ✔ `Part.removeFaces(faces, {partial})` for a hole, boss or pocket; `partial` leaves what the kernel can't close | `dist/shapes.d.ts`, `dist/defeature.d.ts` |
| Recognise fillets and read their radius | ✔ `ShapeList.fillets(maxRadius)`, `_Blends.isEdgeFillet`, `.radius`, corner patches | `dist/defeature.d.ts` |
| Change a fillet's radius | Composed: `removeFillets` then `fillet(edges, r)`, if the sharp edge can be found again | (spike, #2630) |
| Offset one face | ✗ `offset(distance)` is the whole part. A planar face over perpendicular walls can be composed (extrude the face and fuse, or cut) | (spike, #2630) |
| Move or rotate faces | ✗, except `draft` (tilt faces about a neutral plane) | `dist/shapes.d.ts` |
| Write the result | ✔ `toStep` (AP214) | §"As built" |

So two of the four (delete, and fillet radius by composition) look
reachable on SMLib today, and offset and move are not, except for simple
cases. OCCT, the other kernel in the comparison above, has per-face offset
and a defeaturing API [I; not read for this section]. The spike (#2630) runs
all four on real parts on both, and asks ClassCAD whether the C++ kernel's
local operations can be exposed. The owner then chooses between SMLib
alone, SMLib plus OCCT for local operations, or waiting for ClassCAD.

**Face refs** (#2631). Refs stop at the element today: `g<GlobalId>` for
IFC, `o<occurrence path>` for STEP (model-edit.md §5.1), and conway's STEP
geometry carries no face tag per triangle (none found at conway `20a575f`),
so a pick names a whole part [V]. A face edit needs `o<path>/f<id>`, where
`<id>` is the source `ADVANCED_FACE` record: the source never changes, so
the id is stable across loads. conway tags triangle ranges with their face,
the viewer gets a face-pick mode, and the assistant and `#sel:` take face
refs. Faces an edit creates get their identity from the kernel's named
faces; whether an SMLib face can be matched back to its source record is
one of the spike's questions, and without it a picked face can't reach the
kernel.

**How an edit runs** [I]. The op is `{kind: 'faceOffset' | 'faceMove' |
'filletRadius' | 'deleteFaces', targets: [face refs], payload}`. Applying
it reads the part's body from the source into the kernel (in the CAD
worker), runs the operation, and replaces the part's shape with the result:
in the viewer as new geometry for that element, and on save through the
splice writer's copy-on-write of the shape records (§B2). The source file
is never changed; the op log replays from it as every other edit does. A
kernel refusal is a refusal with the kernel's reason, as `cad.buildPart`
reports one.

**IFC** [I]. IFC walls, slabs and members are mostly extrusions, rarely
B-rep. There, a face edit is translated to a parameter edit where the shape
allows it: pulling an extruded slab's top face changes its depth, moving a
side face changes the profile. A shape that can't be translated (a mesh,
a boolean result) is refused with the reason. One verb, one op in both
formats, as §B2 asks.

**Order** [I]. (1) Face refs and face picking (#2631), which every edit
needs and which doesn't wait on the kernel question. (2) Face offset, the
simplest, in both formats (STEP through the kernel, IFC as a depth or
profile change) and the assistant's first face verb. (3) Delete faces, the
most useful for imported parts. (4) Move/rotate. (5) Fillet radius last; it
rests on fillet recognition. The spike (#2630) may reorder 2–4 by what the
kernel actually does.

## Part A: CADAM

### A1. License [V]

- CADAM is **GPL-3.0** (`CADAM/LICENSE`, `CADAM/README.md` §License).
- The bundled OpenSCAD WASM (OpenSCAD `2025.03.25.wasm24456`, git `ce5039f8a`)
  is GPL-2.0-or-later, shipped unmodified
  (`CADAM/src/vendor/openscad-wasm/SOURCE-OFFER.txt`).
- Bundled libraries `CADAM/public/libraries/{BOSL,BOSL2,MCAD}.zip`: BOSL and
  BOSL2 are BSD-2, MCAD LGPL-2.1 [I, upstream knowledge].
- Parts derive from `openscad-web-gui` (GPLv3) (`CADAM/README.md`,
  `CADAM/src/worker/openSCAD.ts:18-19`).
- Share is AGPL-3.0 (`package.json:5`, `LICENSE`).

What that allows [I; a license reading, not legal advice]:

- **Embedding or forking** is permitted: GPLv3 §13 and AGPLv3 §13 allow the
  combination, and Share already carries the AGPL network obligation. The
  catch is that third-party GPL code would block any future relicensing (dual
  license, CLA) of the files it touches. Taking only the upstream OpenSCAD WASM
  (GPL-2-or-later, so AGPL-compatible through "or later") and writing our own
  glue avoids that.
- **Calling it as a service** has no license constraint, but there is no
  public API (A3).

### A2. Representation [V]

- **The LLM emits complete OpenSCAD source** through the
  `build_parametric_model` tool, schema `{title, version, code}`, where `code`
  is "complete raw OpenSCAD code, no markdown" (`CADAM/shared/chatAi.ts:19-23,
  42-48`; prompt `CADAM/src/server/aiChat.ts:173-329`).
- **No B-rep and no STEP.** OpenSCAD is a CSG/mesh kernel, run with
  `--backend=manifold` (`CADAM/src/worker/openSCAD.ts:233-246`). Outputs:
  STL (`openSCAD.ts:22-25, 179-186`), OFF with per-face RGBA to recover
  `color()` (`openSCAD.ts:218-245`, parser `CADAM/src/utils/offParser.ts`), SVG
  for 2D (`openSCAD.ts:250-275`) and DXF. A GLB is built client-side with
  three's GLTFExporter (`CADAM/src/components/viewer/DownloadMenu.tsx:572-668`).
- **No part or semantic identity** beyond per-face colour: STL and OFF are one
  merged mesh [V by format; that lazy-union never splits it per object is I].
- A second, "creative" mode generates meshes server-side through fal.ai and
  image models (`CADAM/src/server/mesh.ts`, `imageGen.ts`; `create_mesh` tool
  `CADAM/shared/chatAi.ts:55-60`). Out of scope: server-side, non-parametric,
  costly.

### A3. Runtime and data sovereignty [V]

**Client:** the compile runs in a Web Worker (`CADAM/src/worker/openSCAD.ts`,
`worker.ts`, `src/hooks/useOpenSCAD.ts`). The WASM is 9.6 MB, BOSL2 0.8 MB
zipped. Parameter sliders re-run the compile locally with no LLM call: a regex
rewrites the top-level assignment (`CADAM/src/views/EditorView.tsx:555+`,
`updateParameter` in `CADAM/src/lib/utils.ts:107`) and the worker passes
`-Dname=value` (`openSCAD.ts:164-178`).

**Server** (TanStack Start routes plus Supabase):

- LLM calls go through `CADAM/src/routes/api/parametric-chat.ts` →
  `handleAiChatRequest` (`aiChat.ts:1052+`). Auth is required (401 without a
  Supabase user, `aiChat.ts:1060-1072`) and billing is checked first (402
  without tokens, `aiChat.ts:1095-1123`, `CADAM/src/server/billingClient.ts`).
- The conversation lives in Supabase Postgres; the server rebuilds context from
  the DB, never from the client body (`aiChat.ts:342-360`).
- Every build's preview PNG and 7-view inspection sheet go to Supabase Storage
  (`CADAM/src/components/chat/ChatSession.tsx:462-511`), and the server attaches
  the sheet to the next LLM turn (`aiChat.ts:994-1033`). User-attached meshes
  are uploaded too (`CADAM/src/components/TextAreaChat.tsx:830-840`).

**Sovereignty** [I]: the README's "runs entirely in your browser" is true of
the compile only. In Share, text→new-part creation sends only the prompt and
the generated part, which roadmap §7.2 allows ("conversation plus tool
results"). Any inspection render that includes the user's surrounding model is
model-derived data and goes through the "what the AI can see" boundary. The
default is to render the created element in isolation.

### A4. LLM plumbing [V]

- Vercel AI SDK v6 with Anthropic, Google and OpenRouter providers
  (`CADAM/package.json`; router `aiChat.ts:391-397`), behind a model picker
  (`aiChat.ts:66-159`).
- **Self-review loop.** Two tools, `build_parametric_model` and `answer_user`.
  After each build the browser compiles and returns a 7-view sheet, and the
  model must inspect it and rebuild until satisfied: up to 60 steps
  (`aiChat.ts:1369`), with the build tool forced on step 0 where the provider
  allows it (`aiChat.ts:1310-1367`).
- **The tool runs client-side.** The server tool has no `execute`; the client's
  `onToolCall` compiles, renders and uploads the views, persists the tool part,
  then calls `addToolOutput`, which resubmits
  (`CADAM/src/components/chat/ChatSession.tsx:225-560`).
- **Edits.** "Make the hole bigger" by prompt regenerates the whole script (the
  contract is complete OpenSCAD, not a diff). By slider, there is no LLM call.
- **Parameters.** The prompt requires top-of-file variables with OpenSCAD
  Customizer annotations (`name = 10; // [min:step:max]`, enums,
  `/* [Group] */`, a `*_color` suffix) (`aiChat.ts:252-274`). A regex parser
  derives the UI from the code (`CADAM/shared/parseParameters.ts:1-80`), with a
  TODO to replace it with an AST parser. The original code is stashed on the
  first parameter edit so defaults stay stable (`CADAM/shared/chatAi.ts:119-134`).

### A5. Architecture and health [V]

- React 19, TanStack, Vite, Tailwind/shadcn, three r160 via R3F, Supabase,
  PostHog, Sentry. About 42k lines of TS/TSX; the core is small (`aiChat.ts`
  1752, `mesh.ts` 1638, `openSCAD.ts` 503, `parseParameters.ts` 286).
- **Declining activity:** 309 commits since 2025-11-06; monthly 124 (Apr-26),
  44, 38, 18, 9, 2 (Sep). About 80% of commits are by one author. Backed by
  Adam AI Labs, Inc., which hosts it as adam.new.
- **Thin testing:** four `node:test` files, no `test` script, no CI;
  pre-commit is `tsc -b` plus lint-staged. The OpenSCAD compile and the
  parameter parser are untested.
- Comments are careful; helpers are duplicated (`updateParameter` in
  `src/lib/utils.ts:107` and `src/utils/parameterUtils.ts:231`); Supabase and
  billing are coupled throughout. **Reusable without the app:** the OFF parser,
  the parameter parser, the worker wrapper and the prompt.

### A6. Mapping onto the op log [I]

**`create`: the payload is the recipe, not the mesh.**

```
{id, kind: 'create', layer: 'document', ref: 'g<GlobalId>',
 payload: {generator: 'openscad', engineVersion: '2025.03.25',
           code, params: {name: value, ...},
           ifcClass: 'IfcBuildingElementProxy' | ..., name, psets,
           placement: {parentRef, matrix}}}
```

- **Apply:** compile in a worker → OFF → `BufferGeometry` (per-vertex colour,
  or one geometry per colour group) → `addGeometry` + `addInstance`. That needs
  model-edit.md L0: post-load `addGeometry`, growable side tables, reused ids.
  The opaque/transparent split applies when `color()` uses alpha.
- **Replay** re-runs OpenSCAD, which takes seconds for complex parts. Cache the
  derived mesh in OPFS keyed by `hash(engineVersion, code, params)`; the log
  holds code text, never mesh bytes. That fits L3's rule that an edited model
  never writes under its source's key.
- **Determinism.** Pin the WASM version in the payload. A different OpenSCAD
  build can tessellate differently, so a version bump invalidates the mesh
  cache; it must not change the document.

**`setProperty` on params.** `{ref, payload: {path: 'params.wall_thickness',
value: 3}}` re-runs the compile, and the backend derives the matching
`setGeometry`. Log only the `setProperty`, so undo is one step. "Make the hole
bigger" in chat becomes a `setProperty` when the parameter exists (no codegen)
or a `setGeometry {payload: {code}}` when the script has to change. The agent
should prefer the parameter route; CADAM's prompt contract (every dimension a
named top-level parameter) usually makes it available.

**IFC semantics.** OpenSCAD carries none, so class, name and psets come from
the `create-310` tool call. Default class `IfcBuildingElementProxy`, with the
agent choosing a better one when it is obvious (IfcFurniture, IfcMember, …).
Stamp a `Bldrs_Generator` pset (`generator`, `engineVersion`, code hash,
params) for provenance on export. One script per IFC element; a grouping
`IfcElementAssembly` can come later.

### A7. Integration options, ranked [I]

| Rank | Option | Cost | Value |
|---|---|---|---|
| 1 | **Embed upstream OpenSCAD WASM with our own prompting; borrow CADAM's ideas** | Medium: ~1–2k lines in Share (worker, OFF→geometry, parameter parser, apply backend, `create-310` tool, mesh cache) plus a lazy 9.6 MB WASM and ~1 MB of libraries behind the flag | High: parametric, editable, client-side, native to the op log. The agent writes a DSL that runs in a DOM-less worker, so "the agent writes ops, never scene code" holds. |
| 2 | **Tier 1 extrusions, no engine** | Low; largely model-edit.md L2 | Medium for BIM-ish creation (walls, slabs, columns); low for mechanical parts. The best fit to IFC and to a future Conway writer. Ship first. |
| 3 | Iframe app over WidgetApi/postMessage | Looks low, is medium-high | Low (below) |
| 4 | Call it as a service | — | Negative: no public API; endpoints need Supabase auth and billing (`aiChat.ts:1060-1123`); routes the conversation through a third party, against §7.2 and `assist-t300` |

Ideas worth borrowing for rank 1: the Customizer-annotation parameter
contract, the multi-view self-inspection loop, the forced first tool call, and
the BOSL2 guidance for threads and sweeps. Take the WASM from upstream
openscad-wasm or openscad-playground rather than from CADAM.

**Why rank 3 doesn't hold today** [V]: `src/WidgetApi/` is the Matrix-widget
API for *Share embedded in a host* (`src/WidgetApi/WidgetApi.js:14-19`), not a
host for apps. The AppsDrawer channel answers only `getLoadedFile` and
`getSelectedElements`, with no write messages
(`src/Components/Apps/AppsMessagesHandler.js:36-46`), and the iframe has no
`sandbox` attribute (`src/Components/Apps/AppIFrame.jsx:49-54`). CADAM has no
postMessage API, so it would have to be forked anyway, and the user would get
a second login, billing system and chat.


## Part B: Conway write path

### B1. What exists [V]

- **No IFC/STEP writer.** Outside generated code, serializers are the index
  sidecar (`conway/src/index.ts:96-98`) and CLI geometry dumps
  (`conway/src/AP214E3_2010/ap214_command_line_main.ts:319-326`).
- **The web-ifc compat write APIs are logged no-ops:** `CreateModel` returns 0
  (`conway/src/compat/web-ifc/ifc_api.ts:640-644`), `ExportFileAsIFC` returns a
  1-byte array (`:651-655`), `WriteLine` (`:826-828`), and
  `CreateIfcGuidToExpressIdMapping` is commented out (`:1648-1671`). Mirrored in
  `ifc_api_proxy_ifc.ts` and `ifc_api_proxy_ap214.ts`.
- **Entities are read-only, lazy views over the source buffer**: generated
  getters, no setters (`conway/src/ifc/ifc4_gen/IfcRoot.gen.ts:20-50`;
  `conway/src/step/step_entity_base.ts:265-490`).
- **Hooks a writer can build on:**
  - each record's exact source byte span: `recordAddress` / `recordLength`
    (`conway/src/step/step_model_base.ts:800-814`);
  - `maxIndexedExpressID` (`step_model_base.ts:312`), for allocating new ids;
  - per-field byte offsets through the vtable (`getOffsetAndEndCursor`,
    `step_entity_base.ts:1197-1228`), which allow attribute-level splicing
    without re-encoding the record;
  - schema reflection (`fields` / `orderedFields`, `step_entity_base.ts:162-210`);
  - ordered attribute arrays via the IFC4 DTOs' `ToTape()` / `FromTape()`
    (`conway/src/compat/web-ifc/ifc2x4_helper.ts`, e.g. 7711-7760). The missing
    half is a tape → STEP-text encoder;
  - `parseDataToModel(buffer)` (`conway/src/ifc/ifc_step_parser.ts:67`), which
    can parse and mesh a small generated IFC snippet with the existing pipeline.
- **The design already exists:** `conway/design/new/streaming-federated-loader.md`
  §"Toward editing: product-level CRUD" (lines 1346-1382). The unit of edit is
  the product; edits are an overlay (tombstones plus an append journal with
  express ids from a reserved range) over immutable source bytes; writing back
  is append-friendly and unmodified regions round-trip byte-exact. Decisions
  that would preclude the overlay "are bugs against this doc" (`:1388-1392`).
  This is the same shape as model-edit.md §1.

**Side finding** [V/I]: `src/Infrastructure/IfcCustomViewSettings.js:30-41`
calls `api.CreateIfcGuidToExpressIdMapping` and then reads
`api.ifcGuidMap.get(modelID)`. Under the Conway shim that mapping is not
implemented, so GlobalId-keyed view settings (e.g. through the WidgetApi
`ChangeViewSettings` handler) likely throw. Not traced at runtime. (Moot
since open-t200 slice V, #2318, deleted the file; the handler now answers
success and applies nothing.)

### B2. The writer plan: one edit model for IFC and STEP [I]

*Rewritten 2026-12-11. The earlier plan put IFC first and left STEP
(AP214) as a deferred last slice. The owner asked for both formats to be
planned together, for two reasons: so the code is shared rather than
copied, and so that users and developers have one model of what an edit
does, whatever the file is. The writer itself, the value encoder and
slices 1 and 2 below were built under the earlier plan; they fit this one
unchanged.*

**The writer.** A record-level splice writer, conway-side, TypeScript only.
`writeStep(model, overlay)` copies the header and every untouched record
verbatim by its byte span, substitutes replaced records, drops tombstoned ones
and appends new records before `ENDSEC;`. It writes to a chunked sink (OPFS),
so PSB-class files never need a second full copy in memory. It needs a STEP
value encoder: strings (including `\X2\…\X0\` escaping, the inverse of
`step_string_parser.ts`), reals (always with a `.`), `.ENUM.`, `#ref`, `$`, `*`,
typed selects like `IFCLABEL('x')`, and lists. None of that is IFC's: it is
ISO 10303-21, and the same writer edits an AP214 file.

#### Why one model

Share shows an IFC building and a STEP assembly in one viewer, with one
Edit menu, one assistant and one undo. If Move, Delete or Duplicate meant
different things in the two, a user could not predict an edit without
knowing the file format, and the assistant would need two sets of rules.
The two formats are closer than they look. Both take their geometry and
placements from ISO 10303-42, both place one shape many times, both share
records between elements. So the plan starts from what an edit means to the
person making it, and treats each format's records as one way to write
that down.

#### What a user can count on

| | IFC | STEP (AP214) |
|---|---|---|
| **What you select and edit** | an element (an `IfcProduct`) | a part or sub-assembly *as placed*: one occurrence in the assembly tree |
| **How an edit names it** | `g<GlobalId>`, portable across re-exports | `o<occurrence path>`, valid only over the same file (model-edit.md §5.2) |
| **Rename** | `Name`, `Description`, `ObjectType`, `Tag` | the product's name and description |
| **Property values** | pset values | none yet; the file's own properties are read-only |
| **Move** | the element moves, and its openings with it | the occurrence moves, and everything placed under it |
| **Duplicate** | a new element using the same shape | another occurrence of the same part |
| **Delete** | the element and its openings | the occurrence and everything under it |
| **Create** | a new element in a storey | a new part placed in an assembly |
| **Save** | an IFC file: the source with the log applied | a STEP file, the same way |

The rules behind those rows are the same for both formats:

1. **What you selected is what changes.** An edit acts on the selection and
   on whatever is drawn as part of it: an IFC element's holes, a STEP
   sub-assembly's parts. Separate elements stay where they are unless the
   selection includes them. A storey or an assembly chosen in the tree
   selects what is under it, so a move of it moves all of that. On screen
   this is already true (model-edit.md §6c); the writer makes the saved file
   match the screen. It also picks the smallest change that does: one
   transform on a sub-assembly occurrence, rather than one per part.
2. **An edit never reaches siblings by accident.** Both formats share
   records between elements: a placement, a property set, a part or
   sub-assembly used in many places. An edit to one use copies the shared
   record first (copy-on-write), so the other uses keep what they had. The
   IFC editors already do this for psets and placements. In STEP it means
   that moving one nut inside a sub-assembly used four times gives that
   copy of the sub-assembly its own definition, and the other three keep
   theirs. Editing *every* use of a shared part or type at once is a
   separate, explicit action that shows how many uses it reaches. It is
   proposed here for both formats at once and not built yet (model-edit.md
   §9 "STEP shared-part edits" asked this; the owner decides).
3. **Moves are rigid.** Rotation and translation only, in both formats. A
   scale or a mirror is refused, because both formats place by axis
   placements, which cannot carry one.
4. **A new element goes where the selection is.** In the selected element's
   container: its storey in IFC, its assembly in STEP. With nothing
   selected, the model's first storey, or the root assembly.
5. **A refusal changes nothing, and says why.** Every editor checks an edit
   completely before it writes anything (a grid placement, a cycle, an
   ambiguous property set). The message names what blocked it.
6. **A saved file is the source plus the log, in the source's format.** An
   IFC model saves as IFC, and a STEP model as STEP. Records the log did not
   touch are copied byte for byte. Converting one format to the other is not
   offered.

Two things differ, and the UI says so instead of hiding it:

- **Identity.** A STEP occurrence has no GUID, so a STEP model's saved log
  replays only over the same file. A re-exported base drops those edits
  and reports each one (model-edit.md §5.2, §6f).
- **What a property is.** IFC carries property sets; AP214 has names and
  descriptions, and what conway reads of the rest is read-only.

#### What a developer can count on

- **One op vocabulary.** `setProperty`, `transform`, `duplicate`,
  `delete`, `create`, with the same payload in both formats. A `create`
  payload is a generator's recipe (Tier 1 `extrusion`, Tier 2 SMLib's part
  tree), never a format's records. The format is chosen when the log is
  written out, not when the op is made.
- **One backend in Share.** `EditBackend` acts on elements. An IFC element
  is a parent id; a STEP element is an occurrence path (model-edit.md
  §6c, "What is left of L2"). The resolver, the precondition table, undo
  and the saved log do not branch on format.
- **One editor shape in conway, per format.** Each format has an editor
  over the same `StepEditOverlay`, with the same verbs as the ops (set
  attributes, transform, duplicate, remove, create). Each returns what it
  did, including what moved along (`followers`), and throws
  `StepSpliceError` before writing anything when it refuses. The edit-log
  export picks the editor by the model's schema and replays the log
  through it.
- **One shared layer under them** (`conway/src/step/writing/`), which
  holds everything that is the same in both formats:
  - the writer, the encoder, and the overlay;
  - `StepEditRecords`, record access through the overlay;
  - `step_axis_placement.ts`: Part 42 axis placements (the axes, the
    first_proj_axis default, rigid moves), read and written from a schema
    given as data;
  - next, a generic copy-on-write step ("clone this record for one of its
    referrers, repoint that one"), which pset, placement and STEP
    sub-assembly copies are all instances of.

  A per-format module holds only what really differs. The rule from CLAUDE.md
  ("IFC and STEP converge") applies here: a difference that stays is data,
  with its reason beside it.
- **One frame.** Op matrices are in the batch frame for both formats. The
  export converts them to the file's own frame through the same
  coordination offsets. Deciding the frame of a saved matrix
  (model-edit.md §6c) settles it for both.

#### What stays different, as data

| | IFC | AP214 |
|---|---|---|
| Axis placement records | `IFCAXIS2PLACEMENT3D(loc,axis,ref)` | `AXIS2_PLACEMENT_3D('',loc,axis,ref)`: the same entity with a name |
| What places an element | an `IfcLocalPlacement` chain from the element | an `item_defined_transformation` between two axis placements, on the occurrence's `next_assembly_usage_occurrence` (through its context-dependent shape representation) |
| What moves along | openings (`IfcRelVoidsElement`) | the occurrence's sub-tree, which is relative to it, so nothing more is written |
| Containment for a new element | `IfcRelContainedInSpatialStructure` to a storey | a new `next_assembly_usage_occurrence` in an assembly |
| Shape of a new element | Tier 1: `IfcExtrudedAreaSolid`. Tier 2: `IfcAdvancedBrep` from SMLib's B-rep (IFC4+; to verify), else a tessellation | SMLib's B-rep records, spliced in (Tier 1 extrusions are built through SMLib too) |
| Identity of a new element | a minted GlobalId (§B3) | the new occurrence's path, minted at write |

#### Slices, in order

Each verb is built for both formats before the next verb starts, so no
verb ships that works on one format and not the other.

| # | Slice | IFC | STEP | Status |
|---|---|---|---|---|
| 0 | Writer, encoder, overlay | yes | yes | done (conway#861) |
| 1 | Rename and property values: `setStepAttributes`; pset copy-on-write | yes | rename only (`setStepAttributes`) | done (conway#861, conway#862) |
| 2 | Move: `IfcPlacementEditor` | yes | no | done (conway#864) |
| 2a | The shared layer: records and axis placements | yes | yes | done (conway#865) |
| 3 | **Move for STEP**: an occurrence editor that rewrites the occurrence's transform (copy-on-write) and copies a shared sub-assembly the path runs through. In Share, the `o` lookup and occurrence-keyed elements, so STEP models get the Edit menu | | yes | conway#869, Share (below) |
| 4 | **Delete and duplicate**, both formats. IFC: a tombstone plus a rewrite of the containing rel lists; a new product sharing the representation. STEP: remove the occurrence and its transform records; a new occurrence of the same definition | yes | yes | |
| 5 | **Create**, both formats, from one payload. IFC: the product closure (class and GlobalId, `IfcLocalPlacement`, `IfcProductDefinitionShape` → `IfcShapeRepresentation` in the model's `Body` subcontext, `IfcExtrudedAreaSolid` → a profile, `IfcRelContainedInSpatialStructure`; `OwnerHistory` reused in IFC2x3, optional in IFC4+). STEP: SMLib's DATA records renumbered into the overlay, plus the part's product closure and an occurrence in the chosen assembly | yes | yes | |
| 6 | **Save the edited model**: the edit-log export in Share, replaying the log through the format's editor. Settles the frame decision | yes | yes | |
| 7 | **Tier 2 parts into IFC**: `IfcAdvancedBrep` from SMLib's B-rep if conway's reader and other tools take it, else `IfcTriangulatedFaceSet` (IFC4+) / `IfcFacetedBrep` (IFC2x3) | yes | (slice 5) | |
| — | Later, both formats: "every use" edits of shared parts and types; STEP properties; meshes from scene-graph formats | | | |

Before slice 6, a new element is shown by meshing it in Share, as the
Tier 1 generator already does. Slice 5 can also check its records by
writing the new element's closure into a small standalone file and running
it through conway's parser and extraction. That proves on every create that
the records the writer would save actually render, which makes it the test
oracle for both formats.

#### As built

**Slice 1 (2026-12).** In conway under `src/step/writing/` and
`src/ifc/` (conway#861 and conway#862); the writer, encoder
and overlay are as above. `setStepAttributes` sets named attributes and copies
the others as their source bytes. `IfcPropertyEditor#setProperty(object, pset,
property, value)` sets an `IfcPropertySingleValue` as one object reads it and
copies on write whatever else reads it: a property another pset holds, a pset
shared through the object's rel (new pset and rel, the object taken out of
the old rel's list) or through other rels or a type object (new pset, the
object's rel repointed). Readers include `IfcTypeObject.HasPropertySets`,
`IfcComplexProperty` and `IfcExtendedProperties`, and IFC4's
`IFCPROPERTYSETDEFINITIONSET` members. Ambiguous shapes are refused before
anything is written: two psets of one name, one pset through two rels, a
property of another kind. GlobalIds are minted by `ifc_global_id.ts` (§B3). The round-trip
tests re-parse what was written and check what every object reads, not just
the edited one. Writing the round trip also fixed three bugs in conway's
STEP string reader (`''`, `\\`, and multi-character `\X2\` runs), which
changes some property strings Share shows. Share does not call the writer
yet: that is slice 6. Two things found on
the way: the generated reflection lists inverse attributes as positional
fields, so anything that maps attribute names to argument positions must
drop them (conway's `reflectedFields` does); and an appended record is
written in append order, not id order.

**Slice 2 (2026-12)** is conway#864's `IfcPlacementEditor`.
`transformPlacement(product, delta)` takes a rigid world-frame delta, the
shape of the `transform` op. `setPlacement(product, {location, axis,
refDirection})` sets the placement relative to the unchanged
PlacementRelTo. The other rules:

- **No source placement record is edited.** The element gets its own
  IfcLocalPlacement chain, and a later move rewrites that chain in place.
  It does so only while every product using the chain moves in the same
  edit.
- **Openings that void the element follow it; nothing else does.** The
  viewer draws the element with its holes cut, so the openings must move
  with it. A filling, an aggregate's parts and other dependants stay put,
  as they do on screen (model-edit.md §6c). An opening placed relative
  to the element's old placement is re-related to its new one. Any other
  opening is moved by the same delta.
- **Under a 2D parent the placement stays 2D** (IFC's
  `IfcCorrectLocalPlacement`), and a move out of that plane is refused.
- **Defaults follow `IfcFirstProjAxis`.**
- **Refused before writing:** grid placements, placement cycles and
  non-rigid deltas.

Values are in the model's length unit and IFC's frame (Z up). Share's
scene frame, and so the frame decision for a persisted matrix
(model-edit.md, "the frame of a persisted matrix"), sits between the op
and this call. The tests check every product's absolute placement after
a write, against hand-derived values and against conway's own geometry
extraction.

**Slice 2a (2026-12), conway#865.** What the IFC editors stood on was moved
out of `src/ifc/` into `src/step/writing/`, where it serves both formats:

- `StepEditRecords`: overlay-aware record access over any STEP model.
- `step_axis_placement.ts`: the Part 42 math and axis-placement read,
  append and rewrite, driven by an `AxisPlacementSchema` (type IDs, entity
  names, attribute layout with defaults). IFC's schema and AP214's (whose
  records carry a mandatory name, written `''`) are data files beside
  each schema's code.

The IFC editors run on it unchanged, and their tests pass as before. The
new tests run every operation over an IFC file and an AP214 file holding
the same placements. Each reads the result back through that schema's
own parser and typed entities. One test applies the same move in both
formats and gets the same transform.

**Slice 3 (2026-12).** In conway (conway#869), `AP214OccurrenceEditor`
moves an occurrence, named by its NAUO path, by a rigid delta in the
top-level product's frame. It copies, top down, every sub-assembly on the
path that is used more than once, so the other uses keep their parts where
they were. It removes a relationship nothing holds any more, which the
reader would otherwise draw as a plain binding. It refuses a placement it
cannot rewrite exactly, including one between representations in different
length units, which the reader scales. conway's `streaming-federated-loader.md`
"As built (AP214 move)" has the record-level rules.

In Share, a STEP element is an occurrence (model-edit.md §6c, "STEP: an
element is an occurrence"). The batched backend keys rows by occurrence
path and mints an element id per occurrence named. The resolver answers
`o` refs. The Edit menu and the assistant's write tools name a STEP
selection by its occurrences. So delete, duplicate and move act on the one
use selected, never every use of its part: the copy-on-write rule of
"What a user can count on", applied to the scene now and to the file at
slice 6. A saved log that names an occurrence is bound to the hash of the
source's bytes and is not replayed over other bytes (model-edit.md §5.2,
"As built"). Share does not call the STEP editor yet: saving the edited
file is slice 6, as for IFC.

### B3. GlobalId minting [I; the format is IFC-spec]

- A GlobalId is a 128-bit GUID compressed to 22 characters in `0-9A-Za-z_$`:
  the first character carries 2 bits, the rest 6 each.
- **Mint when the op is created** (`crypto.getRandomValues` or `randomUUID`,
  then compress; about 40 lines) and store it in the `create` op as the
  element's ref, so replay is deterministic and later ops resolve. Don't mint
  at replay or at export.
- A deterministic UUIDv5 over (source content key, op id) would also work, but
  ties identity to op ids, which breaks when a log is rebased or merged.
- Created elements use the `g<GlobalId>` ref kind, and so do source IFC
  elements: an expressID is reassigned by any re-export of the base model, so
  it is only a per-load resolution cache (#1916 thread; model-edit.md §5).
- Express ids for created records are allocated at export from
  `maxIndexedExpressID + 1` and never persisted.

### B4. Size [I]

The estimate made for the IFC-first plan (2026-10), with its slices renamed
to the §B2 numbering:

| Piece | Lines, incl. tests |
|---|---|
| STEP value encoder | 250–400 |
| Splice writer, streaming sink, overlay model (tombstone / replace / append) | 300–500 |
| GlobalId mint/compress, express-id allocator | 80–120 |
| Slice 1: attribute splice, pset copy-on-write | 250–400 |
| Slice 2: placement copy-on-write | 150–250 |
| Slice 5, IFC: extruded-product templates (IFC2x3 + IFC4) | 300–500 |
| Round-trip harness (write → `parseDataToModel` → compare) | 200–300 |
| **Total** | **~1.5–2.5k** |

Slice 7 adds about 300 lines. The STEP half of slices 3–5 and the IFC half
of slice 4 are not estimated yet. Slice 2 came in at about 1,000 lines of
code and 500 of tests, several times its row: copy-on-write of shared
placements, openings and 2D parents took most of it. The risk is not volume but **referential
correctness**: shared psets, placements and sub-assemblies, inverse
relationships, and IFC2x3 versus IFC4 templates. The round-trip harness is
where that gets paid down.


## Risks

1. **model-edit.md L0 is a hard prerequisite** for both tiers (post-load
   `addGeometry`, growable side tables, reused ids). It lands with #1915.
2. **Replay latency** for OpenSCAD elements (seconds for complex scripts, more
   for BOSL2 threads). Needs the derived-mesh cache and a pinned WASM version.
3. **Bundle weight:** 9.6 MB WASM plus ~1 MB of libraries, lazy-loaded behind
   the flag.
4. **Semantic poverty** of OpenSCAD output: one merged mesh, no parts, class
   and psets entirely from the agent, mesh-only IFC export. Tier 1 extrusions
   are the semantically honest path.
5. **Sovereignty leak through the inspection loop.** Renders default to the
   created element in isolation; anything showing the user's model surfaces in
   "what the AI can see".
6. **Writer correctness on shared records.** A naive in-place patch silently
   edits many elements; copy-on-write and per-schema templates are required.
7. **CADAM's upstream momentum is falling** (2 commits in Sep-26, one dominant
   author): another reason to borrow rather than depend.


## Not verified

Inferred, not checked in source: the ranking, the two-tier recommendation and
the payload shapes; every line and time estimate; the license-compatibility
conclusions; that lazy-union never yields per-part STL/OFF; the bundled
libraries' licenses; that `IfcCustomViewSettings` throws under Conway; and
replay latency (compile times were not measured).
