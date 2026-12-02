// ShareIfc — in-repo replacement for the `web-ifc-viewer` fork's
// `IfcManager`, the last fork construct ShareViewer instantiated.
// Slice 5d.4 of design/new/viewer-replacement.md Phase 5 — replaces
// `forkIfcComposition.makeForkIfc(ifcContext)`.
//
// What the fork's IfcManager bundled, and why almost none of it
// survives on the Conway-direct default path (flag `conwayDirectIfc`,
// default-on):
//   - a web-ifc-three `IFCLoader` whose nested `web-ifc` `IfcAPI` was
//     esbuild-aliased to Conway. IFC parsing now runs through
//     `viewer.ifcLoader` (`ShareIfcLoader`, slice 5d.1) — NOT
//     `viewer.IFC.loader` — so the wit-three loader is dead weight.
//   - an `IfcSelector` (web-ifc-three subset highlighting). Selection /
//     preselection for `instancePicking` models is driven by per-mesh
//     `IfcInstanceMap` in ShareViewer; the only live remnant is the two
//     shared overlay *materials* the subset builders read. So the
//     `selector` here is a material-slot stub, not a picker (see
//     `makeMaterialSlotSelector`).
//   - `IfcUnits` — no consumer reads `viewer.IFC.units` (confirmed by
//     the §5d.4 consumption sweep); dropped.
//   - `IfcProperties` — property reads route through Conway
//     (the engine's `properties.*`) via `ShareIfcManager` / the per-model
//     closures `decorateConwayDirectIfcModel` attaches.
//
// So this class is a thin Conway-backed surface exposing exactly what
// live code reads off `viewer.IFC`: `engine` (the viewer's ConwayEngine),
// `loader.ifcManager` (accessors over that engine's Conway object, for the
// GLB cache hits and mesh models that share it), a material-slot `selector`,
// `getProperties`, `addIfcModel`, `dispose`, `context`, `type`,
// `ifcLastError`.
//
// The engine: the viewer build's idle `ConwayEngine`, handed in. The viewer
// owns no engine (design/tracks/open-t200/layering.md §2, slice 1b): it is a
// `mainThread` lease of the page's engine host, which Containers/viewer.js
// #initViewer acquires and disposeViewer releases, the same lifetime this
// class's own engine had. What reads it directly is Loader.js#canOpenFromStore's
// probe and the manager below. A load's engine is the load's own lease, held
// by its model session, which releases it at the session's close or its next
// run; this class neither constructs nor closes any engine (ShareIfc.test.js).
// ShareIfc is mocked in the ShareViewer test harness
// (`__mocks__/shareViewerTestHarness.js`, which gives the mock its own engine
// over a stub IfcAPI).

import {installBvhPatches} from '../../model/bvhPatch'


// three-mesh-bvh's accelerated raycasting, installed globally at module load
// as before the cut (model/bvhPatch.js says what each patch is for, and why
// nothing in the model installs it on import). Runs in production only:
// most Jest suites mock ShareIfc (ShareIfc.dispose.test.js imports it for
// real), so they keep running against unpatched three.
installBvhPatches()


/**
 * Build the material-slot `selector`. The fork's `IfcSelector` owned
 * subset construction on the legacy IFC path; on the Conway-direct
 * path the only thing read off `viewer.IFC.selector` is
 * `selection.material` / `preselection.material` (the theme-blue
 * translucent overlays both the instanceMap subset builder and the
 * legacy path share). The pick / preselect methods are dead —
 * `instancePicking` routes through `IfcInstanceMap` in ShareViewer —
 * so they're no-ops here rather than removed entirely, which keeps the
 * `Selector` facade's null-safe delegation a no-op (not a crash) if a
 * non-`instancePicking` model is ever loaded. The eventual
 * IfcModelService-backed Selection plugin (§3c) is the destination;
 * this stub just severs the fork dependency.
 *
 * @return {object} fork-`IfcSelector`-shaped material slot
 */
function makeMaterialSlotSelector() {
  const noop = () => undefined
  return {
    selection: {material: null, meshes: [], unpick: noop},
    preselection: {
      material: null,
      meshes: [],
      unpick: noop,
      pick: noop,
      pickByID: noop,
      toggleVisibility: noop,
    },
    pickIfcItemsByID: noop,
    unpickIfcItems: noop,
  }
}


/**
 * IFC namespace for ShareViewer (`viewer.IFC`). Conway-backed; replaces
 * the `web-ifc-viewer` fork `IfcManager`.
 */
