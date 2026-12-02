import {Box3, Group, Sphere, Vector3} from 'three'
import debug, {WARN} from '../utils/debug'
import {LOAD_PREVIEW_GROUP_KEY, PREVIEW_BASE_MATERIAL_KEY} from '../model/previewSelection'
import {LoadEvent, emitLoadEvent} from '../model/loadEvents'
import {ElementBoxes} from '../model/robustBounds'


/** Session lifecycle states (see class doc). */
export const SessionState = Object.freeze({
  IDLE: 'idle',
  PREVIEWING: 'previewing',
  ASSEMBLING: 'assembling',
  FINISHED: 'finished',
  ABORTED: 'aborted',
})


/**
 * Preview placements this many times the accumulated preview radius away
 * from its centre are dropped. See isPreviewOutlier_ — this defends the
 * camera follow against a preview channel that mis-places geometry, and
 * the multiple is enormous so that only a broken placement trips it.
 */
const PREVIEW_OUTLIER_FACTOR = 100
/** Accepted previews required before the test has anything to measure. */
const PREVIEW_OUTLIER_WARMUP = 32


/**
 * Format-neutral progressive-load session — the single owner of the
 * "what the user sees and reads while a model loads" instrumentation,
 * shared by every schema the conway loader speaks (IFC and STEP today).
 * The format loaders convert their stream (parse-time preview payloads,
 * durable pump batches) into three.js meshes and TRIGGER this session;
 * the session owns:
 *
 *  - the demand-preview group's lifecycle under the load's root (install
 *    on first mesh, dispose + remove at finish/abort),
 *  - the per-element world boxes of everything shown so far, which it
 *    hands to whoever follows the load, and the stray-preview guard,
 *  - the load's events on its root (model/loadEvents.js): `loadstart`,
 *    `loadbounds` per preview mesh or durable batch, `firstmesh`, and
 *    `loadend`. The camera follow and the paints are the viewer's, which
 *    listens (viewer/loadFollow.js; layering.md §4.6, slice 2a). A root
 *    nobody listens to moves no camera and paints nothing,
 *  - progress reporting: stage labels pass through to the load
 *    reporter, and the model summary lands on the report's Total line.
 *
 * States: idle → previewing (first mesh) → assembling (final build
 * running, follow still live) → finished (preview swapped out) or
 * aborted (load failed; same teardown, error stays with the caller).
 */
export default class ProgressiveLoadSession {
  /**
   * @param {object} args
   * @param {object|null} args.root the load's root (layering.md §4.3,
   *   `ctx.root`): the preview group goes under it and the load's events are
   *   dispatched on it; null disables the preview side entirely (reporting
   *   still works).
   * @param {Function} [args.onProgress] stage-label reporter.
   * @param {Function} [args.onFirstMesh] `() => void`, called once, when the
   *   load's first geometry is on screen (open-205 #2043: the caller lifts
   *   its loading overlay). Called whatever happens to the load afterwards;
   *   the caller decides whether the load is still the one it shows.
   * @param {object} [args.report] the load's reporter
   *   (loadProgress.js#LoadReporter): the first mesh's time and the model
   *   summary on the Total line go to it. None in a bare parse.
   */
  constructor({root = null, onProgress, onFirstMesh = null, report = null}) {
    this.state = SessionState.IDLE
    this.root = root
    this.onProgress = onProgress ?? null
    this.previewGroup = root !== null ? new Group() : null
    if (this.previewGroup !== null) {
      // How CadView's preview pick finds the group (previewSelection.js
      // #loadPreviewGroups) without walking the scene.
      // (`userData` defaulted for the mocked three.js some suites load.)
      this.previewGroup.name = 'bldrsLoadPreview'
      this.previewGroup.userData = this.previewGroup.userData ?? {}
      this.previewGroup.userData[LOAD_PREVIEW_GROUP_KEY] = true
    }
    this.hasAskedForFirstPaint = false
    this.onFirstMesh = onFirstMesh
    this.loadReport = report
    this.previewInstalled = false
    // Per-element world boxes — what the follow frames. Two stores because
    // they have different lifetimes: the preview group's boxes are rebuilt
    // when its coordination transform is stamped, the streamed ones only
    // append. Handed to the follow on every `loadbounds`, the same array.
    this.previewBoxes = new ElementBoxes()
    this.streamedBoxes = new ElementBoxes()
    this.elements = [this.previewBoxes, this.streamedBoxes]
    // Accepted-preview count: the outlier guard's warm-up gate.
    this.previewMeshCount = 0
    this.previewOutliers = 0
    // Running union of ACCEPTED preview boxes, for the outlier test.
    // Cheap to maintain (one box expand per mesh) unlike re-deriving
    // robust bounds, which is why the test lives here and not in the fit.
    this.previewUnion = new Box3()
    // Only with a root: without one nothing streams on screen, so there is
    // no load for a viewer to follow.
    this.hasEnded = this.root === null
    if (!this.hasEnded) {
      emitLoadEvent(this.root, LoadEvent.START, {load: this})
    }
  }


