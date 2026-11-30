# City models: VoxCity, CityGML and CityJSON

> **Design, not built (2026-11-30).** The design behind epics `open-310`
> (VoxCity, [#2399](https://github.com/bldrs-ai/Share/issues/2399)) and
> `open-320` (CityGML and CityJSON,
> [#2402](https://github.com/bldrs-ai/Share/issues/2402)). Status and tasks
> live in those issues; the Earth they sit on is `view-310`
> ([#2403](https://github.com/bldrs-ai/Share/issues/2403)) and Track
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

Unknown until checked against samples: the integer codes VoxCity uses for
building, tree and ground in the voxel grid (the README documents only the
land-cover table), whether simulation results are stored in the `.h5` or
only exported, and what VoxCityGML's `.voxcity` output is.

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

**Meshing it.** Each class's grid becomes one mesh of its exposed faces,
merged into the largest rectangles that cover them (greedy meshing), in the
worker. A 200 × 200 × 60 city is a few hundred thousand triangles; a large
one is bounded by surface area rather than volume. Each class is one
geometry in a `BatchedMesh`, so:

- the NavTree shows one entry per class (Buildings, Trees, Ground by land
  cover, Terrain), and hide, isolate and the display controls work on them;
- a pick returns the triangle's face, which maps back to a cell
  `(north, east, up)`; Properties shows its class, the cell, its height
  above ground and the model's voxel size and corners;
- the GLB cache stores the meshed result, so a reopen skips the mesh.

Rejected: drawing the grid as a volume through the NRRD path
(`loader/nrrd.js`). The grid is a ready-made 3D texture, but a volume has
no selection or Properties in Share, and a city is opaque blocks, not a
density field.

**Placing it.** The model's frame is east-north-up at the rectangle's
south-west corner, rotated by `rotation_angle`, with the corners'
lon/lat on WGS84. It is stamped through
[`model/appliedCoordination.js`](https://github.com/bldrs-ai/Share/blob/234f44c/src/model/appliedCoordination.js),
the one module that defines how rendered coordinates map back to world
coordinates, so the Earth layer reads one stamp whatever the format.

**Simulation results** (story
[#2401](https://github.com/bldrs-ai/Share/issues/2401)) are a scalar per
cell or per surface. Shown as vertex colours on the surfaces they were
computed on, with a legend, chosen in the Display menu like the Volume
section's window and opacity, and carried in `#d:` so a link opens on the
same result. If the `.h5` doesn't hold them, the story is narrowed to the
files VoxCity does write.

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

## 4. Why VoxCity first

VoxCity is the smaller job (one reader, one mesher, a trivially
georeferenced grid) and it gives the place-on-Earth seam and the Earth
layer a first customer. CityGML has the larger audience but the largest
parser; CityJSON sits between and comes next. The owner's call is
recorded on #2402.

## 5. Later: generating a city for a place

A VoxCity run needs Python, GDAL and network access to its data sources,
so it can't run in the page. A server-side job (Fly, as the portal
proxies run) could take a rectangle picked on the Earth layer and return
the `.h5`. That is an app rather than a format, held in roadmap §8. Watch
the data licences: FABDEM, one of VoxCity's terrain sources, is CC
BY-NC-SA, and some sources need accounts.