export default class ShareIfc {
  /**
   * @param {object} context the vendored `IfcContext`
   *   (`src/viewer/three/context/`) — used by `addIfcModel` for the
   *   `items.{ifcModels,pickableIfcModels}` registries.
   * @param {object} [options]
   * @param {object} [options.engine] the viewer build's idle ConwayEngine (see
   *   the file header); none in a bare test construction
   */
  constructor(context, {engine = null} = {}) {
    if (!context) {
      throw new Error('ShareIfc: context is required')
    }
    this.context = context
    // See the file header. Lazy-initialised by its first open.
    this.engine = engine
    // `loader.ifcManager` is the shape consumers read:
    //   viewer.IFC.loader.ifcManager.{state.models,
    //     getSpatialStructure, getIfcType, getItemProperties, ...}
    // `ShareIfcManager` (slice 5d.1) provides exactly this surface over
    // the engine's Conway object. A live IFC/STEP model reads through its own
    // `model.engine`; a GLB cache hit and a mesh model read through this.
    this.loader = {ifcManager: engine ? engine.makeManager() : null}
    this.selector = makeMaterialSlotSelector()
    // Canonical parse-error slot — `Loader.js` reads `viewer.IFC.ifcLastError`
    // and `ShareIfcLoader.parse` mirrors its writes here.
    this.ifcLastError = null
    // Legacy format discriminant `Loader.js` writes for non-IFC models
    // (`'glb'`, `'obj'`, …). Capability flags on `ShareModel` (§8.2) are
    // the real source of truth; this stays a writable slot for compat.
    this.type = undefined
  }


  /**
   * Register a built model with the model and raycast registries: push to
   * `ifcModels` (model list) + `pickableIfcModels` (raycast targets). Called
   * by the viewer's attach for each model under the root it shows, and as a
   * load hands one over on that root (`modeladd`; viewer/rootAttachment.js),
   * so the registry is the shown root's models (layering.md §7 "2b"). The
   * loaders put the model under its root and register nothing
   * (model/loadEvents.js#addModelToRoot).
   *
   * Registers only. The fork's `IfcManager.addIfcModel` also added the model
   * to the scene, and so did this until layering.md §7 "2a": that re-parented
   * a model out of its session's root.
   *
   * @param {object} ifcMesh the model root `Object3D`
   */
  addIfcModel(ifcMesh) {
    this.context.items.ifcModels.push(ifcMesh)
    this.context.items.pickableIfcModels.push(ifcMesh)
  }


  /**
   * Take a model out of both registries: the root it is under is detached
   * (viewer/rootAttachment.js). Leaves the model where it is in its root.
   *
   * @param {object} ifcMesh
   */
  removeIfcModel(ifcMesh) {
    for (const list of [this.context?.items?.ifcModels, this.context?.items?.pickableIfcModels]) {
      const at = list?.indexOf(ifcMesh) ?? -1
      if (at >= 0) {
        list.splice(at, 1)
      }
    }
  }


  /**
   * Fetch item properties via Conway. Mirrors the fork
   * `IfcManager.getProperties(modelID, id, indirect, recursive)`. Both
   * live call-sites (`CadView.jsx`) pass `(0, expressID)` only, so
   * `indirect` is dead today; kept for surface parity (attaches psets
   * when requested — Conway also exposes type/material props if a future
   * caller needs them).
   *
   * @param {number} modelID
   * @param {number} id Express ID.
   * @param {boolean} [indirect] also attach property sets.
   * @param {boolean} [recursive]
   * @return {Promise<object|null>}
   */
  async getProperties(modelID, id, indirect = false, recursive = false) {
    if (modelID === null || modelID === undefined || id === null || id === undefined) {
      return null
    }
    // None with one viewer for the page (open-t200 slice 2d): no idle engine
    // to read from, and every model reads its own properties.
    const manager = this.loader?.ifcManager
    if (!manager) {
      return null
    }
    const props = await manager.getItemProperties(modelID, id, recursive)
    if (indirect && props) {
      props.psets = await manager.getPropertySets(modelID, id, recursive)
    }
    return props
  }


  /**
   * Tear down: drop refs. The engines are the host's: the viewer's own is
   * released by Containers/viewer.js#disposeViewer, and each model's by its
   * session (session/modelSession.js), so nothing here closes one.
   *
   * @return {void}
   */
  dispose() {
    this.engine = null
    this.selector = null
    this.loader = null
    this.context = null
  }


  /**
   * Dead on the Conway-direct path — IFC loads route through
   * `Loader.js#findLoader` → `viewer.ifcLoader` (`ShareIfcLoader`), not
   * here. ShareViewer's (equally dead) public `loadIfcUrl` delegates to
   * this; throw a clear message rather than a confusing
   * `undefined is not a function` if it's ever reached.
   */
  loadIfcUrl() {
    throw new Error(
      'ShareIfc.loadIfcUrl: unsupported — IFC loads route through ' +
      'Loader.js → viewer.ifcLoader (ShareIfcLoader)')
  }


  /**
   * Dead on the Conway-direct path — see `loadIfcUrl`.
   */
  loadIfc() {
    throw new Error(
      'ShareIfc.loadIfc: unsupported — IFC loads route through ' +
      'Loader.js → viewer.ifcLoader (ShareIfcLoader)')
  }
}
