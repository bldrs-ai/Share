# City models: VoxCity, CityGML and CityJSON

> **Snapshot, 2026-11-30; §6 added 2026-12-20.** How Share opens city models: epics `open-310`
> (VoxCity, [#2399](https://github.com/bldrs-ai/Share/issues/2399)) and
> `open-320` (CityGML and CityJSON,
> [#2402](https://github.com/bldrs-ai/Share/issues/2402)). Plans, order,
> status and open decisions live in those issues and their stories, not
> here. The Earth they sit on is `view-310`
> ([#2403](https://github.com/bldrs-ai/Share/issues/2403)), built by Track
> `apps-t301` ([#2405](https://github.com/bldrs-ai/Share/issues/2405),
> [earth.md](../tracks/apps-t301/earth.md)).

City models are a different kind of model from what Share opens today. They
cover kilometres rather than one building, their unit of meaning is a city
object (a building, a road, a tree, a terrain cell) rather than an IFC
element, and they are always placed on Earth. They reach Share through the
same seams as every other format
([adding-model-formats.md](adding-model-formats.md)); this doc covers what
is particular to them.

## 1. What each one is

**VoxCity** ([repo](https://github.com/kunifujiwara/VoxCity), MIT) is a
Python framework from the Urban Analytics Lab (NUS). Given a lon/lat
rectangle and a voxel size, it gathers open data (building footprints and
heights, land cover, tree canopy, terrain) and builds a voxel city, then
runs urban-environment simulations on it: solar irradiance from an EPW
weather file, green view and sky view indices, landmark visibility.

- **Its own file** is HDF5, `.h5`, written by `save_voxcity` and read by
  `load_voxcity`, tagged `voxcity_results.v3`. Its attributes include
  `axes = "north,east,up"`, `rotation_angle` and `rectangle_vertices` (the
  corners as lon/lat). Version 1.x files have other axes and need
  `python -m voxcity.migrate`.
- **The grid:** `voxels[i, j, k]`, axis 0 north (row 0 is the south edge),
  axis 1 east, axis 2 up; a cell's centre is at `(k + 0.5) * meshsize`
  metres. Terrain is filled as solid voxels, so height above ground
  subtracts the terrain column. 2D layers sit beside it: building height,
  canopy height, land cover, DEM.
- **It also writes** OBJ (with simulation results as vertex colours),
  MagicaVoxel `.vox`, NetCDF, GeoTIFF (land cover, building height, DEM,
  canopy), ENVI-met INX/EDB, PALM static NetCDF and CityLES. No glTF, 3D
  Tiles, CityJSON or IFC.
- **Sizes:** the published examples are about 1 km at 5 m, so 200 × 200
  cells; a few kilometres at 1 m is hundreds of millions of voxels.

**VoxCityGML** ([repo](https://github.com/kunifujiwara/VoxCityGML), MIT)
converts CityGML, aimed at Japan's PLATEAU data, into a VoxCity model:
terrain, buildings (LOD1 to LOD4), bridges and vegetation. It is a
converter, not a format. Opening its output is `open-310`; opening its
input is `open-320`.

**CityGML** is the OGC standard for semantic 3D city models (XML on GML
geometry, versions 2.0 and 3.0, with extensions such as PLATEAU's i-UR).
**CityJSON** is its JSON encoding (versions 1.1 and 2.0, and CityJSONSeq,
one object per line). Japan's PLATEAU, Germany's state LoD2 datasets, the
Netherlands' 3DBAG, New York, Helsinki and Vienna publish this way.

**The `.h5` layout** (read from `voxcity/io.py` and `utils/classes.py` in
voxcity 1.9.0, and checked on the published Tokyo and Chicago cities on
2026-11-30):

- Root attributes: `__format__ = 'voxcity_results.v3'`, `axes`,
  `rotation_angle` (degrees clockwise), `crs` (`EPSG:4326`), `meshsize`,
  `bounds` (`[lon0, lat0, lon1, lat1]`). Root dataset
  `rectangle_vertices`: 4 × 2 lon/lat, in the order SW, NW, NE, SE.
- Group `voxcity/`: `voxel_grid` (ny, nx, nz, int8, gzip);
  `building_height`, `building_id`, `dem`, `land_cover` (ny, nx);
  `building_min_heights/{offsets, values}` (a ragged list of [min, max]
  segments per cell); `canopy/top` and `canopy/bottom`; an `extras_json`
  attribute with the data sources; and the building and tree footprints as
  opaque GeoParquet bytes (`extras_gdf/*`), which Share ignores.
- **Class codes in `voxel_grid`:** `0` air, `-1` ground, `-2` tree canopy,
  `-3` building. A positive value is the land-cover class (1 Bareland … 12
  Road, 13 Building, 14 No Data) stored in the top ground voxel of each
  column. Codes −11 to −17 (−16 window glass), −30 (landmark) and −99 come
  from simulation post-processing.
- **Simulation results** are optional groups: `simulations/ground/<name>/`
  (2D grids), `simulations/building_surface/<name>/mesh/` (a mesh with
  per-face values) and `simulations/network/<name>/edges` (GeoParquet), and
  the legacy `ground/` and `building/` groups. **The published example
  cities carry none**, so story #2401 needs a fixture written with results.

VoxCityGML's README also names a `.voxcity` output that VoxCity itself
doesn't define; the `.h5` above is the format.

## 2. Opening a VoxCity `.h5`

**Recognising it.** HDF5 starts with the eight bytes `\x89HDF\r\n\x1a\n`
(at offset 0, or at 512, 1024, 2048 … when a user block precedes it). That
alone would claim every HDF5 file, so the sniff also needs the
`voxcity_results` tag, which needs the file opened. `analyzeHeader` reports
`h5` from the signature; the loader then confirms the tag and refuses any
other HDF5 file with the existing `unrecognizedFormat` alert and guidance
naming VoxCity, the way `NOT_A_MODEL` speaks for a `.docx`. `h5` joins
`supportedTypes`, so routes, the GitHub browser and permalinks follow.

**Reading it.** [h5wasm](https://github.com/usnistgov/h5wasm), the HDF5 C
library compiled to WebAssembly, loaded as its own chunk only when a `.h5`
opens, in a worker. It reads from a buffer or, for a large file, from the
OPFS copy without holding it twice.

**Meshing it.** The reader turns the file into the shared voxel grid
(§6.1), and the grid's mesher (§6.2) turns each class into one mesh of its
exposed faces, merged into the largest rectangles that cover them (greedy
meshing), in the worker. A 200 × 200 × 60 city is a few hundred thousand triangles; a large
one is bounded by surface area rather than volume. Each class is one
geometry in a `BatchedMesh`, so:

- the NavTree shows one entry per class (Buildings, Trees, Ground by land
  cover, Terrain), and hide, isolate and the display controls work on them;
- a pick resolves to a cell `(north, east, up)` through the mesher's
  face → cell map (§6.2); Properties shows its class, the cell, its height
  above ground and the model's voxel size and corners;
- the GLB cache stores the meshed result, so a reopen skips the mesh.

Rejected: drawing the grid as a volume through the NRRD path
(`loader/nrrd.js`). The grid is a ready-made 3D texture, but a volume has
no selection or Properties in Share, and a city is opaque blocks, not a
density field.

**Placing it.** The model's frame is east-north-up at the rectangle's
south-west corner, rotated by `rotation_angle`, with the corners'
lon/lat on WGS84: in the grid's terms (§6.1), a frame `site` whose parent
is `wgs84`, and a placement matrix holding the rotation, `meshsize` on each
axis and the half-cell offset. It is stamped through
[`model/appliedCoordination.js`](https://github.com/bldrs-ai/Share/blob/234f44c/src/model/appliedCoordination.js),
the one module that defines how rendered coordinates map back to world
coordinates, so the Earth layer reads one stamp whatever the format.

**Simulation results** (story
[#2401](https://github.com/bldrs-ai/Share/issues/2401)) are a scalar per
cell or per surface. Shown as vertex colours on the surfaces they were
computed on, with a legend, chosen in the Display menu like the Volume
section's window and opacity, and carried in `#d:` so a link opens on the
same result. They are read from the `simulations/` groups (§1): a ground
result colours the top ground voxels, a building-surface result is its own
mesh with per-face values.

## 3. CityGML and CityJSON

**CityJSON first.** Plain JSON with a shared vertex list and integer
indices (with a `transform` for scale and translate), city objects with
`type`, `attributes` and `geometry` per LOD, and `metadata.referenceSystem`
as an EPSG URL. Parsing is `JSON.parse` in a worker; geometry is polygons
with holes, triangulated with earcut (already in three). Each city object
is one element: the NavTree groups by type, Properties shows its
attributes. CityJSONSeq streams, which fits progressive loading.

**CityGML** is the harder parser: XML with GML geometry (`posList`,
`LinearRing`, `Solid` and `MultiSurface`, `xlink:href` reuse), several LODs
per object, appearances (textures, materials) and codelists. PLATEAU
files are one mesh tile each, a few to a few hundred MB, and a city is
thousands of tiles. A streaming SAX parse in a worker, triangulating as it
goes, keeps memory bounded; LOD is chosen per file, highest present by
default.

**Where the parser lives** is an open decision on #2402: in Share (a
worker, like `loader/dicom.js`), or as a Conway engine format beside IFC
and STEP so the indexing, properties and GLB export paths are shared, per
the "IFC and STEP converge" rule.

**Reprojection.** City data comes in a projected CRS (EPSG:6677 JGD2011
plane zones for PLATEAU, 28992 for the Netherlands, 25832 for Germany).
Placing it on Earth needs that CRS's inverse to lon/lat, by proj4js with a
small built-in table of the common codes, and the same east-north-up stamp
as VoxCity.

## 4. Fixtures

In bldrs-ai/test-models: `voxcity/`, `cityjson/` and `citygml/`. Each
directory's README lists what each file exercises, its upstream source
pinned to a commit, its licence and the attribution it needs.

## 5. Generating a city for a place

A VoxCity run needs Python, GDAL and network access to its data sources,
so it can't run in the page. A server-side job (Fly, as the portal
proxies run) could take a rectangle picked on the Earth layer and return
the `.h5`. That makes it an app rather than a format (roadmap §8). Some
of VoxCity's data sources need accounts, and FABDEM terrain is CC
BY-NC-SA.

## 6. The voxel grid, shared

> **Proposed, 2026-12-20.** From a planning chat on voxel support across
> Bldrs and a bio side-project (`biovox-*`, xenobots and imaging), agreed
> in outline: share the data, not the renderer. Revised the same day after
> the planning chat's review on #2655 (left-handed placements, unkeyed
> instance tracks, index limits). The package is its own repository (§6.4).

Two kinds of voxel model are coming, and they want different renderers:

- **Large and static: a VoxCity city.** Hundreds of thousands to hundreds of
  millions of cells. Drawn as merged surfaces in a `BatchedMesh` (§2), whose
  cost follows the surface, not the volume, and which Share's picking,
  selection, hiding, editing and GLB cache already go through.
- **Small and animated: a xenobot.** Thousands of voxels, each moving,
  turning and scaling frame by frame (voxcraft-sim's `.history`). Drawn as
  one instance per voxel in an `InstancedMesh`, which merged faces can't do:
  they assume the cells stay on the grid.

What they share is the data: one grid type, the colour modes, and a pure
mesher whose output both renderers can address by cell (§6.2). That lives
in a package with no three.js dependency (§6.4). Merged meshes stay
Share's path; the instanced renderer starts as biovox's own, drawn into
Share's view as a Portal guest (Track `apps-t301`,
[#2405](https://github.com/bldrs-ai/Share/issues/2405)), and could later be
a renderer inside Share. The cell-index contract works either way.

### 6.1 The grid

```js
{
  dims: [n0, n1, n2],
  axes: ['north', 'east', 'up'],      // or ['x', 'y', 'z']: names, for Properties and readers
  cells: Uint8Array | Uint16Array,    // n0 × n1 × n2, a material id per cell; 0 is empty
  materials: [{id, name, color, sourceCode?}],
  scalars?: [
    {name, at: 'cell', values: Float32Array, cells?: Uint32Array, range: [min, max]},
    {name, at: 'face', values: Float32Array, cells: Uint32Array, dirs: Uint8Array, range: [min, max]},
  ],
  placement: {frame: 'site', matrix},
  frameDefs?: [{id, parent, matrix} | {id, parent: 'wgs84', enu: {lat, lon, height}}],
  placementTrack?: {times: Float64Array, matrices: Float64Array, interpolation: 'step' | 'linear'},
  voxelTrack?: {times: Float64Array, cells: Uint32Array, position, rotation, scale},
  instanceTrack?: {frames: [{time, materials, position, rotation, scale}]},
}
```

- **Cell index.** `c = (i * n1 + j) * n2 + k`, the first axis slowest: the
  order of VoxCity's HDF5 dataset and of C arrays. Every other part of the
  contract (scalars, the face map, the voxel track, an instanced view)
  addresses a cell by `c`, a `Uint32`, so **a grid holds at most 2³² − 1
  cells** (4.29 billion; `c` itself and the cell lists are `Uint32Array`).
  A larger source, such as a city of several kilometres at 1 m, is read as
  tiles, each its own grid with its own placement into the same frame.
- **Materials.** `cells` holds an id into `materials`; 0 is empty and drawn
  by no one. A `Uint8Array` holds up to 255 materials, enough for VoxCity
  and a xenobot; a `Uint16Array` holds up to 65,535, for a segmentation
  atlas (the Allen and FreeSurfer label sets run from hundreds to over a
  thousand structures). A source's own codes are
  remapped into it, each kept in `sourceCode`: VoxCity's signed codes (−3
  building, −2 tree, −1 ground, the land-cover classes, the
  post-processing codes) become ids 1 … n with their names and colours.
- **Placement is an affine, not a pitch.** `matrix` is a 4 × 4, column-major
  (three's and Cesium's order, as in `utils/wgs84.js`), mapping a cell's
  index `(i, j, k)` to its **centre** in the parent frame. That is the
  imaging convention (DICOM, NRRD, NIfTI map an integer index to a voxel's
  centre), so VoxCity's matrix carries the half-cell offset
  `(i + 0.5) × meshsize`. Its scale part is the per-axis pitch; rotation,
  translation and shear come with it, and shear is what a tilted DICOM
  series needs. `pitch` is a getter, the lengths of the matrix's first
  three columns, never stored. Share's NRRD path already places a volume
  this way (`loader/nrrd.js`, `space directions` and origin to LPS).
- **A placement may be left-handed.** VoxCity's index axes (north, east,
  up) are a mirror image of east-north-up, so its matrix has a negative
  determinant; NIfTI and DICOM index axes often do too. Readers keep the
  source's own axis order (reordering VoxCity's would mean transposing the
  whole grid), and the mesher handles the mirror (§6.2), so no face is
  turned inward and culled.
- **Frames form a tree.** `placement.frame` names the grid's parent;
  `frameDefs` defines the frames a grid brings: each is a matrix into its
  parent, or, for a frame on Earth, an east-north-up anchor on `wgs84`, the
  one root Share places on the Earth layer (`model/earthFrame.js`). A grid
  whose root isn't `wgs84` is local: Share shows it on its own, with no
  Earth. VoxCity's `site` is ENU at the south-west corner; the bio grids'
  roots are a microscope's stage (objective → stage), DICOM patient space
  (LPS) or a NIfTI scanner or MNI space.
- **Scalars** are the colour-by-field mode, and the same feature as #2401's
  simulation results. `at: 'cell'` is a value per cell: dense without
  `cells`, sparse with it (a VoxCity ground result names only the top
  ground cells). `at: 'face'` is always sparse, one value per listed face:
  the cell in `cells` and its face in `dirs`, `d` 0 to 5 being the face's
  normal (−, + along the first axis, then the second, then the third). Not
  one combined index `c × 6 + d`: that passes 2³² beyond about 715 million
  cells, which a city at 1 m reaches. NaN is no value; `range` sets the
  colour map's ends and the legend.
- **Animation comes in kinds, kept apart.**
  - `placementTrack` moves the whole grid: a matrix (16 numbers) per time,
    and both renderers draw it. `linear` doesn't blend the matrices element
    by element, which distorts a rotation: each key is decomposed into
    translation, rotation and scale with shear, the rotation is slerped and
    the rest lerped. `step` holds each key until the next.
  - `voxelTrack` moves voxels that have an identity: for each time and each
    listed cell, a position (3), an axis-angle rotation (4) and an
    axis-aligned scale (3). Only the instanced renderer draws it. (The
    planning chat called this `frames`; renamed here so it doesn't collide
    with the coordinate frames above.)
  - `instanceTrack` is for sources whose voxels have none. voxcraft-sim's
    `.history` lists only the surface voxels, with no voxel id, in a count
    that can change from frame to frame, in world metres. Each frame is its
    own list: a material, a position, an axis-angle rotation and a scale
    per instance, drawn as they are. Matching them to cells by nearest rest
    position at frame 0 was rejected: it breaks when a voxel detaches or the
    surface set changes.
  - **Both voxel tracks are in the parent frame,** in its units (the
    `.history` reader applies voxcraft's rescale factor). In index space a
    rotation or scale is rigid only when the pitch is the same on every
    axis and there is no shear, which a DICOM grid doesn't promise.

### 6.2 The mesher and its face → cell map

The greedy mesher is a pure function: a grid in, and per material a
geometry of merged quads **and an explicit map from each quad back to the
cells it covers**. Its positions and normals are in the parent frame, the
placement already applied, with each triangle wound outward there: when
`det(matrix) < 0` (a left-handed placement, §6.1) the mesher reverses the
winding and flips the normals. Nothing downstream then needs to know
about the mirror. A renderer drawing a `placementTrack` sets
`track(t) · placement⁻¹` on the object, which is right-handed whenever the
track's keys share the rest placement's handedness.

- one row per quad: the axis and side of its normal, its layer along that
  axis, and the rectangle `[a0, a1) × [b0, b1)` of cells it spans in the
  other two (`Int32Array`, seven numbers a row); triangle `t` of a geometry
  is quad `t >> 1`;
- **a pick** resolves to one cell from the hit, not the quad: the hit point
  through the inverse placement into index space, then half a cell back
  along the quad's axis there (the side its row records), rounded, is
  `(i, j, k)`. The step is taken in index space, after the inverse, so it
  stays right under shear and a different pitch per axis;
- **selecting a surface** is the quad's rectangle, expanded to its cell
  indices: the cells whose face lies on it.

Cell indices are the contract between the renderers. Share's merged view
selects a surface and gets cells; an instanced view of the same grid keeps
its own cell → instance map and draws or highlights those voxels. (At
rest, an instanced view draws each cube at its cell's centre, oriented by
the placement's linear part with any mirror taken out: three reverses the
winding for a mirrored object, not for a mirrored instance, and a cube
looks the same either way.) An `instanceTrack` has no
cells, so its voxels can be drawn and picked, but not selected by
surface. That is
the mixed mode: select by surface, with render access to the voxels behind
it.

### 6.3 What goes where in Share

The VoxCity reader (`loader/`, in the worker) produces the grid with
h5wasm; the package's mesher runs in the same worker; the model layer
builds the `BatchedMesh` from its geometries (one per material, an entry
each in the NavTree) and keeps the face → cell map beside the batch for
picking, Properties and selection. The package is an npm dependency like
Conway, imported by those layers (`tools/lint/layers.cjs`). biovox reaches
Share only through the apps framework, MCP and Portal, never as a
dependency.

### 6.4 Where the package lives

**A repository of its own**,
[`bldrs-ai/voxgrid`](https://github.com/bldrs-ai/voxgrid) (npm
`@bldrs-ai/voxgrid`, MIT; agreed in the planning chat's review on #2655 and
created 2026-12-20, under bldrs-ai for now; `voxgrid` and `@bldrs-ai/voxgrid`
were both unclaimed on npm that day): the grid type, its validation, the frame tree,
the colour modes (a palette by material, colour maps by scalar, the legend's
numbers) and the greedy mesher with its face map. No three.js, no DOM, so it
runs in a worker, Node and Bun.

- **Not in Share.** Share is an app, not a library; it publishes no
  packages, and biovox must not depend on it. biovox-vxa is the first
  consumer, likely before Share's VoxCity reader is built.
- **Not in Conway.** Conway is the IFC and STEP engine: WASM, its own
  release cadence and regression baselines. A voxel grid needs none of it,
  and biovox would be pulling in an IFC engine.
- **The alternative**, if one repository is too much to start: incubate it
  in Share as `src/voxel/` in the base layer (no three.js import, held by a
  lint zone) and lift it out when biovox needs it. That costs a move later
  and still leaves biovox waiting on it, so it was not taken.
