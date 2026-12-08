# Normalized load-log format

Owner: loading UX (conway [#301](https://github.com/bldrs-ai/conway/issues/301) follow-up).
Status: living doc — v1 shipped with Share PR #1593 + conway PR #377 follow-ups.

One text rendition of a model load, shared across every surface that can
show it:

- the **conway CLI** (stderr; animated on a TTY, plain lines when piped),
- the **browser console** (mirrored line-for-line by `loader/loadProgress.js`),
- Share's **snackbar expando** (`AlertDialogAndSnackbar`, the main bottom-
  center alert — live during load, a toggle reveals the accumulated lines),
- Share's **post-load report dialog** (`LoadReportControl`, the "i" next to
  the "?", copy-to-clipboard).

### End-of-load grace period + hand-off animation

When a load settles, the snackbar doesn't vanish — it hands off to the "i"
report control with a short grace period, driven by the store's `loadResult`
(`{status, summaryLine}`, set by `loadProgress.js#LoadReporter#end`):

- **Success** shows a terse `Loaded <name>` (just the outcome + model name —
  the timing/heap Total and diagnostics stay one expand, or the "i" report,
  away) with an **OK** action for ~5s (`GRACE_MS`), then the **whole snackbar
  collapses into an icon-sized circle layered over the "i" control and fades
  out over ~2s** (`startDismissAnimation` / `completeDismiss`) — the icon
  behind is revealed, so it reads as the snackbar turning into the "i". The
  name is the same one the page title uses (`model.name`), falling back to the
  reporter's filename — the STEP header's `fileName` is unreliable, so it's
  not used. The animation runs *only* on this automatic dismiss; MUI's own
  Grow transition is disabled for the load view so it can't fight the fade.
  The collapse is a pure CSS transform (translate + non-uniform scale, with
  `border-radius:50%` scaling into a circle) — not `position:fixed`, which
  would resolve against the Snackbar root's `translateX(-50%)` transform and
  fly off-screen. `transform-origin:center` keeps the centre fixed under the
  scale and the translate lands it on the icon's measured centre.
- **Error** shows the failure summary (`Load failed: …`, red) with an OK
  action and **no timer and no animation** — it waits for an explicit OK,
  which clears it instantly.
- **The homepage model is quiet** (owner, 2026-11-25). `index.ifc` and
  `index.step` load on every visit, so their live line and `Loaded <name>`
  read as noise to a visitor who opened nothing: the snackbar shows no load
  view for them (`privacy/analytics.js#isHostedDemoModel`, the same check
  that keeps them out of `real_model_open`). A failed demo load still shows
  its error line, and the report stays on the "i" control either way.
- **Expanding during the grace period** cancels the auto-dismiss + its
  animation (the user is now reading); the snackbar stays until OK, and that
  OK dismiss is instant. Any manual dismiss is instant — animation is
  reserved for the unattended success case.

The **live line** doesn't reflow as the bar fills: the snackbar space-pads the
bar's inner content to its 100% width (`padLiveLine`) so the closing `]` — and
the metrics after it — hold a fixed column. This is browser display layout
only — the canonical string still comes from conway's `progress_log`; the CLI
renderer does its own terminal layout.

The snackbar **hugs its one line while collapsed** (so `Loaded <name>` doesn't
leave a wide right gap) but takes a **viewport-relative band while expanded** —
50%–80% of the viewport on desktop, edge-to-edge below `sm` — because the
report's lines (the Model line, the diagnostics summary) are long and a
hugged box renders them as a narrow clipped column. Expanding also grows
MUI's message slot (`flexGrow`), which otherwise stays content-sized and turns
the extra width into empty space on the right.

### Where a load's conditions go

A successful load's diagnostics are split by the Reported Conditions rule
(`LoadProgressReporter#captureDiagnostics`, since 2026-11):

| Condition | Sink |
| --- | --- |
| A diagnostic the engine couldn't act on (geometry it couldn't build) | Sentry `Load diagnostics: <most frequent engine diagnostic>`, warning; error when the load drew nothing although the file had geometry |
| Authoring defects: `No units defined.`, `No IfcProjects found?`, anything conway marks `DATA_DEFECT` | GA `load_diagnostics {outcome, defect, format, authoring_tool, schema, size_class}`; `defect` is `no_units`, `no_projects` or `marked`, never the text; `schema` is a known schema, an AP family or `other` |
| A model that read fine but has nothing to draw | The same GA event, `outcome: no_geometry`; an engine diagnostic it also hit still goes to Sentry, as above |
| A load with no progress event for 30 s | The UI's stall cue only |
| … still silent at 3 min | Sentry `Model load hung`, warning, once per load |
| … that then finished | GA `load_stall_recovered {phase, format, size_class}` |
| … that then failed | CadView's failure event, tagged `load.stalled: true` on that event only (never on the session scope, where it would outlive the load) |