  /**
   * Report a load stage label to the progress reporter.
   *
   * @param {string} label
   */
  report(label) {
    if (this.onProgress) {
      this.onProgress(label)
    }
  }


  /**
   * Put the model summary onto the report's Total line.
   *
   * @param {Array<string>} parts e.g. ['vertices=12', 'units=m']
   */
  setSummary(parts) {
    try {
      if (parts.length > 0) {
        this.loadReport?.summary(parts.join(' '))
      }
    } catch (e) {
      debug(WARN).warn('load summary skipped:', e)
    }
  }


  /**
   * Add one preview mesh (matrix already stamped by the caller). The first
   * installs the group under the root. Never throws — a preview failure must
   * not break the load.
   *
   * @param {object} mesh three.js Mesh
   */
  addPreviewMesh(mesh) {
    if (this.previewGroup === null || this.state === SessionState.FINISHED ||
        this.state === SessionState.ABORTED) {
      return
    }
    try {
      // Computed once here and threaded through growUnion_ — the box
      // derivation (computeBoundingBox + matrix applies) is per-mesh
      // hot-path work a large model repeats thousands of times.
      const box = this.meshWorldBox_(mesh)
      if (this.isPreviewOutlier_(box)) {
        this.previewOutliers++
        if (this.previewOutliers === 1) {
          const centre = box.getCenter(new Vector3())
          console.warn(
            '[progressive] dropping mis-placed preview geometry at ' +
            `(${centre.x.toFixed(1)}, ${centre.y.toFixed(1)}, ${centre.z.toFixed(1)}) — ` +
            'the durable model does not place geometry there')
        }
        return
      }
      this.previewGroup.add(mesh)
      this.previewMeshCount++
      // First geometry on screen, for the GA `stats_firstMeshMs` timing.
      // Latches, so only the first mesh of the load is recorded.
      this.loadReport?.firstMesh()
      if (!this.previewInstalled) {
        this.previewInstalled = true
        this.root.add(this.previewGroup)
      }
      if (this.state === SessionState.IDLE) {
        this.state = SessionState.PREVIEWING
      }
      this.growUnion_(box)
      emitLoadEvent(this.root, LoadEvent.BOUNDS, {load: this, box, elements: this.elements})
      this.noteFirstMesh_()
    } catch (e) {
      debug(WARN).warn('preview mesh skipped:', e)
    }
  }


  /**
   * Track world-space bounds for geometry the caller renders OUTSIDE
   * the preview group (slice B1: the incremental durable batches).
   * The same `loadbounds` as addPreviewMesh, without the group membership.
   *
   * @param {Box3} box world-space bounds of the appended geometry
   */
  notifyBounds(box) {
    if (this.state === SessionState.FINISHED || this.state === SessionState.ABORTED ||
        !box || box.isEmpty()) {
      return
    }
    try {
      // Copies the six bounds out: the incremental builder hands over a
      // scratch box it reuses for the next instance.
      this.streamedBoxes.push(box)
      // The incremental builder's batches are on screen as soon as their
      // bounds are announced: the same first-geometry moment as above, for
      // the demand/streaming path that never calls addPreviewMesh.
      this.loadReport?.firstMesh()
      if (this.state === SessionState.IDLE) {
        this.state = SessionState.PREVIEWING
      }
      emitLoadEvent(this.root, LoadEvent.BOUNDS, {load: this, box, elements: this.elements})
      this.noteFirstMesh_()
    } catch (e) {
      debug(WARN).warn('bounds notify skipped:', e)
    }
  }


