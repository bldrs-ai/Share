import {BoxGeometry, Group} from 'three'
import debug from '../utils/debug'
import {requestPaint} from '../utils/paintRequest'


// Share extension → Spark SplatFileType enum value (see
// @sparkjsdev/spark defines.d.ts). String literals instead of the enum
// itself so this module carries no static spark import — spark (~5MB
// pre-minify: renderer + inlined wasm sorter) loads only when a splat
// model is actually opened, via the dynamic import below.
// '.sog' is PlayCanvas's single-file SOG bundle, a zip — Spark calls
// that PCSOGSZIP (bare-meta.json PCSOGS is multi-file and out of scope,
// see #1726).
const SPARK_FILE_TYPE_BY_EXT = {
  ksplat: 'ksplat',
  ply: 'ply',
  sog: 'pcsogszip',
  splat: 'splat',
  spz: 'spz',
}


/** Extensions routed to the splat loader, in Filetype.supportedTypes form. */
export const splatTypes = Object.keys(SPARK_FILE_TYPE_BY_EXT)


let sparkModulePromise = null
// The resolved module, kept for the synchronous fixup below — it only
// runs after a parse has awaited the import, so this is always set by
// then.
let spark = null


/** @return {Promise<object>} the spark module namespace */
function loadSpark() {
  if (sparkModulePromise === null) {
    sparkModulePromise = import('@sparkjsdev/spark').then((module) => {
      spark = module
      return module
    }).catch((importError) => {
      // Never cache a rejected import: the ~5MB chunk failing once on a
      // flaky network would otherwise fail every later splat open in the
      // session with the same stale error. Clearing the slot lets the
      // next open retry the fetch.
      sparkModulePromise = null
      throw importError
    })
  }
  return sparkModulePromise
}


/**
 * Loader for Gaussian splat formats, conforming to the async
 * `parse(ArrayBuffer)` shape `readModel` drives (like ShareIfcLoader,
 * unlike three's url-oriented Loader.load). Backed by Spark's
 * `SplatMesh`, which decodes the bytes off-thread and implements the
 * standard three `raycast()` — so Picker selection and PlaceMark
 * annotation raycasts work with no splat-specific pick path.
 *
 * @param {string} extension a key of SPARK_FILE_TYPE_BY_EXT
 * @return {object} loader with async parse(ArrayBuffer) → SplatMesh
 */
export function newSplatLoader(extension) {
  return {
    parse: async function(modelData) {
      const {SplatMesh} = await loadSpark()
      const fileBytes = modelData instanceof Uint8Array ? modelData : new Uint8Array(modelData)
      // fileType undefined lets spark sniff the bytes (e.g. an
      // extension-less upload content-typed by Filetype's magic checks
      // would still land here with a known extension, but keep the
      // fallback for safety).
      const fileType = SPARK_FILE_TYPE_BY_EXT[extension]
      const mesh = new SplatMesh({fileBytes, fileType})
      // SplatMesh construction is sync; decode readiness is exposed as
      // a promise. Await it so parse errors (corrupt file, wrong
      // format) reject here and surface through load()'s normal error
      // path instead of as a blank scene.
      await mesh.initialized
      return mesh
    },
  }
}


/**
 * Fixup callback wrapping a decoded SplatMesh into the Group shape
 * convertToShareModel expects (matches stlToThree/xyzToThree).
 *
 * Three splat-specific adaptations:
 * - orientation: 3DGS training data uses the COLMAP/OpenCV y-down
 *   convention, so rotate π about X into three's y-up world (same
 *   correction spark's own examples apply).
 * - bounds: SplatMesh is geometry-less (splat data lives in textures;
 *   SparkRenderer draws it), so `Box3.setFromObject` — the basis of
 *   fit-to-frame, camera limits and shadow fitting — would see an
 *   empty box. Stash a bounds-proxy BoxGeometry on the root Group:
 *   `Box3.expandByObject` reads `.geometry.boundingBox` off any
 *   Object3D, and a Group is never rendered or raycast, so the proxy
 *   contributes bounds and nothing else. It also satisfies
 *   readModel's `model.geometry` hoist.
 * - rendering: splats draw through a scene-level SparkRenderer, which the
 *   load's root brings with it as its view resources (`root.userData.view`,
 *   layering.md §4.6): the viewer that shows the root adds it at attach and
 *   takes it away at detach. It is kept out of the model group because it's a
 *   Mesh, and its internal quad would pollute the model's bounds.
 *
 * @param {object} mesh spark SplatMesh from newSplatLoader#parse
 * @param {object} viewer unused (the fixup signature, Loader.js#readModel)
 * @param {object} [options]
 * @param {object|null} [options.root] the load's root, which carries the
 *   SparkRenderer's view resources; none in a bare parse
 * @return {Group}
 */