The Sentry event is titled by the most frequent diagnostic that is not a
defect, so an engine gap behind a noisier defect still gets its own issue. An
unusable load whose only diagnostics are defects still goes to Sentry, tagged
`data_defect`. Before 2026-11 the defects and the nothing-to-draw loads were
Sentry events too (SHARE-1MV alone, 123 users in two weeks), and every 30 s
stall was a Sentry warning (SHARE-1HJ), though most such loads finished.

A user pasting any of these into a bug report produces the same text. Sentry
receives the same trail as breadcrumbs, plus the final report string in the
`load` context (hang and failure events) and the `loadDiagnostics` context
(diagnostics events), **with one line changed: the model line.** conway's
`Model: <header FILE_NAME> — <schema>, <size>, <originating system>
(<preprocessor>)` is the exporter's free text, and in the wild that has
included a full UNC path to a company file share, with its private IP and
project folder names (SHARE-1MT). Sentry's server-side scrubber left it alone.
So Sentry's copy reads `Model: (name withheld) — <schema>, <size>, <tool>`,
built from the reporter's latched fields with the tool taken from the
`authoring_tool` allowlist (`LoadProgressReporter#sentryModelLine`). `privacy/sentryRedaction.js` is Sentry's
`beforeBreadcrumb`, and rewrites three things as breadcrumbs:
- the model line's console echo;
- any console line that names a user's file through `consoleFileName`, i.e.
  `<prefix>: file "<name>" …` (the drop path's rejected-upload warning, the
  no-model-in-archive warning). These have the quoted name withheld. The
  `file ` marker keeps ordinary library warnings such as three.js's
  `THREE.Sprite: "Raycaster.camera" …` from matching;
- click breadcrumbs' `title`, `aria-label`, `alt` and `name` values, which
  carry file names in the recent-files list and the projects drawer.

The reporter's console tee runs teed text through the same redaction, because
teed warnings reach the diagnostics event's title and `messages` without
passing through `beforeBreadcrumb`. That makes the messages the report lists
under its `Warnings: N · Errors: M` line redacted as well; the console prints
the warning whole. The model line keeps the full header text in the report
dialog, the snackbar and the console: that is the user reading their own
file's header.

Three more lines differ in Sentry's copy (#2550), each a fact about the user's
model or browsing that the report shows the user and Sentry does not need:

- **Bounds**: the model's size. Sentry's copy gives only the largest side's
  power of ten, `Bounds: largest side 1e1 to 1e2 m`, which still shows a unit
  gone wrong (a millimetre file read as metres). The line is not echoed to the
  console, whose lines reach Sentry as breadcrumbs.
- **Source**: the date a cached copy was saved is left out, `Source: browser
  cache (GitHub, content unchanged)`; the console echo is that form too.
- **Listed warnings and errors**: each message is cut at the 80-character
  sample length, so the listing is the same strings as the event's
  `messages`. The report the user sees has them whole.

The JS Heap line is the same text in both: the page's heap, not the model's.
The Location line was already withheld (`Location: from IfcSite`,
model/earthFrame.js).

Canonical implementation: conway `src/core/progress_log.ts`
(`LoadLogAccumulator` + formatters), consumed by the conway CLI renderer.
Share deep-imports the same module — `@bldrs-ai/conway/src/core/progress_log`
(via conway's `./src/*` export map → `compiled/src/core/progress_log.js`,
dependency-free, no wasm) — so the CLI and the browser render byte-identical
text. (It was an interim local copy until the 1.381.1195 pin shipped the
module.)

## The report, line by line

```
Share v1.0.1132, 214 MB heap before load          ← 1. host + memory condition
Conway v1.379.1190                                ← 2. engine identity
Model: Arty_Z7.stp — AP214, 38.1 MB, SolidWorks 2021 (SwSTEP 2.0)   ← 3. model line
Download: 2.145s, +40.001234 MB heap              ← 4. completed stage (no bar)
Parsing: 3.201s, +210.512000 MB heap
Geometry [0%........56%] 41.004s, +388.250000 MB heap   ← live OR failed-at-56% stage
Total: 46.310s | vertices=… triangles=… units=m   ← 5. separate before/after
JS Heap: 214.000 → 852.000 MiB                    ← 5a. the heap, its own line
Warnings: 355 · Errors: 892                       ← 6. counts, then the messages
  892× error: CDT Exception (hemisphere: 0)
  355× warning: No basis found for brep!
Health: picking index hit its depth cap (40) in 3 trees; largest leaf 3400 triangles, tested one by one per pick  ← 7. optional
Bounds: 41.3 × 12.0 × 9.6 m                       ← 10. once the model is framed
```