  /**
   * Stamp the preview group's model-level transform (the deferred-open
   * coordination contract makes this identity in practice, but the
   * batch path stamps it for exactness — mirroring the final build).
   * Rebuilds the preview boxes under the new transform and tells the
   * follow they moved.
   *
   * @param {Array<number>} matrixArr 16-element column-major matrix
   */
  stampCoordination(matrixArr) {
    const group = this.previewGroup
    if (group === null || !group.matrix || typeof group.matrix.fromArray !== 'function') {
      return
    }
    try {
      group.matrix.fromArray(matrixArr)
      group.matrixAutoUpdate = false
      this.rebuildUnion_()
      emitLoadEvent(this.root, LoadEvent.BOUNDS, {load: this, box: null, elements: this.elements, reframe: true})
    } catch (e) {
      debug(WARN).warn('preview coordination stamp failed:', e)
    }
  }


  /** Final model build begins — label only; the follow keeps running. */
  beginAssembly() {
    if (this.state === SessionState.PREVIEWING || this.state === SessionState.IDLE) {
      this.state = SessionState.ASSEMBLING
    }
    this.report('Assembling render mesh...')
  }


  /**
   * The final model is (about to be) installed: swap the preview out,
   * disposing per-mesh geometry/materials so the preview leaves no residue,
   * and end the load for its follower.
   */
  finish() {
    this.teardownPreview_()
    this.end_()
    this.state = SessionState.FINISHED
  }


  /** The load failed: same teardown as finish, terminal state aborted. */
  abort() {
    this.teardownPreview_()
    this.end_()
    this.state = SessionState.ABORTED
  }


  /** `loadend`, once. */
  end_() {
    if (this.hasEnded) {
      return
    }
    this.hasEnded = true
    emitLoadEvent(this.root, LoadEvent.END, {load: this})
  }


  /**
   * The load's first geometry: `firstmesh` (the viewer paints it at once)
   * and the caller's `onFirstMesh`. After the geometry's `loadbounds`, so
   * the follow has framed it before it paints.
   */
  noteFirstMesh_() {
    if (this.hasAskedForFirstPaint) {
      return
    }
    this.hasAskedForFirstPaint = true
    emitLoadEvent(this.root, LoadEvent.FIRST_MESH, {load: this})
    try {
      this.onFirstMesh?.()
    } catch (e) {
      debug(WARN).warn('first-mesh callback failed:', e)
    }
  }


  /**
   * Is this preview placed somewhere the model plainly is not?
   *
   * conway's parse-time preview channel can emit a placement with the
   * origin-coordination transform applied to geometry that is already
   * local, so the site offset is subtracted twice instead of cancelling.
   * On Snowdon (site at 417622, 78714, 238) that put 88 previews ~425km
   * out while the durable stream placed none of them there. The camera
   * follow frames the union, so it chased them and rendered the building
   * as a speck for the whole load.
   *
   * The stray filter in robustBounds cannot help: it is tuned for
   * "model + a few strays" and gives up past MAX_EXCLUDED_FRACTION (2%),
   * which 88 displaced elements exceed — that is why it reported
   * excluded=0 while framing a 318km sphere.
   *
   * Deliberately crude. Real geometry is never 100x the model's own
   * radius from its centre, so this cannot fire on a legitimate outlying
   * wing, crane or antenna; it only catches a placement that is wrong.
   * Durable bounds are never tested — that stream is authoritative.
   *
   * @param {Box3|null} box the candidate's world bounds
   * @return {boolean}
   */
  isPreviewOutlier_(box) {
    if (box === null || this.previewMeshCount < PREVIEW_OUTLIER_WARMUP ||
        this.previewUnion.isEmpty()) {
      return false
    }
    const sphere = new Sphere()
    this.previewUnion.getBoundingSphere(sphere)
    if (!(sphere.radius > 0) || !Number.isFinite(sphere.radius)) {
      return false
    }
    return box.getCenter(new Vector3()).distanceTo(sphere.center) >
      sphere.radius * PREVIEW_OUTLIER_FACTOR
  }