export default function splatsToThree(mesh, viewer, {root: sessionRoot = null} = {}) {
  const root = new Group()
  mesh.name = 'Gaussian splats'
  mesh.modelID = 0
  mesh.rotation.x = Math.PI
  mesh.updateMatrix()
  root.add(mesh)
  root.mesh = mesh
  try {
    const bounds = mesh.getBoundingBox().applyMatrix4(mesh.matrix)
    if (!bounds.isEmpty()) {
      const proxy = new BoxGeometry(
        Math.max(bounds.max.x - bounds.min.x, Number.EPSILON),
        Math.max(bounds.max.y - bounds.min.y, Number.EPSILON),
        Math.max(bounds.max.z - bounds.min.z, Number.EPSILON),
      )
      proxy.translate(
        (bounds.min.x + bounds.max.x) / 2,
        (bounds.min.y + bounds.max.y) / 2,
        (bounds.min.z + bounds.max.z) / 2,
      )
      proxy.computeBoundingBox()
      root.geometry = proxy
    }
  } catch (e) {
    // Framing degrades to defaults; the model still renders.
    debug().warn('splatsToThree: could not compute splat bounds:', e)
  }
  if (sessionRoot) {
    sessionRoot.userData.view = sparkRendererView()
  }
  return root
}


/**
 * The SparkRenderer's name. It is the one thing a viewer adds to its scene
 * for a root outside the root: a renderer helper, not model content. The test
 * that pins the rule allows it by this name (sessionRoot.fixture.js).
 */
export const SPARK_RENDERER_NAME = 'bldrsSparkRenderer'


/**
 * A splat root's view resources (`root.userData.view`, layering.md §4.6):
 * the SparkRenderer that accumulates and draws every SplatMesh each frame
 * (SplatMesh alone renders nothing). It hooks the viewer's rAF loop via
 * onBeforeRender, so the render loop needs no change. Built per attach,
 * because it is bound to the viewer's renderer, and disposed at detach; a
 * viewer shows one root, so one per scene. No-op in renderer-less contexts
 * (jsdom tests), or before spark has loaded.
 *
 * Under render on demand, Spark sorts splats in its own worker and shows each
 * sort on a later frame, a change no call of ours can ask for: while the root
 * is attached the viewer keeps painting every frame
 * (three/renderDemand.js#keepPainting), and lets go at detach.
 *
 * @return {object} `{attach(viewer), detach(viewer), dispose()}`
 */
export function sparkRendererView() {
  let sparkRenderer = null
  let releasePainting = null
  return {
    attach(viewer) {
      const renderer = viewer?.context?.getRenderer?.()
      const scene = viewer?.context?.getScene?.()
      if (!renderer || !scene || spark === null || sparkRenderer !== null) {
        return
      }
      sparkRenderer = new spark.SparkRenderer({renderer, onDirty: requestPaint})
      sparkRenderer.name = SPARK_RENDERER_NAME
      scene.add(sparkRenderer)
      releasePainting = viewer.context.getRenderDemand?.()?.keepPainting?.() ?? null
    },
    detach() {
      releasePainting?.()
      releasePainting = null
      if (sparkRenderer !== null) {
        sparkRenderer.removeFromParent()
        sparkRenderer.dispose?.()
        sparkRenderer = null
      }
    },
    dispose() {
      // Everything it holds is the renderer's, freed at detach.
      this.detach()
    },
  }
}