1. **Host line** — Share version + used-JS-heap before the load begins
   (Chrome exposes `performance.memory`; the note is omitted elsewhere).
   The CLI's equivalent is implicit (process start).
2. **Engine line** — `Conway v<semver>` from `getConwayVersion()`. The
   old "Conway Web-Ifc Shim" phrasing is retired (the web-ifc surface is a
   compat layer inside conway that is being deprecated).
3. **Model line** — everything the STEP **header** reveals, printed as soon
   as the header parses and *not* dependent on the full file parse:
   file name, schema (IFC4 / AP214), size, originating system
   (preprocessor). Non-STEP formats print the format-independent subset:
   name, format tag, size.
4. **Stage lines** — one per stage. A stage **ends when the next begins**
   (or when the load finishes), so a stage that received only its opening
   marker still owns the real elapsed gap until the next — this is what
   makes a synchronous engine call between two string markers attribute its
   full duration/heap to the right stage. Each stage owns *only its deltas*:
   wall-clock duration and signed heap growth.
   - A **completed** stage drops the bar: `Label: 1.234s, +N MB heap`.
   - A stage frozen **before reaching 100%** (a failed/aborted determinate
     stage) keeps its bar to show how far it got: `Geometry [0%..56%] …`.
   - A **live** stage always shows its bar — determinate `[0%..56%]`
     (16 dots ≡ 100%), indeterminate `[...]`.
5. **Total line** — *not* a sum of stages: a separate before/after
   observation of wall clock. Stages can overlap, skip, or leave gaps; Total
   stays honest regardless. conway's text adds the heap, `, start → end MB
   heap`; Share takes it off (`loadProgress.js#totalWithoutHeap`) and writes
   it on the next line instead (#2550). The loader's model summary follows
   ` | ` (`vertices=… triangles=… units=…`).
   - **JS Heap** — `JS Heap: 74.132 → 277.202 MiB`: the page's used JS heap
     (Chrome's `performance.memory`) at the load's first and last progress
     events, the same two samples conway's Total printed. Three decimals,
     enough to compare loads, so it fits one line in the new shell's card.
     MiB, not MB, because the samples are `usedJSHeapSize / 2^20`; so are
     the stage lines' `MB heap` and the model line's size, which are
     conway's text and keep its label. The samples in exact bytes ride
     beside the lines as the store's `loadReportHeap` (`{startBytes,
     endBytes}`; a sample is an integer divided by a power of two, so the
     bytes come back exact), and the card's unit is a button that shows
     them (`77,733,482 → 290,666,915 B`) and back. The copied text has the
     MiB form only. No line where the browser has no `performance.memory`.
     It is not the engine's wasm heap, which a worker keeps: that is the
     Total line's `engineWasmMb=`.
6. **Warnings and errors** — one line with a count for each, `Warnings: 2 ·
   Errors: 0`, for every `console.warn`/`console.error` emitted during the
   load (this captures conway's engine warnings + CDT exceptions, which route
   through the console, and an engine worker's forwarded lines, each at its
   own level), then the distinct messages under it, most frequent first,
   indented two spaces: `  2× warning: <message>`, whole. A text logged at
   both levels is listed once per level. The listing stops at 25 messages
   with `  +N more distinct messages, all in the browser console`: engines
   emit per-entity diagnostics ("Error processing representation #NNN") that
   dedup can't collapse because each is textually distinct, and a STEP model
   producing hundreds of them buried the rest of the report in the snackbar
   expando and the copyable "i" report alike. Until #2550 that was why this
   was one line (`Warnings & errors (1247, 224 distinct): <the most frequent,
   cut at 80 characters> (×892)`), which also lumped warnings and errors.
   The new shell's card shows the counts line with the messages behind a
   Details disclosure. Nothing is lost: the console tee passes every message
   through to the real console. The counts are the page's console, not
   conway's own tally (the GA `stats_engine*` params), so they include
   three.js's and Share's own warnings during the load.
7. **Health** — optional lines after Total, each for a condition the load
   survived but that someone triaging the model wants to know about:
   - `Health: stray geometry excluded from view framing (…)` — auto-framing
     left outliers out (`LoadReporter#framingExclusion`; added post-load, since
     framing runs after the load settles).
   - `Health: picking index hit its depth cap (40) in N trees; largest leaf
     M triangles, tested one by one per pick` (`LoadReporter#bvhDepthCap`).
     three-mesh-bvh stops splitting at `maxDepth` and makes one leaf of whatever is left, so a ray reaching
     that leaf tests its triangles linearly; picks stay correct. Share builds
     BVHs with `verbose: false` (`model/bvhBuild.js`) because the
     library's console warning said only that the cap was hit, and as a
     load-time warn it became the title of the diagnostics event
     (SHARE-1MT). The line records the number the warning left out, the
     largest capped leaf, which decides whether raising `maxDepth` or
     building with the SAH strategy is worth it. Only leaves at the cap
     count: an earlier leaf of identical centroids isn't something a deeper
     cap would split. A successful load that hit the cap is counted in GA,
     once, as `bvh_depth_cap {format, trees, max_leaf}` with both counts
     bucketed (`loader/reportLoadDiagnostics.js`). It is volume-only signal,
     so GA is its only sink (AGENTS.md, "Reported Conditions"): no Sentry
     event and no field on one. Sentry's copy of the report still has the
     Health line, since that is the load log.
     A batched model (Conway-direct IFC and STEP, and their GLB cache hits)
     builds its trees after it is on screen, in idle time
     (`model/deferredBatchedBvh.js`), so its cap usually arrives after
     Total. The build reports once, when its last tree is built, through
     the callback the load handed it when it scheduled it
     (`LoadReporter#onLateDepthCap`): the line is added after Total, as the
     framing line is, or replaces the one the load wrote; GA counts it once
     the load is known to have succeeded; a cap from a load the user has
     since left is dropped by the reporter's sink, the load job, which
     writes only while its run is current. A tree built for an edit's new
     geometry later is handed no callback and is not the load's.