  /**
   * Record one preview mesh's world bounds.
   *
   * @param {Box3|null} box the mesh's world bounds, computed by the
   *   caller (addPreviewMesh already derives it for the outlier test —
   *   deriving it twice doubled the hot path's bounds work)
   */
  growUnion_(box) {
    if (box === null) {
      return
    }
    this.previewUnion.union(box)
    this.previewBoxes.push(box)
  }


  /**
   * Recompute the preview group's boxes from scratch (its transform
   * changed). Only these move with it; the streamed instance boxes
   * arrived in scene space already.
   */
  rebuildUnion_() {
    this.previewBoxes.clear()
    // The outlier test measures against the same transform the boxes are
    // in, so this has to be rebuilt with them or a coordination stamp
    // would leave it comparing across frames.
    this.previewUnion.makeEmpty()
    if (this.previewGroup === null) {
      return
    }
    for (const child of this.previewGroup.children) {
      const box = this.meshWorldBox_(child)
      if (box !== null) {
        this.previewBoxes.push(box)
        this.previewUnion.union(box)
      }
    }
  }


  /**
   * A mesh's bounds in scene space (its own matrix composed with the
   * preview group's stamped transform).
   *
   * @param {object} mesh
   * @return {Box3|null}
   */
  meshWorldBox_(mesh) {
    const geometry = mesh.geometry
    if (!geometry || typeof geometry.computeBoundingBox !== 'function') {
      return null
    }
    if (geometry.boundingBox === null || geometry.boundingBox === undefined) {
      geometry.computeBoundingBox()
    }
    const bounds = geometry.boundingBox
    if (!bounds || bounds.isEmpty()) {
      return null
    }
    const box = bounds.clone()
    if (mesh.matrix) {
      box.applyMatrix4(mesh.matrix)
    }
    if (this.previewGroup !== null && this.previewGroup.matrixAutoUpdate === false) {
      box.applyMatrix4(this.previewGroup.matrix)
    }
    return box
  }


  /** Remove the preview group and dispose its meshes' GPU resources. */
  teardownPreview_() {
    // Preview geometry and materials are SHARED across meshes by design:
    // parsePreviewMesh pools materials by rgba, keys payload geometry by
    // geometryExpressID for mapped reuse, and every aabb imposter
    // instances one unit cube. So disposal collects UNIQUE resources
    // from every preview object and frees each once — the pre-imposter
    // per-child dispose would hit shared ones repeatedly, and dropping
    // disposal outright (this PR's interim state) retained up to the
    // preview byte cap of uploaded WebGL buffers per load until page
    // refresh (Codex review on #1753). The caches themselves are
    // per-load Maps in ShareIfcLoader.parse, so nothing re-uses these
    // instances after finish/abort.
    const geometries = new Set()
    const materials = new Set()
    const retire = (obj) => {
      if (obj.geometry !== undefined && obj.geometry !== null) {
        geometries.add(obj.geometry)
      }
      // A preview mesh painted as selected (previewSelection.js) wears the
      // viewer's selection material, which outlives the load: dispose the
      // mesh's own material instead.
      const own = obj.userData?.[PREVIEW_BASE_MATERIAL_KEY] ?? obj.material
      const mats = Array.isArray(own) ? own : [own]
      for (const material of mats) {
        if (material !== undefined && material !== null) {
          materials.add(material)
        }
      }
    }
    // Imposters must not survive the durable model. Pull any aabb
    // wire cubes off the root first — they can leave the preview
    // group (outlier eviction) and would otherwise stay after finish.
    if (this.root !== null && typeof this.root.traverse === 'function') {
      const strays = []
      this.root.traverse((obj) => {
        if (obj.userData && obj.userData.aabbImposter) {
          strays.push(obj)
        }
      })
      for (const obj of strays) {
        retire(obj)
        obj.removeFromParent?.()
      }
    }
    if (this.previewGroup !== null && this.previewInstalled) {
      try {
        const group = this.previewGroup
        while (group.children.length > 0) {
          const child = group.children[0]
          retire(child)
          group.remove(child)
        }
        this.root.remove(group)
      } catch (e) {
        debug(WARN).warn('demand preview teardown failed:', e)
      }
      this.previewInstalled = false
    }
    for (const geometry of geometries) {
      geometry.dispose?.()
    }
    for (const material of materials) {
      material.dispose?.()
    }
  }
}
