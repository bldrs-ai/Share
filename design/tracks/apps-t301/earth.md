# The Earth layer: Cesium as a NetGL guest in Share's view

> **Snapshot, 2026-11-30.** How the Earth layer works and why. Track
> `apps-t301` ([#2405](https://github.com/bldrs-ai/Share/issues/2405),
> [summary](README.md)) holds its work items, status and open decisions;
> the user-facing epic is `view-310`
> ([#2403](https://github.com/bldrs-ai/Share/issues/2403), story
> [#2404](https://github.com/bldrs-ai/Share/issues/2404)).

The Earth layer draws terrain, imagery and the surrounding city under and
around a model that is placed on Earth. Share keeps its own model,
selection and tools; Cesium supplies only the Earth, drawn into Share's
canvas through [Portal/NetGL](https://github.com/pablo-mayrgundter/portal).

## 1. Why a guest, and not the alternatives

- **Cesium as the host, with Share's model exported into it** (a GLB with a
  model matrix). Cheap for a spike, but every Share tool (selection, cut
  planes, display controls, residency, the assistant's view tools) would
  need re-implementing against Cesium's scene.
- **A globe written in three.js** (3D Tiles through a three loader). Owns
  the whole terrain, imagery and tiling stack, which is Cesium's job and
  years of work.
- **Cesium as a NetGL guest** keeps both renderers whole. The guest renders
  Share's view, and Share's screen policy decides where its pixels land.
  celestiary has run Cesium this way in production since portal-netgl 0.6,
  and the same host is how sandboxed apps will draw into the viewer
  (`apps-t300`, `assist-320`). This is the choice.

## 2. A model's place on Earth

The layer needs one frame per model: east-north-up (ENU) at an origin
`(lon, lat, h)` on WGS84, with a heading, and the model's render frame
inside it. One function produces it from what each format carries:

| Source | What it carries | How it becomes the frame |
|---|---|---|
| IFC | `IfcProjectedCRS` (the EPSG code) and `IfcMapConversion` (eastings, northings, height, rotation). Today Share keeps neither: `appliedCoordination` ([`model/appliedCoordination.js`](https://github.com/bldrs-ai/Share/blob/234f44c/src/model/appliedCoordination.js)) is only `scale * NormalizeMat * translate(-anchor)` and `coordinationOffset` a render offset, and a GLB-cache load has no CRS at all | The frame contract, and the GLB artifact's stamp with it, is extended to carry the CRS code and the map conversion. Then the eastings and northings at the model origin are inverse-projected to lon/lat, and the conversion's rotation is the heading. |
| IFC, before the map conversion | `IfcSite`'s `RefLatitude`, `RefLongitude` (compound degrees, minutes, seconds) and `RefElevation`, plus the context's `TrueNorth` | The site's reference point is taken as the world origin and its elevation as height above the ellipsoid (`src/model/earthFrame.js`). Coarser: a site placed away from the world origin lands that far off, and sea level is not the ellipsoid (up to ~100 m). Used until the map-conversion row lands, then only where a file has no map conversion. |
| VoxCity `.h5` | `rectangle_vertices` (lon/lat) and `rotation_angle` | The south-west corner is the origin; the rotation is the heading. |
| CityJSON, CityGML | An EPSG CRS on projected coordinates | Inverse projection of the model's centre; heading from grid convergence. |

Inverse projection is proj4js with a small table of the common codes.
The layer is offered only when the frame is plausible (inside WGS84's
range, not at 0°, 0°).

**Precision.** Earth-centred coordinates are about 6.4e6 m, beyond float32.
Share keeps rendering the model near its origin; only the camera crosses
frames, composed in JS doubles each frame (ENU → ECEF for the camera's
position, direction and up) and handed to Cesium directly, never through
heading/pitch/roll (portal-netgl's Cesium findings: `setView` turned the
camera about 5° near −90° pitch).

## 3. Composition

portal-netgl has three composition modes ([DESIGN.md §"Composition
modes"](https://github.com/pablo-mayrgundter/portal/blob/main/packages/portal-netgl/DESIGN.md#composition-modes)).
The Earth layer is **in place**: the guest renders the same view as the
host, and a stencil marks where its pixels belong.

**v0: the model always in front.** Share draws its scene, writing stencil
where the model covers the screen; the guest's draws are clipped to where
the stencil is clear. The model is never hidden by terrain, which is how
most model-on-globe viewers behave once the surrounding buildings are cut
away, and needs no agreement on depth (Cesium uses logarithmic depth over
several frusta; Share uses one frustum).

**Later: two-way occlusion** (a hill in front of a building, a basement
under the terrain) needs the guest's depth in Share's convention, which is
an open portal problem (DESIGN.md §"Open problems", "Guest depth vs host
depth"). celestiary's workaround, saving depth around the guest's frame
and drawing proxy shapes after it, is the starting point.

**The Earth's own buildings** (OSM or photorealistic tiles) would show
through the model. Cesium clips a 3D tileset by polygon
(`ClippingPolygonCollection`); the model's footprint, from its bounding box
projected to the ground, becomes that polygon.

## 4. Same page or iframe

| | Same page (`makeNetGLImmediateLink`) | Cross-origin iframe |
|---|---|---|
| Lag | None: the guest renders inside Share's frame | Pose-ahead flow control; a slow guest slides against its stencil |
| Bundle | Cesium (several MB) is a lazy chunk of Share | Cesium stays on its own origin (`cesium-portal`) |
| Tile token | In Share's realm | On the guest's origin, Referer-restricted |
| Apps path | No | Yes: the same host admits sandboxed apps |

Which to start with is an open decision on #2405.

## 5. The render loop

Share paints on demand (DESIGN.md §"Render loop & perf monitor"): a frame
is drawn only when something asks with `requestPaint()`. A guest breaks
that assumption twice:

- **Cesium loads tiles from its render loop.** It requests tiles for the
  view it renders, so there is nothing to prefetch. While its tiles are
  loading the guest must keep asking for paints; once its tile load
  settles, it stops. The guest reports that state to the host each frame.
- **The guest's frame is part of the paint.** With the §6e look on, the
  model is drawn into the `EffectComposer`'s off-screen buffer before N8AO
  and tone mapping. The guest's replay is a composer pass after the
  model's: its default framebuffer is remapped onto the composer's active
  buffer (portal-netgl's `screenFramebuffer`, as celestiary maps it onto
  its `_sceneRT`), which needs a depth-stencil attachment so the model's
  stencil clips it. A replay into the default framebuffer would be painted
  over by the next pass. Share's target is rebound after the replay,
  since the guest unbinds it.

Cesium's own defaults assume it owns the scene: its sky, sun, moon and
inputs are turned off, its far plane is set from Share's, and its
"wait for a still camera" tile optimisations are off.

**A model placed by its IfcSite stands on the terrain** (`EarthLayer#groundOnTerrain`).
`RefElevation` is above sea level, often left at 0, and Share has no geoid to
take it to the ellipsoid, while the guest's terrain is over the ellipsoid.
`index.ifc` says 0 in Sarnen, where the ground is ~520 m over the ellipsoid,
so with real terrain (`?earthTiles=ion`) the model sat half a kilometre under
the ground, drawn in front of it and sliding across the fields with parallax
as the camera turned. Share asks the guest for the terrain's height at the
site (`cesium:height`, `cesiumGuestHost.js#heightAt`) on each of its statuses
until the first answer, and again each time its tiles finish loading, and puts
the model's origin there; finer tiles answer closer. Until that first answer
the Earth is held back (`EarthPass#composes`): the pass still sends the guest
its views, so the tiles load, but its frames aren't composed, since a map
drawn under a model not yet on it reads as the model floating. If the tiles
all load with no height there (no terrain at the site), the Earth is drawn
with the model where its frame puts it. A map conversion's frame, which
carries its own height datum, is drawn at once and left as it is.

**The Earth is lit from straight overhead the site** (`earthPass.js#overheadSun`),
not by the real sun. The guest lights its globe from the sun direction Share
sends and draws albedo × (0.05 + 0.95 × N·L) with no exposure of its own
(celestiary's CesiumGuestAPI.md, "Colour"); celestiary meters that back up,
Share composes it as it comes. On the real clock a model opened in the
evening sat on the night side, black (first seen on the v10 preview at
23:30 in Sarnen); at the local noon that replaced it, a December sun 20° up
left Blue Marble's forests at 0.035 linear, a dark olive. Overhead, the
ground under the model is the imagery at the photograph's brightness, and
the season shows in the month's imagery (`monthBlend`, of the site's local
date, so a still camera's guest settles). Share's own look (PBR materials
and their lights) lights only the model and plays no part in this.

## 6. Loading, tiles and cost

- Nothing loads until Earth is turned on: no iframe, no Cesium, no tiles.
- On, the guest first renders unseen (no stencil) until its first tiles
  arrive, then fades in, as celestiary's layers do.

**Tiles follow the user's tier** (owner, 2026-12-01, #2403):

| Tier | Terrain and imagery | Why |
|---|---|---|
| Signed out | The guest's free tier (`tiles=free`, guest protocol 10, celestiary/web#416): the Blue Marble everywhere, USGS National Map orthoimagery in the US (levels 8–19), Mapterhorn terrain | No token, no account and no per-session cost, so no one is metered; public-domain and openly licensed sources whose credits the guest sends with its status. As built (#2528) every user gets this tier: the signed-in and Pro rows are later options. It replaced the first slice's OSM raster (`tiles=open`), whose tile policy allows only light use. To compare tiers on a preview, `?earthTiles=ion` or `?earthTiles=open` picks another for that page (`earthLayer.js#guestTiles`). |
| Signed in | Cesium ion: World Terrain, OSM Buildings, imagery | One org token, restricted to Share's origins. On an over-quota or refused answer (401, 403 or 429 from the asset endpoint or the first tiles) the whole layer falls back to the signed-out stack, and doesn't retry. |
| Pro | Google Photorealistic 3D Tiles, direct with Share's own Maps Platform key | Photoreal context. Falls back to the signed-in stack on a 429. |

Terms that shape the design, read 2026-12-01 from search results quoting
the official pages (check the live pages before budgeting):

- **Google Photorealistic 3D Tiles** bill only the root tileset request,
  which opens a session of about three hours; tiles within it are free. An
  Enterprise SKU: 1,000 roots a month free, then $6.00 per 1,000 (falling
  to $2.40 in higher volume tiers), and 10,000 roots a day by default.
  Reusing one tileset per page keeps a session to one root: about $0.006
  each, so about $54 for 10,000 sessions a month and $594 for 100,000. The
  Google logo and per-view attributions must show (Cesium does both), and
  **Google's 3D content may not be combined with a non-Google map**, so a
  fallback swaps the whole layer rather than mixing sources under it.
- **Cesium ion**'s free Community plan is for non-commercial use, so the
  signed-in tier needs a paid plan (Commercial is about $149 a month for
  150 GB of streaming, from third-party sources), and Cesium's own pricing
  page asks to be contacted when ion serves users outside the
  organization. Its usage statistics lag 10–24 hours, so Share counts
  Earth sessions itself.
- **OpenStreetMap** tiles carry the OSMF tile policy above, which is why
  `tiles=free` replaced them. Its terrain is Mapterhorn's (Terrarium WebP),
  which the guest decodes itself, so Share needs no terrain provider of its
  own.

## 6a. Turning it off, and what a failure reports

`viewer/earth/earthMode.js` is the one predicate for whether a located model
gets the Earth, read at each ground (`earthLayer.js#canShowEarth`):

- **`?feature=disableEarth`** is the per-session kill switch: reloaded with
  it, a located model opens with no guest page, even with `?feature=earth`.
- **`disableEarth: true` in `FeatureFlags.js`** is the production rollback.
  It is read from the static flag before any URL flag, so no
  `?feature=earth` link brings the Earth back. `earth: false` is not a
  rollback: `isFeatureEnabled` ORs it with the URL.

A guest page that fails is dropped by the viewer, and the model shows as it
does without the Earth (its ground comes back). The host names each failure
with a closed condition (`cesiumGuestHost.js#GuestFailure`), and the layer
reports it to Sentry at `warning` (`earthLayer.js#reportGuestFailure`):

| Condition | When | Sentry |
|---|---|---|
| `no-answer` | Nothing from the guest in 45 s: the page is down, refuses Share's origin (it then posts nothing), or the network blocks it | fingerprint `['earth-guest', 'no-answer']` |
| `old-protocol` | The guest answers below `MIN_GUEST_VERSION` | `['earth-guest', 'old-protocol']`, tag `earth_guest_version` (a number or `none`) |
| `guest-error` | The guest says it failed (`cesium:error`), e.g. no WebGL2 in its frame | `['earth-guest', 'guest-error']` |

Every event carries the tags `earth_guest_failure` (the condition) and
`earth_tiles` (the tier). It is sent once per page per condition, since a
guest that's down fails for every located model a session opens. It never
carries the guest's own message (free text from another origin), nor
anything about the model: not its place, name or path. That includes the
console breadcrumb of the layer's warning: the host marks each failure with a
Sentry-safe message (`withSentrySafeMessage`), so the breadcrumb says only
the condition while the console keeps the guest's words. Nothing goes to GA.
The report is what tells someone to look at the guest's deploy, and the
rollback above is what to reach for while they do.

## 7. Testing

- Headless Chromium on SwiftShader reproduces the compositing bugs the
  portal found; pixel statistics (median ratios over a region) catch what
  screenshots don't (portal `AGENTS.md`, "Compare renders numerically").
- Tile services aren't reachable from CI. The E2E serves a recorded tile
  set, or a guest that draws a known ellipsoid, so the test checks
  placement and composition rather than the network.
- A Referer-restricted ion token works from Playwright by fetching tile
  requests from Node with the Referer set (portal `AGENTS.md`, "Secrets").