8. **Source line** — where the model's bytes came from
   (`loadProgress.js#sourceLine`, written through `LoadReporter#source`),
   in words that say what this load did: read a copy kept in the browser
   ("browser cache", with when that copy was saved), or download the file
   and keep a copy. It never says "OPFS" (#2508): the browser storage the
   copies live in is "browser cache" or "this browser" on every line a
   person reads, while code, comments and these docs keep the API's name.
   One line per load; a GLB cache hit, known only once the model line is
   reported (a GitHub hit before the source line, every other kind after
   its bytes are hashed), rewrites it in place with the cached GLB's size
   and date (`LoadReporter#modelInfo`), so the model line names only the
   model, its format and its size:

   | Origin | First load or miss | GLB cache hit |
   | --- | --- | --- |
   | GitHub, read from this browser's copy | `Source: browser cache; downloaded <date> (GitHub, content unchanged)` | `Source: browser cache, GLB 1.3 MB; saved <date> (GitHub content unchanged)` |
   | GitHub, downloaded | `Source: network download (GitHub); cached in this browser` | as above |
   | A local or Drive file (an upload) | `Source: browser cache; saved <date> (uploaded file)` | `Source: browser cache, GLB 1.3 MB; saved <date> (uploaded file)` |
   | A hosted model or a web link | none (the storage worker decides hit or miss and doesn't say) | `Source: browser cache, GLB 1.3 MB; saved <date>` |

   `<date>` is when the copy read was written to this browser's storage:
   its OPFS file's `lastModified`, which the browser keeps for every entry,
   so entries written before #2550 have one too (the source file's for a
   source read, the artifact's for a GLB hit). Printed in the reader's
   locale, date and time to the minute (`12/8/26, 3:04 PM` in en-US); a
   line with no date to give leaves the `; downloaded <date>` part out.
   A GitHub hit always says the content is unchanged: the artifact is keyed
   by the upstream sha the loader just read (`sourceCacheKey.js`). An
   artifact that predates the source-size stamp has no source size, so its
   model line reads `Model: Momentum.ifc — IFC (source size not recorded)`.
   Before #2550 these read `Source: cache HIT (GitHub content unchanged)`,
   `Source: network download (GitHub), cached in this browser`, `Source:
   this browser's storage (uploaded file)` and `Source: cached GLB 1.3 MB
   (…)`; before #2508 the model line carried the GLB, `Momentum.ifc — IFC,
   5.6 MB (cached GLB 1.3 MB)`, beside `Source: OPFS cache HIT (GitHub
   content unchanged)`. A cached copy found unusable adds `Source: cached
   copy was truncated — evicted, re-fetching from network` or `Source:
   cached copy was a stale Git LFS pointer — evicted, re-fetching from
   network`. The line names no file; Sentry's copy and the console echo
   leave the date out.

9. **Engine source lines** — an engine-worker load (engine-worker.md
   §5.6, §7) adds up to three lines after its stages, each a fact about how
   the engine read its source, never the file's name or path:
   - `Engine source: <buffered|windowed> (<why>)` — the source policy's
     decision as it ran (`engineModelLoad.js#sourceModeLine`,
     `engine/sourcePolicy.js`): `buffered (231.4 MB, cap 1024 MB)` over the
     sync access handle within the device's cap; `windowed (860.7 MB, over
     cap 512 MB)` above it; `buffered (231.4 MB, held by the Blob store)`
     (Firefox, Safari); `windowed (index reopen)` from a sidecar;
     `windowed (disableBufferedSource)` under the kill switch;
     `windowed (buffered open failed: RangeError)` when the whole-file
     buffer could not be allocated, and `windowed (buffered open failed:
     out of memory | engine exception | engine abort)` on the page's retry
     after a buffered open failed as a heap exhaustion does
     (engine-worker.md §5.6), preceded by `Engine retry: buffered open
     failed (<code>); retrying windowed on a fresh engine`; `buffered (…, no store to window
     over)` / `(…, disableStreamOpen)` / `(…, windowed open refused)` where
     no windowed open was possible; and `buffered (…, windowed open
     failed)` where conway's windowed open failed and the whole file was
     buffered instead. Absent from a worker bundle older than the
     policy. MB here is MiB, as on the lines below.
   - `Engine source I/O: <store> …, N reads, M MB, Ts` — only after a
     windowed open: the store it pages through (`sync access handle`, or the
     Blob store and why, e.g. `not a file in this browser's storage`) and
     its read counts (`sourceIoLine`). Until #2508 these read `OPFS sync
     access handle`, `not an OPFS file` and `OPFS lookup failed`; the
     source-mode bench (`tools/bench/sourceModes/lib.mjs#storeKindOf`)
     reads both.
   - `Engine index: …` — where the index came from (a sidecar, or the
     parse) and whether the parse saved one (`indexLine`). The size is
     followed by the sidecar's source digest, `sha256` (conway's native
     block digest, the default) or `fnv` (the per-byte loop: sidecars saved
     before it, or under `?feature=disableNativeSourceHash`; Share#2092). A
     reopen reports the digest the sidecar was saved with, not the current
     flag's.

10. **Bounds line** — `Bounds: 41.3 × 12.0 × 9.6 m`: the model's
    axis-aligned size, width × depth × height, i.e. its x, z and y extents,
    y being the viewer's up axis (`loadProgress.js#boundsLines`, written by
    `LoadReporter#bounds`). The extent is the whole model's, strays
    included: the framing's `exactBox` (`model/robustBounds.js`), which
    `modelPlacement.js` already measures to fit the camera, so nothing is
    walked again; the Health line says when the camera left strays out.
    Three significant digits on the largest side, the same decimals on
    every side (`0.120 × 0.086 × 0.021 m`). Measured once the model is in
    the scene, which is after Total, so the line comes after it as the
    framing Health line does; a second framing replaces it. The new shell's
    card shows it under Units. In metres for IFC, STEP, glTF and every GLB
    cache hit: conway's world space is metres for both IFC and STEP (the IFC
    coordination matrix and the STEP root transform each scale the file's
    unit to metres), and glTF's by its spec. Other formats (OBJ, STL, …)
    have no unit, and the line says `model units`.

    **What `units=` on the Total line means** (the card's Units row): for
    IFC, the file's own length unit (conway's `GetLinearScalingFactor`,
    metres per file unit), so a millimetre IFC reads `millimeters` while
    its scene, and so its Bounds, are in metres. For STEP it is always
    `meters`: conway's AP214 extraction never sets that factor (it stays
    1), because the file's unit is applied in the root transform instead
    (`ap214_geometry_extraction.ts#rootUnitScaleTransform`). So for STEP
    the row names the scene's unit, which the Bounds line agrees with, not
    the unit the file was authored in. Naming the authored unit needs conway
    to expose it separately: the factor itself cannot change, as the
    preview path multiplies by it.

**Location line** — IFC only: `Location: 46.9000° N, 8.2500° E, 402 m
(IfcSite)`, or why there is none (`no IfcSite location`, …;
`model/earthFrame.js#earthFrameReportLines`, written by
`ShareIfcLoader.js#stampEarthFrame`). A STEP report has no Location line
(#2550): AP203/214/242 have no site or geolocation entity, so "no IfcSite
location" told a STEP reader nothing. What a STEP file has instead is
placements: the root product's placement and the representation context's
axes, which are a local origin, not a place on Earth. Conway's applied
coordination matrix holds the offset the engine recentred the model by,
derived from the geometry rather than written by the author. None of these
is reported.

**Precision** — seconds to millisecond precision (3 decimals); the stage
lines' heap deltas to byte precision (6 decimals of MB, conway's text); the
JS Heap line to 3 decimals of MiB, its exact bytes beside it.

After the report, the engine's info/warn summary follows in the console
(unchanged): the statistics line (parse/geometry/total ms, geometry memory,
**products count**, **geometry-type breakdown** —
`IFCEXTRUDEDAREASOLID×3421 IFCFACETEDBREP×212 (+3 more)`) at info, and the
deduplicated parser warnings at warn (full table behind debug verbosity).

## Cascading by model type (the normalized form)

Every format gets the format-independent core; richer formats add layers:

| Layer | GLB / FBX / OBJ / … | IFC | STEP (AP203/214/242) |
|---|---|---|---|
| Host + engine + Total lines | ✓ | ✓ | ✓ |
| JS Heap line (Chrome) | ✓ | ✓ | ✓ |
| Model line | name, tag, size | + header fields | + header fields |
| Location line | — | ✓ (IfcSite) | — (no geolocation in the schema) |
| Bounds line | ✓ (`model units`; metres for glTF/GLB) | ✓ (metres) | ✓ (metres) |
| Download stage (bytes, determinate) | ✓ | ✓ | ✓ |
| Parse stage | indeterminate (opaque three.js parse) | determinate (bytes) | determinate (bytes) |
| Geometry stage | — (part of parse) | determinate (products) | indeterminate heartbeat (thunk-tree walk) |
| Convert / fixup stages | as they occur | as they occur | as they occur |

A GLB cache hit is a GLB load from then on: `Reading model data` (the
artifact out of OPFS, named on the Source line as `cached GLB <size>`, on a local or Drive source; a GitHub hit reads it
under `Buffering model bytes`), then `Parsing model data` (the container's
inflate and GLTFLoader's parse), then `Applying model fixups` (hydrating the
batched model). Before Share#2101 the parse had no line of its own, so its
time and its heap (over 1 GB on PSB) were reported under whichever stage
came before, `Hashing model`. The fixups are one synchronous call, so
`readModel` waits for a paint (`yieldForPaint`) after announcing them;
otherwise the snackbar's live line kept showing the previous stage until
they were done.

A batched model (Conway-direct IFC and STEP, and their GLB cache hits) drawn
by a renderer without `WEBGL_multi_draw` gets a `Renderer: WEBGL_multi_draw
unsupported; batched meshes draw one instance at a time` line during the load
(`loader/reportRendererLimits.js`, Share#2094). three then issues one draw
per instance: the load is unaffected, every frame is slower on a large model.
Firefox 159 is the case seen so far. GA counts it, once per such load, as
`renderer_fallback {condition: 'no_multi_draw', format}`; it is the browser's
capability, nothing to fix on our side, so Sentry gets nothing.

Mechanics: engine phases arrive as structured `ProgressEvent`s
(`{phase, completed, total?, elapsedMs, memoryMb?}`); Share-side stages and
legacy string milestones ("Converting model format...") are normalized into
the same shape by `loadProgress.js`, which stamps missing wall-clock/heap
fields — that stamping is what makes the format-independent core available
for *any* loader without per-format work.

## Stage taxonomy

`download`, `headerParse` + `dataParse` (both render as **Parsing**),
`geometry`, `sceneBuild`, `serialize` (CLI write), `convert`, plus any
loader-specific string milestone (rendered as its own stage, trailing
`...` stripped). Stage transitions are inferred from the event stream — a
new label closes the previous stage — so surfaces never need explicit
begin/end plumbing.

## Non-goals / future

- Interior progress of single wasm calls (tessellation/CSG/weld) — the
  per-product tick bounds the blind spot to one product.
- AP214 determinate geometry (needs a flat walk over the thunk tree).
- Per-geometry-type max mesh sizes in the breakdown (counts shipped first).
