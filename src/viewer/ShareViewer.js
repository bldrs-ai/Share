// Slice 5d.4 removed the `web-ifc-viewer` fork: the IFC namespace
// (`this.IFC`) is now the in-repo Conway-backed `ShareIfc`, so no bare
// fork import remains. The Jest harness registers its sub-mocks
// (`./ifc/ShareIfc`, `./three/context`, IfcHighlighter, …) from the test
// files that import it before the component under test — see
// `__mocks__/shareViewerTestHarness.js` for the load-order rationale.
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  ColorManagement,
  EquirectangularReflectionMapping,
  LinearSRGBColorSpace,
  Mesh,
  PCFShadowMap,
  PlaneGeometry,
  PMREMGenerator,
  ShadowMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three'
import {LOOKS, DEFAULT_LOOK, forEachLookManagedMaterial} from '../model/looks'
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js'
import Clipper from './three/Clipper'
import IfcHighlighter from './three/IfcHighlighter'
import IfcIsolator from './three/IfcIsolator'
import CustomPostProcessor from './three/CustomPostProcessor'
import Selector from './three/Selector'
import ShareIfcLoader from '../loader/ShareIfcLoader'
import {robustBoundsFor} from '../model/robustBounds'
import ShareIfc from './ifc/ShareIfc'
import {IfcContext} from './three/context'
import ThreeContext from './three/ThreeContext'
import debug, {WARN} from '../utils/debug'
import {occurrencePathKey} from '../utils/occurrencePaths'
import {modelHasCapability} from '../model/ShareModel'
import {paintPreviewSelection} from '../model/previewSelection'
import {paintStreamingSelection, streamingTablesModel} from '../model/streamingBatchPick'
import {RootAttachment} from './rootAttachment'
import {isLookOn} from '../model/lookMode'
import {isSoftwareRenderer} from './three/softwareRenderer'
import {gtagEvent} from '../privacy/analytics'
import {MotionAO} from './motionAO'
import {ViewerAntialiasing} from './antialiasing'
import {getAntialiasing} from './display/antialiasMode'
import LightingGui from './three/LightingGui'
import {requestPaint} from './three/renderDemand'
import {viewerCounts} from './viewerCounts'
import {expressIdOfFace} from '../engine/ShareIfcManager'
import {
  applyBatchedInstancePreselection,
  applyBatchedInstanceSelection,
  applyBatchedPreselection,
  applyBatchedSelection,
  clearBatchedPreselection,
  clearBatchedSelection,
  isBatchedModel,
  resolveBatchedHighlight,
} from '../model/batchedHighlight'
import {batchEditRevision} from '../model/batchedEdit'
import {eachBatch} from '../model/batchedModel'


// Minimum index-buffer capacity for the preselection pool. 256 u32
// entries ≈ 85 triangles — covers the vast majority of single-
// PlacedGeometry instances without growing the buffer on first hover.
const MIN_PRESELECTION_INDEX_CAP = 256


// PMREM blur (radians) for the procedural env map (§6e). A touch of blur
// softens the RoomEnvironment studio into smooth image-based lighting.
// Live-tunable via the `?feature=look` GUI (LightingGui).
const ENV_MAP_BLUR = 0.04


// Default env-map intensity (§6e) — derived from the Neutral look (single
// source of truth: src/model/looks.js LOOKS.neutral). Scales the gradient
// studio IBL contribution (`scene.environmentIntensity`); `applyLook`
// overrides it on a render-mode toggle. Also live-tunable via `?feature=look`.
const ENV_MAP_INTENSITY = LOOKS.neutral.envIntensity


// Default IBL environment (§6e). 'gradient' is the procedural studio gradient
// (see makeGradientEquirectTexture); 'room' is three's RoomEnvironment; 'none'
// disables IBL. Swappable live via the `?feature=look` GUI.
const DEFAULT_ENV_TYPE = 'gradient'


// Procedural studio-gradient env texture params (§6e). A vertical sky→ground
// gradient on a tiny canvas, prefiltered by PMREM into the IBL map.
const GRADIENT_TEX_WIDTH = 16
const GRADIENT_TEX_HEIGHT = 256
const GRADIENT_HORIZON_STOP = 0.5
const GRADIENT_SKY_COLOR = '#e9eef3'
const GRADIENT_HORIZON_COLOR = '#c2c6ca'
const GRADIENT_GROUND_COLOR = '#33373b'


/**
 * Build a vertical-gradient equirectangular texture for the procedural
 * "studio" IBL (§6e) — a light cool sky fading to a darker ground. Zero-asset
 * (a 2D canvas, no HDR/network), so it ships without a dependency. PMREM
 * prefilters it into the env map; the vertical falloff gives soft top-down
 * lighting + natural grounding (down-facing surfaces get less light) that the
 * flatter RoomEnvironment lacks.
 *
 * @return {CanvasTexture}
 */
function makeGradientEquirectTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = GRADIENT_TEX_WIDTH
  canvas.height = GRADIENT_TEX_HEIGHT
  const ctx = canvas.getContext('2d')
  const gradient = ctx.createLinearGradient(0, 0, 0, GRADIENT_TEX_HEIGHT)
  gradient.addColorStop(0, GRADIENT_SKY_COLOR)
  gradient.addColorStop(GRADIENT_HORIZON_STOP, GRADIENT_HORIZON_COLOR)
  gradient.addColorStop(1, GRADIENT_GROUND_COLOR)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, GRADIENT_TEX_WIDTH, GRADIENT_TEX_HEIGHT)
  const texture = new CanvasTexture(canvas)
  texture.mapping = EquirectangularReflectionMapping
  texture.colorSpace = SRGBColorSpace
  texture.needsUpdate = true
  return texture
}


// Contact-shadow / ground params (§6e). The model casts onto a transparent
// ShadowMaterial ground plane fitted to its bounds, with the key light as the
// caster. The factors are relative to the model's bounding box so one rig
// works across model scales (unit GLBs to metre-scale IFC). See groundModel.
const SHADOW_MAP_SIZE = 2048
const GROUND_SIZE_FACTOR = 4
const KEY_LIGHT_DISTANCE_FACTOR = 1.5
const SHADOW_NEAR_FACTOR = 0.1
const SHADOW_FAR_FACTOR = 10
const SHADOW_NORMAL_BIAS_FACTOR = 0.01
const DEFAULT_SHADOW_OPACITY = 0.35


/** A `raycast` that hits nothing, for decoration meshes. */
function noRaycast() {
  // Intentionally empty: adds no intersections.
}


/**
 * @param {number} n
 * @return {number} smallest power of 2 ≥ n.
 */
function nextPow2(n) {
  let p = 1
  while (p < n) {
    p <<= 1
  }
  return p
}
import {areDefinedAndNotNull} from '../utils/assert'
import {earthLayerFor} from './earth/earthLayer'


// Slice 5e (design/new/viewer-replacement.md): enable three's r152+
// automatic sRGB↔linear color management (the r184 default). Bldrs ran
// with it OFF through the r135→r184 bump as a pixel-for-pixel compat hold;
// 5e turns it back on as the first, smallest step toward the modern color
// pipeline. Set at module load, before any three object is constructed, so
// the renderer/scene/materials all see managed mode. On today's flat IFC
// lighting this is a slight, accepted shift; managed color mainly pays off
// later with an env map + PBR materials + tone mapping (§6e).
//
// Deliberately the ONLY color change in this slice: everything else stays
// at the production values — `outputColorSpace` keeps `LinearSRGBColorSpace`
// (see the constructor) and the scene lights keep their `×π` intensities —
// so the visible delta is just managed color.
ColorManagement.enabled = true


/* eslint-disable jsdoc/no-undefined-types */
/**
 * ShareViewer — the top-level viewer facade for Bldrs Share.
 *
 * Slice 5c flipped this from `extends IfcViewerAPI` to composition;
 * slice 5d.3 dropped the `new IfcViewerAPI()` call too. ShareViewer
 * now instantiates the three pieces it actually uses directly:
 *
 *   1. `IfcContext` — vendored at `src/viewer/three/context/` (was
 *      `web-ifc-viewer/dist/components/context/context.js`).
 *   2. `ShareIfc` — the in-repo Conway-backed IFC namespace (slice
 *      5d.4, replaced the fork's `IfcManager`). Constructs Conway's
 *      `ConwayEngine` and exposes the `loader.ifcManager` /
 *      `selector` / `getProperties` / `addIfcModel` surface live code
 *      reads off `this.IFC`. Dropping it removed the last
 *      `web-ifc-viewer` import.
 *
 * Clipping no longer touches the fork — slice 5d.2 routed every model
 * (IFC + GLB) through the in-repo `MeshClipper` behind `this.clipper`.
 *
 * Property surface (stable since slice 5c):
 *   - `this.IFC` — in-repo `ShareIfc` (Conway-backed IFC namespace)
 *   - `this.context` — ThreeContext wrapping our vendored IfcContext
 *   - `this.clipper` — in-repo `Clipper` (MeshClipper-backed)
 *   - `this.selector` — local `Selector` facade over `IFC.selector`
 *   - `this.ifcLoader` — `ShareIfcLoader` (Conway-direct IFC parse)
 *   - `this.isolator`, `this.highlighter`, `this.postProcessor` — local
 *     plugins constructed here.
 */
export class ShareViewer {
  // TODO: might be useful if we used a Set as well to handle large selections,
  // but for now array is more performant for small numbers
  _selectedExpressIds = []
  // Conway-direct selection / preselection slots. Tracked as class
  // fields so the `_clearXxx` helpers don't need defensive
  // initialisation on first call. Mutated in place by the
  // `_setConwayXxxFrom*` helpers; the previous slot's subsets are
  // removed from scene + highlighter + disposed before the new ones
  // land. See §3b.ii of design/new/viewer-replacement.md.
  _conwaySelectionSubsets = []
  // Reusable preselection mesh pool — see `_setConwayPreselectionFromHit`.
  // Hover at interactive rates churns through subset meshes; the pool
  // keeps one Mesh/BufferGeometry/Uint32Array alive across calls and
  // updates the index buffer in place rather than allocating per hover.
  _conwayPreselectionPool = null
  // Whether the batched hover is a recolour (the preselection layer) rather
  // than the hover overlay's draw (three/hoverOverlay.js, on by default): the overlay
  // falls back to recolouring a hover it can't draw, and the next hover it
  // can draw must take that recolour off first.
  _isHoverRecoloured = false
  // Whether the hover showing was painted by a full paint `_askForHoverPaint`
  // asked for, so taking it off needs one too (with the hover overlay only).
  _isHoverPaintedInFull = false
  // Whether the hover showing is a tree row's preview (`previewTreeRow`),
  // so `clearTreeRowPreview` takes off only its own and never a hover the
  // scene's picker has put up since.
  _isRowPreviewShown = false
  // The Render panel (LightingGui), built the first time the debug dock
  // mounts it (`mountLookPanel`; debugPanels.js has when it's shown).
  _lookGui = null
  // Set by dispose(), so a dock mount that lands later doesn't build on a
  // viewer whose context is gone.
  _isDisposed = false
  // The session root this viewer shows, from attach to detach
  // (viewer/rootAttachment.js), or null.
  _attachment = null
  // The first session root this viewer showed, for identity only: a later
  // open's root shows in a kept viewer (isKeptFor). Weak, because the kept
  // viewer outlives that open, and a strong reference here would keep its
  // root and whatever its `userData` still holds past the session's close
  // (modelSwitchMemory.spec.ts collects the model and checks).
  _firstRootRef = null
  // Current IBL environment selection + PMREM blur, tracked so the
  // `?feature=look` GUI can rebuild the env on a type swap or blur change
  // without losing the other setting.
  _envType = DEFAULT_ENV_TYPE
  _envBlur = ENV_MAP_BLUR
  // Contact-shadow ground plane (ShadowMaterial), fitted per model in
  // `groundModel`. Null until built (renderer present). `_shadowEnabled`
  // gates visibility so the look's setting (and the Render panel's toggle)
  // survives model reloads. Starts as the default look's.
  _groundPlane = null
  // The Earth under the grounded model (`?feature=earth`), or null.
  _earth = null
  // The model whose Earth guest failed, so it isn't asked again (_syncEarth).
  _earthFailedFor = null
  // Whether the user wants the Earth drawn (the layers control). The viewer's,
  // not a model's: hidden stays hidden for the next located model.
  _earthShown = true
  // The layers control's view of the Earth, replaced (never mutated) on each
  // change so it can be a useSyncExternalStore snapshot (earthState).
  _earthState = {available: false, shown: true, credits: []}
  _earthListeners = new Set()
  _shadowEnabled = LOOKS[DEFAULT_LOOK].shadow === true
  // The shadow's set darkness (the Render panel's opacity), and the share of
  // it shown now: MotionAO fades the shadow on AO's tween (`setShadowLevel`).
  _shadowOpacity = DEFAULT_SHADOW_OPACITY
  _shadowLevel = 1
  // Current render "look" (LOOKS key). Applied by `applyLook` and persisted by
  // the profile-menu toggle; the default is also baked into the construction
  // constants so the first paint is correct before any apply call.
  _currentLook = DEFAULT_LOOK
  /**
   * @param {object} options - Configuration options
   */
  constructor(options) {
    // Slice 5d.3: stop instantiating `new IfcViewerAPI(options)`. Build
    // the three pieces we actually need ourselves:
    //
    //   1. `IfcContext` — vendored at `src/viewer/three/context/`
    //      (was `web-ifc-viewer/dist/components/context/context.js`).
    //      Owns the render loop, scene, camera, renderer, mouse,
    //      raycaster, animator. Fork-side `IfcGrid` / `IfcAxes` /
    //      `PlanManager` / `SectionFillManager` / `IfcDimensions` /
    //      `Edges` / `ShadowDropper` / `EdgeProjector` / `DXFWriter` /
    //      `PDFWriter` / `GLTFManager` / `SelectionWindow` — built but
    //      unused before — are gone from the bundle.
    //   2. `ShareIfc` — in-repo Conway-backed IFC namespace (slice 5d.4,
    //      was the fork's `IfcManager`). Holds `IFC.loader.ifcManager`
    //      (a `ShareIfcManager` over the viewer's ConwayEngine), a material-slot
    //      `IFC.selector`, plus `getProperties` / `addIfcModel` /
    //      `setWasmPath` / `dispose`. No `web-ifc-viewer` import remains.
    //
    // Slice 5d.2 dropped the fork's `IfcClipper`: clipping now runs
    // through the in-repo `MeshClipper` (via `this.clipper`), so the
    // Q/W shortcut + drag UX no longer depend on the fork.
    //
    // ThreeContext continues to wrap IfcContext (the consumer-facing
    // surface — `getScene`, `getCameraControls`, `getNormalizedMouse…`,
    // `setRenderUpdate`, …); only what it wraps changed (was fork
    // node_modules IfcContext, now our vendored copy).
    const ifcContext = new IfcContext(options)
    this.context = new ThreeContext(ifcContext)
    viewerCounts.builds++
    // Slice 5d.4: in-repo Conway-backed IFC namespace (was the fork's
    // `IfcManager` via `makeForkIfc(ifcContext)`).
    // Its engine is the viewer build's idle ConwayEngine, a lease the
    // caller holds (Containers/viewer.js#initViewer): the viewer owns none
    // (design/tracks/open-t200/layering.md slice 1b).
    this.IFC = new ShareIfc(ifcContext, {engine: options?.engine ?? null})
    // Install `ShareIfcLoader` at the top-level `viewer.ifcLoader` slot
    // (slice 5d.1). It owns the Conway-direct `parse(buffer)` entry point
    // `Loader.js#findLoader` reads for `case 'ifc'`; each load's engine is a
    // lease the load's port acquires. Kept distinct from `viewer.IFC.loader`
    // — which since 5d.4 is ShareIfc's own `ShareIfcManager` (Conway-backed),
    // not a wit-three IFCLoader.
    this.ifcLoader = new ShareIfcLoader({ifc: this.IFC})
    const renderer = this.context.getRenderer()
    const scene = this.context.getScene()
    const camera = this.context.getCamera()
    // The whole §6e look — PBR materials + gradient studio IBL + tone-mapping
    // + retuned lights + AO + the Display menu's Neutral/Flat choice — is one
    // decision, `isLookOn()` (lookMode.js): on by default, off with
    // `?feature=disableLook` or the `disableLook` rollback.
    //   · look ON: leave `outputColorSpace` at the r184 default (SRGBColorSpace)
    //     so the filmic tone-map (CustomPostProcessor, in the composer) writes
    //     gamma-encoded output, and build the gradient env map for image-based
    //     lighting (scaled by `environmentIntensity`; scene.js dials the direct
    //     lights down to compensate).
    //   · look OFF: restore the legacy `LinearSRGBColorSpace` output and skip
    //     the env map — the pre-§6e pipeline.
    // Env build no-ops in tests where getRenderer() returns undefined.
    if (isLookOn()) {
      // On the next task, not here. PMREM prefiltering is ~1 s of GPU work
      // under a software rasteriser (CI's SwiftShader; milliseconds on a
      // GPU), and a viewer can be disposed right after it's built (CadView
      // re-inits on mount): built inline, the first viewer's env was then
      // flushed by `forceContextLoss` on dispose, ~1.2 s spent on a viewer
      // nobody sees (#2167 load profile). The scene is still empty here, so
      // the env arriving a task later changes nothing on screen; the scene
      // probe sees `scene.environment` change and paints.
      setTimeout(() => {
        if (!this._isDisposed) {
          this._buildEnvironment(this._envBlur, this._envType)
        }
      }, 0)
      if (renderer) {
        scene.environmentIntensity = ENV_MAP_INTENSITY
      }
    } else if (renderer) {
      renderer.outputColorSpace = LinearSRGBColorSpace
    }
    this._createGroundPlane()
    this.postProcessor = new CustomPostProcessor(renderer, scene, camera)
    // Its buffers follow the canvas's size and pixel ratio from here on.
    this.context.setFrameComposer?.(this.postProcessor.getComposer)
    // Antialiasing (#2525; display/antialiasMode.js): multisampling and edge
    // smoothing, each off, at rest or always. The setting is applied below,
    // once the outline passes exist; MotionAO tells it when the camera rests.
    this.antialiasing = new ViewerAntialiasing(this.postProcessor, {
      maxSamples: renderer?.capabilities?.maxSamples ?? 0,
      getHoverOverlay: () => this.highlighter?.hoverOverlay ?? null,
    })
    // Drop AO, and freeze the contact shadow's map, while the camera moves,
    // before motion residency cuts any geometry (motionAO.js). Built with the
    // post processor, which owns AO.
    this._motionAO = new MotionAO(this.postProcessor, {
      shadow: this,
      controls: this.context.getCameraControls?.() ?? null,
      onFrame: (fn) => this.context.onFrame?.(fn) ?? null,
      renderDemand: this.context.getRenderDemand?.() ?? null,
      shadowMap: this.context.getRenderer?.()?.shadowMap ?? null,
      antialiasing: this.antialiasing,
    })
    this.highlighter = new IfcHighlighter(this.context, this.postProcessor)
    if (this.highlighter.hoverOverlay) {
      // The overlay turned itself off after a failure (hoverOverlay.js
      // `fail_`): drop the dedup so the next pick recolours the hover.
      this.highlighter.hoverOverlay.onDisabled = () => {
        this._lastBatchedPreselectKey = undefined
      }
    }
    this.isolator = new IfcIsolator(this.context, this)
    // Selector — §3c.iv facade over `IFC.selector`. Every call-site that
    // poked at `viewer.IFC.selector.X` routes through `viewer.selector.X`.
    // Since 5d.4 the backing `IFC.selector` is ShareIfc's material-slot
    // stub (the live remnant of the fork selector — the two shared
    // overlay materials); picking runs through IfcInstanceMap. Phase 5's
    // IfcModelService-backed `Selection` plugin is the destination.
    this.selector = new Selector(this.IFC?.selector)
    // Clipper — the in-repo cut-plane plugin. Slice 5d.2 dropped the
    // fork's `IfcClipper`; every model (IFC + GLB) now clips through the
    // single `MeshClipper` this facade builds per `setModel`. Call-sites
    // call `viewer.clipper.X` and never branch on model type.
    this.clipper = new Clipper(this)
    // After the highlighter and isolator have added their outline passes, so
    // edge smoothing is built last (it stays last: CustomPostProcessor
    // #createOutlineEffect inserts before it).
    this.antialiasing.setSetting(getAntialiasing())
  }


  /**
   * Apply an antialiasing setting (the Display menu; display/
   * antialiasMode.js#setAntialiasing keeps it for the device).
   *
   * @param {object} setting `{multisample, post}`, each 'off' | 'rest' | 'always'
   */
  setAntialiasing(setting) {
    this.antialiasing?.setSetting(setting)
  }


  /**
   * Build (or rebuild) the image-based-lighting environment. PMREM
   * pre-filters the chosen source into the cube-UV env map three samples for
   * PBR diffuse + specular:
   *   - 'gradient' (default): the zero-asset procedural studio gradient.
   *   - 'room': three's RoomEnvironment (PMREM `sigma` pre-blur applies here).
   *   - 'none': no IBL.
   *
   * Disposes the previous env texture first so repeated calls (the
   * `?feature=look` type/blur controls) don't leak GPU memory. Deliberately
   * does NOT touch `scene.environmentIntensity` — set once at construction and
   * owned by the GUI thereafter, so rebuilds preserve intensity. No-op
   * without a renderer (the Jest context mock returns undefined).
   *
   * @param {number} sigma PMREM pre-blur in radians (RoomEnvironment only)
   * @param {string} type 'gradient' | 'room' | 'none'
   */
  _buildEnvironment(sigma, type) {
    const renderer = this.context.getRenderer()
    if (!renderer) {
      return
    }
    const scene = this.context.getScene()
    const previous = scene.environment
    if (type === 'none') {
      scene.environment = null
    } else {
      const pmrem = new PMREMGenerator(renderer)
      if (type === 'room') {
        scene.environment = pmrem.fromScene(new RoomEnvironment(), sigma).texture
      } else {
        const gradientTex = makeGradientEquirectTexture()
        scene.environment = pmrem.fromEquirectangular(gradientTex).texture
        gradientTex.dispose()
      }
      pmrem.dispose()
    }
    if (previous) {
      previous.dispose()
    }
  }


  /**
   * Rebuild the env map at a new PMREM blur (RoomEnvironment only). Public
   * entry for the `?feature=look` GUI's blur slider; preserves type +
   * `environmentIntensity`.
   *
   * @param {number} sigma PMREM pre-blur in radians
   */
  setEnvironmentBlur(sigma) {
    this._envBlur = sigma
    this._buildEnvironment(sigma, this._envType)
    requestPaint()
  }


  /**
   * Swap the IBL environment source. Public entry for the `?feature=look`
   * GUI's env-type selector; preserves blur + `environmentIntensity`.
   *
   * @param {string} type 'gradient' | 'room' | 'none'
   */
  setEnvironmentType(type) {
    this._envType = type
    this._buildEnvironment(this._envBlur, type)
    requestPaint()
  }


  /**
   * Create the contact-shadow ground plane (transparent ShadowMaterial — only
   * visible where the model's shadow lands) and enable shadow maps on the
   * renderer. Added to the scene invisible; `groundModel` fits + reveals it
   * per loaded model. Not registered in the pickable lists, so the raycaster
   * ignores it. Built only with the look on (`isLookOn`), whose Neutral look
   * shows it; the pre-§6e pipeline never pays for shadow maps. No-op without
   * a renderer (Jest).
   *
   * @private
   */
  _createGroundPlane() {
    const renderer = this.context.getRenderer()
    if (!renderer || !isLookOn()) {
      return
    }
    // Not on a software rasteriser. Under SwiftShader (CI, and Chrome's
    // fallback where it blocklists the GPU), once the model casts into the
    // shadow map every draw fails with "Mismatch between texture format and
    // sampler type" and the model doesn't show at all; a GPU draws it (the
    // owner's prod check). The look stays on without the shadow.
    if (isSoftwareRenderer(renderer.getContext?.())) {
      gtagEvent('contact_shadow_unavailable', {reason: 'software_renderer'})
      return
    }
    renderer.shadowMap.enabled = true
    // r187 removed PCFSoftShadowMap (it warned and fell back to this).
    renderer.shadowMap.type = PCFShadowMap
    const ground = new Mesh(
      new PlaneGeometry(1, 1),
      // No depth write: the look's tone map skips pixels at the clear depth
      // (backgroundEffect.js), so where there's no shadow the plane shows
      // exactly the background, and the shadow darkens it smoothly. Writing
      // depth, the whole plane was tone-mapped: a grey sheet on the white
      // background (the owner's preview).
      new ShadowMaterial({opacity: DEFAULT_SHADOW_OPACITY, depthWrite: false}),
    )
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true
    ground.visible = false
    ground.name = 'contactShadowGround'
    // Never a pick target. It's decoration, and three's Raycaster ignores
    // `visible`: CadView's double-click casts against every scene child, so
    // with the look on this hidden plane was the nearest hit under STEP
    // parts, had no expressID, and the pick threw instead of selecting
    // (#2167, exportGlb.spec's STEP picks).
    ground.raycast = noRaycast
    this.context.getScene().add(ground)
    this._groundPlane = ground
  }


  /**
   * Fit the contact-shadow ground + the key light's shadow frustum to a loaded
   * model's bounds, and mark the model's meshes as shadow casters. Called by
   * CadView after the model is added + framed (bounds are valid by then). The
   * ground size, light distance, and frustum all scale with the bounding box
   * so one rig works across model scales (unit GLB → metre-scale IFC). No-op
   * without a ground plane (renderer-less contexts).
   *
   * @param {object} model the loaded model root (Object3D)
   */
  groundModel(model) {
    // First: the Earth doesn't need the ground plane or the model's bounds.
    this._syncEarth(model)
    if (!this._groundPlane || !model) {
      return
    }
    // Robust bounds, same as framing: a stray fragment a kilometre out
    // (test-models-private#26) would otherwise blow up the ground plane
    // and shadow frustum along with the camera box.
    const box = robustBoundsFor(model)?.box
    if (!box || box.isEmpty()) {
      return
    }
    const size = new Vector3()
    const center = new Vector3()
    box.getSize(size)
    box.getCenter(center)
    const maxXZ = Math.max(size.x, size.z)
    const diag = size.length()
    const groundSize = maxXZ * GROUND_SIZE_FACTOR
    this._groundPlane.scale.set(groundSize, groundSize, 1)
    this._groundPlane.position.set(center.x, box.min.y, center.z)
    this._applyShadowLevel()
    const scene = this.context.getScene()
    const key = scene.getObjectByName('keyLight')
    if (key) {
      key.castShadow = this._shadowEnabled
      // Re-allocating mapSize on a reload requires dropping the old map.
      if (key.shadow.map) {
        key.shadow.map.dispose()
        key.shadow.map = null
      }
      key.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE)
      // Offset the light above + diagonally so its shadow falls under the
      // model; aim it at the model centre.
      const offset = diag * KEY_LIGHT_DISTANCE_FACTOR
      key.position.set(center.x + offset, center.y + offset, center.z + offset)
      key.target.position.copy(center)
      scene.add(key.target)
      key.target.updateMatrixWorld()
      // Fit the orthographic shadow frustum to the ground extent.
      const cam = key.shadow.camera
      const half = groundSize / 2
      cam.left = -half
      cam.right = half
      cam.top = half
      cam.bottom = -half
      cam.near = diag * SHADOW_NEAR_FACTOR
      cam.far = diag * SHADOW_FAR_FACTOR
      cam.updateProjectionMatrix()
      // normalBias scaled to model size fights shadow acne across scales.
      key.shadow.normalBias = diag * SHADOW_NORMAL_BIAS_FACTOR
    }
    model.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = true
      }
    })
    // Ground visibility, light pose and shadow casting: none of it is a
    // change the render-on-demand hooks see (renderDemandHooks.js).
    requestPaint()
  }


  /**
   * Show the Earth under `model` when it has a place on Earth and
   * `?feature=earth` is on (viewer/earth/earthLayer.js); drop the Earth of a
   * model no longer grounded here.
   *
   * @param {?object} model the grounded model, or null at a detach
   * @private
   */
  _syncEarth(model) {
    // The same model again (a re-ground), or one whose guest already failed:
    // a failed guest isn't asked again until another model is grounded.
    if (this._earth?.model === model || (model && this._earthFailedFor === model)) {
      return
    }
    // Only another model clears the mark: a detach (null) keeps it, so the
    // same root re-attached doesn't wait out a failing guest again.
    if (model) {
      this._earthFailedFor = null
    }
    try {
      this._earth?.dispose()
    } catch (e) {
      console.warn('Earth layer dispose failed:', e)
    }
    this._earth = null
    try {
      this._earth = model ? earthLayerFor(this, model, {
        shown: this._earthShown,
        onFailed: (layer) => this._dropFailedEarth(layer),
        onCredits: (layer) => layer === this._earth && this._emitEarth(),
      }) : null
    } catch (e) {
      console.warn('Earth layer unavailable:', e)
    }
    this._applyShadowLevel()
    this._emitEarth()
  }


  /**
   * The Earth as the layers control shows it: whether the grounded model has
   * one, whether it's drawn, and the guest's credits. The same object until
   * something changes.
   *
   * @return {{available: boolean, shown: boolean, credits: Array<object>}}
   */
  earthState() {
    return this._earthState
  }


  /**
   * @param {Function} listener called after each change of {@link earthState}
   * @return {Function} unsubscribe
   */
  onEarthChange(listener) {
    this._earthListeners.add(listener)
    return () => this._earthListeners.delete(listener)
  }


  /**
   * Draw the Earth under a located model, or not (the layers control). The
   * ground plane comes back while it's hidden.
   *
   * @param {boolean} shown
   */
  setEarthShown(shown) {
    this._earthShown = shown === true
    this._earth?.setShown(this._earthShown)
    this._applyShadowLevel()
    requestPaint()
    this._emitEarth()
  }


  /** @private */
  _emitEarth() {
    this._earthState = {
      available: Boolean(this._earth),
      shown: this._earthShown,
      credits: this._earth?.credits ?? [],
    }
    // `?? []`: a viewer made without its field initialisers (the rebuild tests'
    // prototype viewers) has no listeners.
    for (const listener of this._earthListeners ?? []) {
      listener()
    }
  }


  /**
   * The guest page failed: take the layer out and give the ground back, so
   * the model shows as it does without the Earth.
   *
   * @param {object} layer the EarthLayer that failed
   * @private
   */
  _dropFailedEarth(layer) {
    if (this._earth !== layer) {
      return
    }
    this._earthFailedFor = layer.model
    try {
      layer.dispose()
    } catch (e) {
      console.warn('Earth layer dispose failed:', e)
    }
    this._earth = null
    this._applyShadowLevel()
    requestPaint()
    this._emitEarth()
  }


  /**
   * Toggle the contact shadow (ground visibility + key-light casting). Public
   * entry for the `?feature=look` GUI.
   *
   * @param {boolean} enabled
   */
  setShadowEnabled(enabled) {
    this._shadowEnabled = enabled
    this._applyShadowLevel()
    const key = this.context.getScene()?.getObjectByName?.('keyLight')
    // Only with a ground to cast onto: none is built where the shadow can't
    // be drawn (`_createGroundPlane`).
    if (key && this._groundPlane) {
      key.castShadow = enabled
    }
    requestPaint()
  }


  /**
   * Set contact-shadow darkness (ShadowMaterial opacity, [0,1]). Public entry
   * for the `?feature=look` GUI.
   *
   * @param {number} opacity
   */
  setShadowOpacity(opacity) {
    this._shadowOpacity = opacity
    this._applyShadowLevel()
    requestPaint()
  }


  /** @return {number} the contact shadow's set darkness (not the faded one) */
  getShadowOpacity() {
    return this._shadowOpacity
  }


  /**
   * Show this share (0..1) of the contact shadow's darkness. MotionAO fades it
   * with AO (motionAO.js): out while the camera moves or a model loads, back
   * in at rest. At 0 the ground isn't drawn at all. The caller paints.
   *
   * @param {number} level
   */
  setShadowLevel(level) {
    this._shadowLevel = Math.min(1, Math.max(0, Number(level) || 0))
    this._applyShadowLevel()
  }


  /** @return {boolean} whether the contact shadow is on and can be drawn */
  isShadowShowing() {
    return this._groundPlane !== null && this._shadowEnabled === true
  }


  /**
   * The ground's visibility and opacity from the toggle, the set darkness and
   * the fade level.
   *
   * @private
   */
  _applyShadowLevel() {
    const ground = this._groundPlane
    if (!ground) {
      return
    }
    // Under the Earth layer the Earth is the ground: the plane would cover it
    // round the model (viewer/earth/earthLayer.js). Hidden, the plane is back.
    const isEarthDrawn = this._earth !== null && this._earthShown
    ground.visible = !isEarthDrawn && this._shadowEnabled && this._shadowLevel > 0
    if (ground.material) {
      ground.material.opacity = this._shadowOpacity * this._shadowLevel
    }
  }


  /**
   * Apply a named render "look" (LOOKS key) live: tone-mapping operator, IBL
   * source + intensity, the three scene lights, and look-managed model
   * material roughness/metalness. Scene background is owned by the day/night
   * theme, not the look, so it's untouched. Chosen in the Display menu
   * (Residency/LookChoice.jsx; the Profile menu until #2535) and
   * applied on viewer init with the persisted choice; falls back to
   * DEFAULT_LOOK for an unknown name. No-ops when the look is already current —
   * the boot constants (scene.js/flatMesh/env-intensity) all derive from
   * `neutral`, so the default init apply is a genuine skip. The IBL is rebuilt
   * only when the source actually changes (PMREM is costly). Material changes
   * hit look-managed materials on all loaded models; models loaded later are
   * covered by `applyLookToModel`.
   *
   * @param {string} name a LOOKS key ('neutral' | 'flat')
   */
  applyLook(name) {
    // No-op with the look off (`isLookOn()`, lookMode.js) so a `renderMode`
    // cookie can't apply look lights/env over the legacy render.
    if (!isLookOn()) {
      return
    }
    const look = LOOKS[name] ? name : DEFAULT_LOOK
    if (look === this._currentLook) {
      return
    }
    this._currentLook = look
    const config = LOOKS[look]
    this.postProcessor?.setToneMappingForLook(config.toneMapping)
    this.postProcessor?.setAOEnabled(config.ao)
    if (this._shadowEnabled !== (config.shadow === true)) {
      this.setShadowEnabled(config.shadow === true)
    }
    if (this._envType !== config.envType) {
      this.setEnvironmentType(config.envType)
    }
    const scene = this.context.getScene()
    if (scene) {
      scene.environmentIntensity = config.envIntensity
      this._setLightIntensity('keyLight', config.keyLight)
      this._setLightIntensity('fillLight', config.fillLight)
      this._setLightIntensity('ambientLight', config.ambient)
    }
    const models = this.context?.getLoadedModels?.() ?? []
    for (const model of models) {
      this.applyLookToModel(model)
    }
    // Tone mapping lives in the composer, lights and material params in
    // uniforms: nothing here is a change the hooks see.
    requestPaint()
  }


  /**
   * Apply the current look's material params (roughness/metalness) to a
   * model's look-managed materials — the generated IFC surfaces tagged
   * `userData.isLookManaged`; authored glTF/GLB material PBR is preserved.
   * Called by CadView on each model load so a model opened while a non-default
   * look is active still matches. Null-safe for the Jest viewer mock.
   *
   * @param {object} model the loaded model root (Object3D)
   */
  applyLookToModel(model) {
    const config = LOOKS[this._currentLook] ?? LOOKS[DEFAULT_LOOK]
    forEachLookManagedMaterial(model, (m) => {
      m.roughness = config.roughness
      m.metalness = config.metalness
    })
    requestPaint()
  }


  /**
   * Show the canvas in `container` (Containers/viewer.js#keptViewer): the
   * page's one viewer outlives the CadView that built it when a route change
   * remounts CadView (open-t200 slice 2d).
   *
   * @param {HTMLElement} container
   */
  moveTo(container) {
    this.IFC?.context?.moveTo?.(container)
    requestPaint()
  }


  /**
   * Set the scene's background colour in place: the day/night theme's
   * `sceneBackground` (theme/Palette.js). Under one viewer for the page
   * (utils/singleViewerMode.js, slice 2c) a theme change calls this
   * (Containers/viewerTheme.js#applyThemeInPlace) where it used to build a
   * viewer around the new colour, so what read the colour at the build has to
   * be told here:
   *   - the Color is set, not replaced: the Render panel's Scene > background
   *     control (LightingGui) sets the same object, and its swatch is synced
   *     to it here, as a newly built panel would have read it;
   *   - the hover overlay's cached frame holds the old colour, so it is
   *     dropped and the next frame is a full paint (three/hoverOverlay.js);
   *   - a paint is asked for, rather than left to the scene probe
   *     (renderDemandHooks.js), so the new colour shows at once.
   * The look (tone map, IBL, AO, the contact shadow) is not the theme's
   * (model/looks.js) and is kept.
   *
   * @param {string|object} color a CSS colour string, or a three Color
   */
  setBackground(color) {
    const scene = this.context?.getScene?.()
    if (!scene) {
      return
    }
    if (scene.background?.isColor) {
      scene.background.set(color)
    } else {
      scene.background = new Color(color)
    }
    this.highlighter?.hoverOverlay?.invalidate()
    this._lookGui?.syncBackground()
    requestPaint()
  }


  /**
   * Set the selection and hover highlight's colour in place: the theme's
   * `sceneHighlight`, which CadView puts on the two materials of
   * `IFC.selector` at each load's start (Containers/viewerTheme.js
   * #applySelectionMaterials). A theme change under one viewer (slice 2c)
   * starts no load, so it sets the colour on the materials already there,
   * which the subset paths (the Conway instance-map subsets, `createSubset`,
   * the hover pool) draw with.
   *
   * It does not repaint a selection or hover already painted on a batched
   * model: `applyBatchedSelection`, `applyBatchedInstanceSelection` and
   * `paintStreamingSelection` copy the material's colour into per-instance
   * colours at paint time, and a recoloured hover is deduped by
   * `_lastBatchedPreselectKey`. Both palettes share one highlight today
   * (theme/Palette.js), so nothing can show it; when they differ, re-apply
   * the shown selection here (review of #2434).
   *
   * @param {string|object} color a CSS colour string, or a three Color
   */
  setHighlightColor(color) {
    for (const material of [this.selector?.getSelectionMaterial(), this.selector?.getPreselectionMaterial()]) {
      material?.color?.set?.(color)
    }
    requestPaint()
  }


  /**
   * Show a session's root (layering.md §4.6, slice 2b; viewer/rootAttachment.js
   * has what attach does). The binder in the UI makes the call
   * (Containers/rootBinding.js). Showing the root already shown changes
   * nothing; showing another detaches that one first, its view state dropped.
   *
   * @param {object} root the session's root (model/loadEvents.js)
   * @param {object} [options]
   * @param {object} [options.viewState] what this root's last detach returned:
   *   its camera, cut planes and visibility are put back
   * @param {object} [options.statePort] the root's per-model state
   *   (session/statePort.js), which the isolator reads and writes
   * @param {Function} [options.isCameraPinned] `() => boolean`, whether a
   *   `#c:` permalink pins the camera, so the follow leaves it; read at each
   *   load's start. The UI's to answer: the viewer does not read the URL
   * @return {Promise<void>} settles once a filled root's model is bound
   */
  attach(root, {viewState = null, statePort = null, isCameraPinned = undefined} = {}) {
    if (this._isDisposed) {
      throw new Error('ShareViewer#attach: the viewer is disposed')
    }
    if (this._attachment?.root === root) {
      return Promise.resolve()
    }
    this.detach(this.attached)
    this._attachment = new RootAttachment(this, root, {statePort, isCameraPinned})
    this._firstRootRef ??= new WeakRef(root)
    viewerCounts.attaches++
    return this._attachment.attach({viewState})
  }


  /**
   * Stop showing `root`. Disposes nothing: the root and its content are the
   * session's (model/disposeRoot.js).
   *
   * @param {object|null} root
   * @return {object|null} its view state (`{camera, planes, visibility}`),
   *   or null when `root` is not the one shown
   */
  detach(root) {
    if (!root || this._attachment?.root !== root) {
      return null
    }
    const attachment = this._attachment
    this._attachment = null
    this._syncEarth(null)
    return attachment.detach()
  }


  /**
   * Whether this viewer showed another open's root before `root`: under one
   * viewer for the page (utils/singleViewerMode.js), whether it was kept
   * from an earlier open rather than built for this one. Sentry's
   * `model_viewer` tag (utils/reportModelOpen.js).
   *
   * @param {object} root the session root about to be shown
   * @return {boolean}
   */
  isKeptFor(root) {
    if (!this._firstRootRef) {
      return false
    }
    // A first root since collected is not `root`, which the caller holds.
    return this._firstRootRef.deref() !== root
  }


  /** @return {object|null} the session root this viewer shows */
  get attached() {
    return this._attachment?.root ?? null
  }


  /** @return {boolean} whether dispose() has run: nothing attaches to it then */
  get isDisposed() {
    return this._isDisposed
  }


  /**
   * Set a named scene light's intensity (no-op if the light is absent).
   *
   * @param {string} name keyLight | fillLight | ambientLight
   * @param {number} value new intensity
   * @private
   */
  _setLightIntensity(name, value) {
    const light = this.context.getScene()?.getObjectByName?.(name)
    if (light) {
      light.intensity = value
      requestPaint()
    }
  }


  /**
   * Put the Render panel (LightingGui) into `host`, building it on first use.
   * Called by the debug dock (Components/DebugDock/DebugDock.jsx) whenever
   * the panel is shown, so a theme change's new viewer lands in the same
   * place. With the look off (`?feature=disableLook`) there's nothing for it
   * to tune, so nothing is mounted.
   *
   * @param {HTMLElement} host
   * @param {Function} [onOpenChange] told `(isOpen)` now and whenever the
   *   panel is opened or minimised, so the dock can place it
   * @return {boolean} whether a panel is mounted
   */
  mountLookPanel(host, onOpenChange = null) {
    if (!host || this._isDisposed || !isLookOn()) {
      return false
    }
    if (!this._lookGui) {
      this._lookGui = new LightingGui(this, host)
    } else {
      this._lookGui.mountInto(host)
    }
    this._lookGui.setOpenListener(onOpenChange)
    onOpenChange?.(this._lookGui.isOpen())
    return true
  }


  /** Take the Render panel off the page (the dock hid it); kept for reuse. */
  unmountLookPanel() {
    this._lookGui?.setOpenListener(null)
    this._lookGui?.unmount()
  }


  /**
   * Tear down the composed viewer.
   *
   * Order matters: local plugins first (they hold direct refs to the
   * fork's scene / IFC manager and would crash if those die first),
   * then delegate to `_fork.dispose()` for IfcContext + IfcManager
   * teardown (renderer.dispose, scene.dispose, IFC.dispose). The
   * grid/axes/GLTF/etc. dispose chain inside the fork is no-op for our
   * usage but cheap to leave running.
   *
   * `Containers/viewer.js#disposeViewer` already handles scene-traversal
   * + renderer.forceContextLoss before calling this method; we don't
   * double up on that work here.
   *
   * @return {Promise<void>}
   */
  async dispose() {
    this._isDisposed = true
    // First: a root outlives its viewer (a theme change rebuilds the viewer
    // around the same session), so its loads must stop reaching this one, and
    // a viewer frees only its own things, never a root (layering.md §4.6).
    try {
      this.detach(this.attached)
    } catch (e) {
      console.warn('root detach failed:', e)
    }
    this._attachment = null
    // Local plugins. Each is null-safe individually so partial-init
    // teardown (e.g. constructor throw mid-build) still works.
    try {
      this._lookGui?.dispose?.()
      this._motionAO?.dispose()
      this.antialiasing?.dispose()
    } catch (e) {
      console.warn('lookGui/motionAO dispose failed:', e)
    }
    try {
      if (this._groundPlane) {
        this._groundPlane.removeFromParent()
        this._groundPlane.geometry?.dispose?.()
        this._groundPlane.material?.dispose?.()
        this._groundPlane = null
      }
    } catch (e) {
      console.warn('groundPlane.dispose failed:', e)
    }
    try {
      // §6e: free the PMREM env map + the contact-shadow depth map. Neither is
      // owned by a plugin's dispose, so without this each viewer re-creation
      // (CadView rebuilds on every day/night theme toggle) leaks a cube-UV env
      // texture — and a shadow map — on the GPU.
      const scene = this.context?.getScene?.()
      if (scene?.environment) {
        scene.environment.dispose?.()
        scene.environment = null
      }
      scene?.getObjectByName?.('keyLight')?.shadow?.map?.dispose?.()
    } catch (e) {
      console.warn('env/shadow-map dispose failed:', e)
    }
    try {
      this.isolator?.dispose?.()
    } catch (e) {
      console.warn('isolator.dispose failed:', e)
    }
    try {
      this.highlighter?.dispose?.()
    } catch (e) {
      console.warn('highlighter.dispose failed:', e)
    }
    try {
      this.context?.setFrameComposer?.(null)
      this.postProcessor?.dispose?.()
    } catch (e) {
      console.warn('postProcessor.dispose failed:', e)
    }
    // Clipper.dispose tears down the bound MeshClipper (its arrows +
    // canvas listeners). Idempotent, so the viewer.js disposeViewer
    // call and this one don't conflict.
    try {
      this.clipper?.dispose?.()
    } catch (e) {
      console.warn('clipper.dispose failed:', e)
    }
    // Slice 5d.3: with `new IfcViewerAPI(options)` gone, there's no
    // composite-viewer dispose to delegate to. Tear down the pieces we
    // own directly (the clipper was already disposed just above).
    if (this.IFC) {
      try {
        await this.IFC.dispose?.()
      } catch (e) {
        console.warn('IFC.dispose failed:', e)
      }
    }
    // The loader is dropped with the viewer: a disposed viewer can stay
    // reachable for a while (stale React render scopes keep it), and what it
    // reaches it keeps alive. Before slice 1b the loader shared the viewer's
    // engine, which on the main-thread route held the whole WASM heap, so the
    // left model's engine stayed alive through it after an in-app switch
    // (open-205, #2019); it holds no engine now, but nothing loads into a
    // disposed viewer either. A load reads `ifcLoader` when it starts
    // (Loader.js#findLoader).
    this.ifcLoader = null
    if (this.context) {
      try {
        this.context.dispose?.()
      } catch (e) {
        console.warn('context.dispose failed:', e)
      }
    }
  }

  /**
   * Fetch item properties. Carries over the deprecated convenience
   * method from `IfcViewerAPI.getProperties` — `extends IfcViewerAPI`
   * used to inherit this; post-slice-5c composition we re-publish it
   * here so call-sites (`CadView.jsx#convertElement`) don't churn.
   *
   * @param {number} modelID
   * @param {number} id Express ID.
   * @param {boolean} [indirect] If true, also returns psets, qsets and type properties.
   * @param {boolean} [recursive]
   * @return {Promise<any>}
   */
  getProperties(modelID, id, indirect, recursive) {
    return this.IFC.getProperties(modelID, id, indirect, recursive)
  }


  /**
   * Loads the given IFC in the current scene.
   *
   * @param {string} url IFC as URL.
   * @param {boolean} fitToFrame (optional) if true, brings the perspectiveCamera to the loaded IFC.
   * @param {Function} onProgress (optional) a callback function to report on downloading progress
   * @param {Function} onError (optional) a callback function to report on loading errors
   * @return {IfcModel} ifcModel object
   */
  async loadIfcUrl(url, fitToFrame, onProgress, onError) {
    return await this.IFC.loadIfcUrl(url, fitToFrame, onProgress, onError)
  }

  /**
   * Loads the given IFC in the current scene.
   *
   * @param {string} file IFC as File.
   * @param {boolean} fitToFrame (optional) if true, brings the perspectiveCamera to the loaded IFC.
   * @param {Function} onError (optional) a callback function to report on loading errors
   * @return {IfcModel} ifcModel object
   */
  async loadIfcFile(file, fitToFrame, onError) {
    return await this.IFC.loadIfc(file, fitToFrame, onError)
  }

  /**
   * Gets the expressId of the element that the mouse is pointing at
   *
   * @return {object} the expressId of the element and modelId
   */
  castRayToIfcScene() {
    const found = this.context.castRayIfc()
    if (!found) {
      return null
    }
    const id = this.getPickedItemId(found)
    return {modelID: found.object.modelID, id}
  }

  /**
   * gets a copy of the current selected expressIds in the scene
   *
   * @return {number[]} the selected express ids in the scene
   */
  getSelectedIds = () => [...this._selectedExpressIds]


  /**
   * sets the current selected expressIds in the scene
   *
   * @param {number} modelID
   * @param {number[]} expressIds express Ids of the elements
   * @param {boolean} focusSelection Whether to focus on selection
   */
  async setSelection(modelID, expressIds, focusSelection) {
    const model = this._modelById(modelID)
    // Record the logical selection before the capability check: `getSelectedIds`
    // feeds the isolator's H (hide) and I (isolate), which must see what is
    // selected on scene-graph models (ADF, OBJ, …) too. Those lack
    // `expressIdPicking`, so the subset highlight below doesn't apply to them;
    // the canvas pick outlines their meshes itself.
    this._selectedExpressIds = expressIds
    // Isolated, with the selection isolate unpainted: keep it so (a link that
    // restores both would otherwise repaint it). The ids above still count.
    if (this.isolator?.isSelectionPaintSuppressed?.()) {
      return
    }
    if (!modelHasCapability(model, 'expressIdPicking')) {
      debug().warn('setSelection: model does not support expressIdPicking')
      return
    }
    const toBeSelected = this._selectedExpressIds.filter((id) => this.isolator.canBePickedInScene(id))
    if (typeof focusSelection === 'undefined') {
      // if not specified, only focus on item if it was the first one to be selected
      focusSelection = toBeSelected.length === 1
    }
    if (toBeSelected.length === 0) {
      this.highlighter.setHighlighted(null)
      this._clearConwaySelectionSubsets()
      if (modelHasCapability(model, 'batchedPicking')) {
        // Batched path recolors instances in place (no subset to remove).
        clearBatchedSelection(model)
      } else if (modelHasCapability(model, 'ifcSubsets')) {
        this.selector.unpick()
      } else if (typeof model.removeSubset === 'function') {
        model.removeSubset('selection')
      }
      return
    }
    try {
      debug().log('ShareViewer#setSelection, with Array<toBeSelected>: ', toBeSelected)
      if (modelHasCapability(model, 'instancePicking')) {
        // Conway-direct path: build the highlight from per-Mesh
        // IfcInstanceMaps. Parent-level subset — every PlacedGeometry
        // instance of each requested IFC product across every child
        // Mesh. The `setInstanceSelection` method called afterwards
        // by the click handler overrides this with a one-instance
        // subset when `selectedInstanceIds` is non-empty; the parent-
        // level mesh produced here is the right default (nav-tree
        // selection, search-result selection, Shift-click).
        //
        // Traversal handles both cache-miss (single Mesh = ifcModel)
        // and cache-hit (Group containing N child Meshes per material
        // group); each Mesh's instanceMap is built against its own
        // geometry, so subsets are constructed per-mesh too. The
        // parented-into-scene step is what makes the translucent x-ray
        // overlay actually render — OutlineEffect alone only draws
        // edges.
        this._setConwaySelectionFromModel(model, (mesh) =>
          mesh.instanceMap.createSubsetMeshByParent(toBeSelected, {
            material: this.selector.getSelectionMaterial(),
          }))
      } else if (modelHasCapability(model, 'batchedPicking')) {
        // BatchedMesh render path: recolor the selected instances in place
        // (setColorAt) rather than overlay a coplanar subset Mesh — see
        // batchedHighlight.js for why the overlay approach can't render
        // reliably on a BatchedMesh. Selection covers every occurrence of
        // each requested product; a follow-on `setInstanceSelection` call
        // (the click handler / NavTree occurrence funnel) narrows the
        // recolor to one occurrence via `applyBatchedInstanceSelection`.
        const selMat = this.selector.getSelectionMaterial()
        applyBatchedSelection(model, toBeSelected, selMat?.color)
      } else if (modelHasCapability(model, 'ifcSubsets')) {
        // Real-IFC path: web-ifc-three holds the parser state needed
        // by createSubset / SubsetCreator.
        const focusSelection2 = false // TODO(pablo): this was hardcoded as false below; why not using above
        const removePrevious = true
        await this.selector.pickByIds(modelID, toBeSelected, focusSelection2, removePrevious)
        debug().log('ShareViewer#setSelection, meshes: ', this.selector.getSelectionMeshes())
        this.highlighter.setHighlighted(this.selector.getSelectionMeshes())
      } else {
        // Per-vertex-element-ID path (today: cache-hit GLB). The model
        // owns `createSubset` (attached by attachElementSubsets at load
        // time) and synthesises the subset Mesh from the in-memory
        // per-vertex attribute. No web-ifc-three parser state required.
        //
        // Pass the legacy `selector.selection.material` so the
        // synthetic subset renders the same translucent theme-blue
        // overlay the IFC path does (CadView.jsx replaces the fork's
        // magenta defaults at viewer init). Without an explicit
        // material the subset reuses the source mesh's material — same
        // color, same opacity → no visible overlay, only the
        // OutlineEffect contributes.
        const subsetMeshes = model.createSubset({
          ids: toBeSelected,
          customID: 'selection',
          removePrevious: true,
          material: this.selector.getSelectionMaterial(),
        })
        const triCount = subsetMeshes.reduce(
          (n, m) => n + ((m.geometry?.getIndex()?.count ?? 0) / 3), 0)
        // eslint-disable-next-line no-console
        console.info(
          `[glb] picker: selection ids=${JSON.stringify(toBeSelected)} → ` +
          `${subsetMeshes.length} subset mesh(es), ${triCount} triangle(s)`)
        debug().log('ShareViewer#setSelection, subset meshes:', subsetMeshes)
        this.highlighter.setHighlighted(subsetMeshes)
      }
    } catch (e) {
      console.warn('selection failure', e)
      debug().error('ShareViewer#setSelection$onError: ', e)
    }
  }


  /**
   * Per-instance highlight using the model's `IfcInstanceMap`.
   * Called from `CadView`'s selection useEffect alongside
   * `setSelection` when the user clicks a specific PlacedGeometry
   * (default behavior on the Conway-direct path). The highlight
   * covers ONE visible placement of an IFC product rather than every
   * instance of it — the IfcMappedItem case the parity probe
   * surfaced.
   *
   * Properties / nav tree / search still track the parent IFC
   * product through `setSelection`'s `expressIds` argument; this
   * method only changes what the OutlineEffect renders.
   *
   * Pass `instanceIds = []` to clear the per-instance highlight
   * without touching parent-level selection.
   *
   * @param {number} modelID
   * @param {number[]} instanceIds synthetic IfcInstanceMap IDs
   */
  setInstanceSelection(modelID, instanceIds) {
    if (this.isolator?.isSelectionPaintSuppressed?.()) {
      return
    }
    const model = this._modelById(modelID)
    if (modelHasCapability(model, 'batchedPicking')) {
      // BatchedMesh render path: narrow the selection recolor to just the
      // named occurrences (global `instanceOccurrenceIds`). Replaces the
      // parent-level recolor `setSelection` painted, restoring the other
      // instances of the product to their original colours — the recolor
      // counterpart of the merged path's one-instance subset.
      if (!Array.isArray(instanceIds) || instanceIds.length === 0) {
        // Same "no per-instance highlight" contract as below: leave the
        // parent-level selection recolor alone.
        return
      }
      const selMat = this.selector.getSelectionMaterial()
      applyBatchedInstanceSelection(model, instanceIds, selMat?.color)
      return
    }
    if (!modelHasCapability(model, 'instancePicking')) {
      debug().warn('setInstanceSelection: model lacks instancePicking capability')
      return
    }
    if (!Array.isArray(instanceIds) || instanceIds.length === 0) {
      // Caller asked for "no per-instance highlight." Don't touch the
      // highlighter — `setSelection` is the source of truth for
      // parent-level highlight and will have run alongside this
      // method.
      return
    }
    // Traverse per-Mesh instanceMaps. Cache-miss is the degenerate
    // single-Mesh case; cache-hit has N child Meshes per material
    // group, instance IDs are globally unique across them
    // (GLTFExporter preserves attribute values verbatim through the
    // split) so we just build a subset from every Mesh whose map
    // covers any of the requested instance IDs.
    this._setConwaySelectionFromModel(model, (mesh) =>
      mesh.instanceMap.createSubsetMeshByInstance(instanceIds, {
        material: this.selector.getSelectionMaterial(),
      }))
  }


  /**
   * Resolve a STEP occurrence path (NAUO express ids) to the synthetic
   * `IfcInstanceMap` instance ids placed at — or under — it, across
   * every child Mesh of the model. This is the NavTree→scene join a
   * plain expressID can't make: a tree node's id is its NAUO express
   * id, but the geometry is owned by the (part-type-shared)
   * `product_definition_shape`, so the two never coincide on a scalar
   * id. The occurrence path is the only key both sides carry, so a
   * NavTree click resolves through it to the exact instances to
   * highlight (then `setInstanceSelection` draws them).
   *
   * Prefix-inclusive: clicking an assembly node lights up every leaf
   * occurrence beneath it (the node's path is a prefix of theirs),
   * while a leaf part resolves to just its own instance(s). Returns an
   * empty array for IFC / non-occurrence models (no map) so callers
   * fall back to parent-level selection.
   *
   * @param {number} modelID
   * @param {Array<number>} occurrencePath NAUO express ids, root→leaf
   * @param {object} [opts]
   * @param {boolean} [opts.includeDescendants] When false (a leaf node, which
   *   can have no tree descendants), try the O(1) exact-key lookup first
   *   instead of scanning every occurrence key on every mesh — the common
   *   NavTree click. If the exact lookup matches nothing, the prefix scan
   *   runs anyway: geometry paths can be strictly deeper than the tree
   *   leaf's when a part's brep is attached through a plain
   *   `shape_representation_relationship` (Conway appends the SRR's own id
   *   as a path segment — Alibre/ST-Developer exports like Arty_Z7), so the
   *   leaf's instances only exist under extended keys. Without the fallback
   *   a leaf click on such a model highlights nothing while hide (always
   *   prefix-inclusive) works. Defaults to true (the assembly case, which
   *   needs the prefix scan).
   * @param {number|null} [opts.geometryExpressId] When set, keep only
   *   instances whose `PlacedGeometry.geometryExpressID` matches — the join
   *   for the NavTree's ephemeral solid nodes. Load-bearing wherever a piece
   *   shares its part's occurrence path — today that is an anonymous piece
   *   with no node of its own (conway#387), and it was every solid of a
   *   multibody part before conway#628. Redundant (but harmless) for a #628
   *   body, whose path ends with this same id.
   *   Null (the default) keeps every instance at/under the path.
   * @return {number[]} synthetic instance ids (empty when none)
   */
  getInstanceIdsForOccurrencePath(
    modelID, occurrencePath, {includeDescendants = true, geometryExpressId = null} = {}) {
    const model = this._modelOrStreamingTables_(modelID)
    if (!model || !Array.isArray(occurrencePath) || occurrencePath.length === 0) {
      return []
    }
    const target = occurrencePathKey(occurrencePath)
    const descendantPrefix = `${target}/`
    const collect = (matchDescendants) => {
      const ids = []
      model.traverse((obj) => {
        // BatchedMesh render path: the reverse index maps path keys to
        // batchIds (stamped by `assembleBatchedModel`); resolve each to its
        // global occurrence id — the "instance id" the batched pick tables
        // and `setInstanceSelection` speak. The geometry filter goes through
        // the per-batch `instanceGeometryIds` table.
        if (obj.isBatchedMesh && obj.occurrencePathToBatchIds) {
          const byBatchPath = obj.occurrencePathToBatchIds
          const occurrenceIds = obj.instanceOccurrenceIds
          const geometryIds = obj.instanceGeometryIds
          const pushBatchIds = (list) => {
            for (let i = 0; i < list.length; i++) {
              const batchId = list[i]
              if (geometryExpressId === null ||
                  (geometryIds && geometryIds[batchId] === geometryExpressId)) {
                ids.push(occurrenceIds[batchId])
              }
            }
          }
          if (!matchDescendants) {
            const exact = byBatchPath.get(target)
            if (exact) {
              pushBatchIds(exact)
            }
            return
          }
          for (const [key, list] of byBatchPath) {
            if (key === target || key.startsWith(descendantPrefix)) {
              pushBatchIds(list)
            }
          }
          return
        }
        const byPath = obj.isMesh ? obj.instanceMap?.occurrencePathToInstanceIds : null
        if (!byPath) {
          return
        }
        // Per-mesh filter: instance ids are mesh-local, so the geometry-id
        // lookup must go through this mesh's own map.
        const keep = (instanceId) => geometryExpressId === null ||
          obj.instanceMap.getGeometryExpressIdByInstance?.(instanceId) === geometryExpressId
        if (!matchDescendants) {
          const exact = byPath.get(target)
          if (exact) {
            for (let i = 0; i < exact.length; i++) {
              if (keep(exact[i])) {
                ids.push(exact[i])
              }
            }
          }
          return
        }
        for (const [key, list] of byPath) {
          if (key === target || key.startsWith(descendantPrefix)) {
            for (let i = 0; i < list.length; i++) {
              if (keep(list[i])) {
                ids.push(list[i])
              }
            }
          }
        }
      })
      return ids
    }
    if (!includeDescendants) {
      const exactIds = collect(false)
      if (exactIds.length > 0) {
        return exactIds
      }
      // Exact miss — fall through to the scan for SRR-extended geometry
      // paths (see the JSDoc). An exact hit above intentionally skips the
      // scan: when the tree leaf's own key exists, deeper keys belong to
      // other (deeper-NAUO) occurrences, not to this leaf. (Under a
      // geometryExpressId filter the "miss" can also mean the solid lives
      // only under an extended key — the SolidWorks SRR-bridged multibody
      // case, e.g. the NEMA motor — which the scan then finds.)
    }
    const found = collect(true)
    // A conway#628 body's tree path is its part's path plus its own id, and
    // the geometry's is meant to be the same. When the two drift the body's
    // own key matches nothing and its row selected, hid and linked nothing
    // while its part's row lit every body (Share#2544). Two drifts are seen:
    // a segment between the part and the body (a body representation bound
    // by a relationship that carries a transformation, which the geometry
    // walk stamps with the relationship's id: [NAUO, rel, body] against the
    // tree's [NAUO, body]), and no body segment at all (geometry reached by a
    // route that doesn't stamp it, e.g. a mapped item). Either way the
    // (part path, body id) pair still names it, as it did before conway#628:
    // the part's instances at or under its path, kept to this body.
    // Only a path that ends with the body's own id, and only on a miss, so a
    // body whose key does match is untouched. The part's subtree is scanned
    // prefix-inclusively, as the drifted key is deeper than the part's.
    // design/new/step-occurrence-selection.md §"When a body's path drifts".
    if (found.length === 0 && geometryExpressId !== null && occurrencePath.length > 1 &&
        Number(occurrencePath[occurrencePath.length - 1]) === Number(geometryExpressId)) {
      return this.getInstanceIdsForOccurrencePath(
        modelID, occurrencePath.slice(0, -1), {includeDescendants: true, geometryExpressId})
    }
    return found
  }


  /**
   * The instances placed on the root product itself: those whose occurrence
   * path is present and EMPTY, with the express ids that own them.
   *
   * `getInstanceIdsForOccurrencePath` cannot answer this, since an empty path
   * is no key (the reverse index leaves it out). It is what restoring a
   * root-only permalink needs (#1909): the same scene selection a pick of that
   * geometry makes, `parentExpressIds` for `setSelection` and `instanceIds`
   * for `setInstanceSelection`. Empty for IFC and any model without
   * occurrence data. Which row they belong to is the caller's business:
   * all of them belong to the sole root of a one-product file, and in a
   * multi-root file `instanceOwners[i]`, the owner of `instanceIds[i]`, says
   * which part (`utils/occurrencePaths.js#rootLevelInstancesOfProduct`).
   * `instanceGeometryIds[i]` is its geometry (shell) express id, null where
   * the tables carry none: with the owner, it names the one shell a pick
   * that carries no instance hit (a STEP preview mesh, CadView#selectFromInstancePick).
   *
   * @param {number} modelID
   * @return {{instanceIds: number[], parentExpressIds: number[], instanceOwners: number[],
   *   instanceGeometryIds: Array<number|null>}}
   */
  getRootLevelInstances(modelID) {
    const instanceIds = []
    const instanceOwners = []
    // Not `instanceGeometryIds`: a push to that name reads as a batch side
    // table write to batchedEditGuard.test.js.
    const geometryIds = []
    const parentExpressIds = new Set()
    const model = this._modelOrStreamingTables_(modelID)
    if (!model || typeof model.traverse !== 'function') {
      return {instanceIds, parentExpressIds: [], instanceOwners, instanceGeometryIds: geometryIds}
    }
    model.traverse((obj) => {
      // BatchedMesh render path: per-batch tables, instance id = global
      // occurrence id (as in `getInstanceIdsForOccurrencePath`).
      if (obj.isBatchedMesh && obj.instanceOccurrencePaths) {
        for (let batchId = 0; batchId < obj.instanceOccurrencePaths.length; batchId++) {
          if (obj.instanceOccurrencePaths[batchId]?.length === 0) {
            instanceIds.push(obj.instanceOccurrenceIds[batchId])
            instanceOwners.push(obj.instanceParents[batchId])
            geometryIds.push(obj.instanceGeometryIds?.[batchId] ?? null)
            parentExpressIds.add(obj.instanceParents[batchId])
          }
        }
        return
      }
      const map = obj.isMesh ? obj.instanceMap : null
      if (!map?.instanceIdToOccurrencePath) {
        return
      }
      for (let instanceId = 0; instanceId < map.instanceIdToOccurrencePath.length; instanceId++) {
        if (map.hasEmptyOccurrencePath(instanceId)) {
          const owner = map.getParentExpressIdByInstance(instanceId)
          instanceIds.push(instanceId)
          instanceOwners.push(owner)
          geometryIds.push(map.getGeometryExpressIdByInstance?.(instanceId) ?? null)
          parentExpressIds.add(owner)
        }
      }
    })
    return {instanceIds, parentExpressIds: [...parentExpressIds], instanceOwners, instanceGeometryIds: geometryIds}
  }


  /**
   * Enumerate the distinct geometry (solid/face piece) express ids placed
   * at — or under — a STEP occurrence path, across every child Mesh of the
   * model. This is the discovery half of anonymous-geometry addressing
   * (conway#387): the NavTree's "N more…" expansion lists what exists below
   * a part when the tree itself carries no nodes for it, and each returned
   * id is permalink-addressable as `[root, ...path, id]`.
   *
   * Prefix-inclusive like the instance resolver above (geometry paths can be
   * SRR-extended below the tree leaf's path). Returns ids in first-seen
   * (emission) order, deduplicated across meshes and instances; empty when
   * the model carries no geometry-id table (IFC, pre-0.11.0 caches).
   *
   * @param {number} modelID
   * @param {Array<number>} occurrencePath NAUO express ids, root→leaf
   * @return {number[]} distinct geometry express ids (empty when none)
   */
  getGeometryIdsForOccurrencePath(modelID, occurrencePath) {
    const model = this._modelById(modelID)
    if (!model || !Array.isArray(occurrencePath) || occurrencePath.length === 0) {
      return []
    }
    const target = occurrencePathKey(occurrencePath)
    const descendantPrefix = `${target}/`
    const seen = new Set()
    const ids = []
    model.traverse((obj) => {
      // BatchedMesh render path: geometry (solid) ids live in the per-batch
      // `instanceGeometryIds` table, keyed through the same reverse
      // path→batchIds index the instance resolver uses.
      if (obj.isBatchedMesh && obj.occurrencePathToBatchIds) {
        const geometryIds = obj.instanceGeometryIds
        if (!geometryIds) {
          return
        }
        for (const [key, list] of obj.occurrencePathToBatchIds) {
          if (key !== target && !key.startsWith(descendantPrefix)) {
            continue
          }
          for (let i = 0; i < list.length; i++) {
            const geometryExpressId = geometryIds[list[i]]
            if (geometryExpressId !== undefined && !seen.has(geometryExpressId)) {
              seen.add(geometryExpressId)
              ids.push(geometryExpressId)
            }
          }
        }
        return
      }
      const byPath = obj.isMesh ? obj.instanceMap?.occurrencePathToInstanceIds : null
      if (!byPath || typeof obj.instanceMap.getGeometryExpressIdByInstance !== 'function') {
        return
      }
      for (const [key, list] of byPath) {
        if (key !== target && !key.startsWith(descendantPrefix)) {
          continue
        }
        for (let i = 0; i < list.length; i++) {
          const geometryExpressId = obj.instanceMap.getGeometryExpressIdByInstance(list[i])
          if (geometryExpressId !== null && !seen.has(geometryExpressId)) {
            seen.add(geometryExpressId)
            ids.push(geometryExpressId)
          }
        }
      }
    })
    return ids
  }


  /**
   * Traverse a Conway-direct model, build a subset Mesh from every
   * child Mesh's `instanceMap` via `buildSubset(mesh)`, parent each
   * subset under the corresponding source mesh's parent (so the
   * subset inherits the model's world transform), track the set so
   * the next selection can remove them, and install the array as the
   * highlighter's selection. Empty array → highlight cleared.
   *
   * Parenting matters: the highlighter's OutlineEffect only draws
   * edges; the translucent x-ray fill comes from the subset Mesh
   * actually being in the scene tree (rendered as a regular Mesh
   * with the selection material's `transparent + opacity`). Without
   * this step, clicks update selection state but no overlay shows.
   *
   * Mirrors what `attachElementSubsets`'s `createSubset` does for the
   * legacy per-vertex GLB-cache path (elementSubsets.js:329) — same
   * parent-under-source-parent dance + customID slot management,
   * specialised here to the Conway-direct call site instead of being
   * attached as a model method (we don't replace `model.createSubset`
   * because the isolator binds to web-ifc-three's stock version).
   *
   * @param {object} model top-level Object3D (may itself be a Mesh)
   * @param {Function} buildSubset
   *   `mesh` → Mesh|null. Returns the subset Mesh for this child, or
   *   null when the child contributes nothing to the selection.
   * @private
   */
  _setConwaySelectionFromModel(model, buildSubset) {
    this._clearConwaySelectionSubsets()
    const subsets = []
    model.traverse((obj) => {
      if (!obj.isMesh || !obj.instanceMap) {
        return
      }
      const subset = buildSubset(obj)
      if (!subset) {
        return
      }
      const parent = obj.parent ?? this.context.getScene()
      parent.add(subset)
      subset.userData.sourceMesh = obj
      subsets.push(subset)
    })
    this._conwaySelectionSubsets = subsets
    this.highlighter.setHighlighted(subsets.length > 0 ? subsets : null)
  }


  /**
   * Remove the tracked Conway-direct selection subsets from their
   * parents and dispose their per-subset index buffers. Vertex
   * attribute buffers are shared with the source meshes — never
   * disposed here.
   *
   * @private
   */
  _clearConwaySelectionSubsets() {
    if (!this._conwaySelectionSubsets || this._conwaySelectionSubsets.length === 0) {
      this._conwaySelectionSubsets = []
      return
    }
    for (const m of this._conwaySelectionSubsets) {
      m.removeFromParent()
      const subsetGeom = m.geometry
      if (subsetGeom && subsetGeom !== m.userData.sourceMesh?.geometry) {
        subsetGeom.dispose?.()
      }
    }
    this._conwaySelectionSubsets = []
  }


  /**
   * Install a per-instance preselection (hover) subset against the
   * Conway-direct model. Two essential differences from the selection
   * helper:
   *
   *   1. **One mesh, one instance.** Hover always resolves to a single
   *      face → single PlacedGeometry instance, so we build just one
   *      subset from the picked Mesh's own `instanceMap` (no model-
   *      wide traversal — the cache-hit case still works because the
   *      hovered Mesh is one of the per-material child Meshes, and
   *      its map covers exactly the instances in its triangle subset).
   *
   *   2. **Adds, doesn't replace.** The highlighter holds *both* the
   *      selection set and the preselection at once; the user sees the
   *      selected element outlined alongside whatever they're hovering
   *      over. So we `addToHighlighting(subset)` rather than
   *      `setHighlighted([subset])` — replacing would clobber the
   *      selection-level highlights.
   *
   * **Pooling.** A naïve implementation allocates a fresh
   * `BufferGeometry` + `Uint32Array` + `Mesh` per call, which at
   * interactive mouse-move rates on big models (Snowdon, 25k+
   * PlacedGeometries) makes hover visibly stutter from GC pressure.
   * Instead we keep a single `Mesh` alive in `_conwayPreselectionPool`
   * and update its index buffer in place:
   *
   *   - Index buffer grows on demand to the largest instance seen so
   *     far (rounded to a power of two so we don't re-allocate on
   *     every adjacent instance click).
   *   - Vertex attributes are reassigned per hover (cheap reference
   *     copy) so the pool can serve any child Mesh on a cache-hit
   *     multi-Mesh model.
   *   - Parent re-attach only happens when the hovered Mesh's parent
   *     actually changed (within one child Mesh this is a no-op).
   *   - `addToHighlighting` is called once per show; subsequent
   *     hovers leave the pool in the OutlineEffect's selection set.
   *   - Hide path sets `mesh.visible = false` and prunes the
   *     highlighter; nothing is disposed, so the next hover skips
   *     allocation entirely in steady state.
   *
   * The pool object is initialised lazily on first hover so models
   * that never engage `instancePicking` pay nothing.
   *
   * @param {object} pickedMesh the Mesh under the cursor
   * @param {number} faceIndex triangle index from the raycaster hit
   * @private
   */
  _setConwayPreselectionFromHit(pickedMesh, faceIndex) {
    if (!pickedMesh?.instanceMap) {
      this._clearConwayPreselectionSubsets()
      return
    }
    const instanceId = pickedMesh.instanceMap.getInstanceIdByTriangle(faceIndex)
    if (instanceId === null) {
      this._clearConwayPreselectionSubsets()
      return
    }
    const tris = pickedMesh.instanceMap.instanceIdToTriangleIndices.get(instanceId)
    if (!tris || tris.length === 0) {
      this._clearConwayPreselectionSubsets()
      return
    }
    const srcGeom = pickedMesh.geometry
    const srcIndex = srcGeom?.getIndex()
    if (!srcGeom || !srcIndex) {
      this._clearConwayPreselectionSubsets()
      return
    }
    const srcIndexArr = srcIndex.array
    const needed = tris.length * 3

    const pool = this._ensureConwayPreselectionPool(needed)

    // Fill the index buffer in place. Writing past `needed` is
    // harmless since `setDrawRange` below caps the rendered count.
    const dstArr = pool.indexArray
    let w = 0
    for (let i = 0; i < tris.length; i++) {
      const t = tris[i]
      const base = t * 3
      dstArr[w++] = srcIndexArr[base]
      dstArr[w++] = srcIndexArr[base + 1]
      dstArr[w++] = srcIndexArr[base + 2]
    }
    pool.indexAttribute.needsUpdate = true

    // Reassign vertex attributes from the source. Cheap reference
    // copies — the underlying typed arrays are already on the GPU,
    // so this doesn't trigger re-upload. Only iterates when the
    // source actually changed (cache-hit multi-Mesh hover moves
    // between primitives).
    if (pool.attributeSource !== srcGeom) {
      const dstGeom = pool.geometry
      for (const name of Object.keys(srcGeom.attributes)) {
        dstGeom.setAttribute(name, srcGeom.attributes[name])
      }
      pool.attributeSource = srcGeom
    }

    pool.geometry.setDrawRange(0, needed)

    // Re-parent only when the hovered Mesh's parent changed. Avoids
    // scene-graph churn while hovering within one child Mesh.
    const parent = pickedMesh.parent ?? this.context.getScene()
    if (pool.mesh.parent !== parent) {
      pool.mesh.removeFromParent()
      parent.add(pool.mesh)
    }
    pool.mesh.userData.sourceMesh = pickedMesh
    pool.mesh.visible = true
    // `visible` is no change the hooks see (renderDemandHooks.js).
    requestPaint()

    if (!pool.inHighlighter) {
      this.highlighter.addToHighlighting(pool.mesh)
      pool.inHighlighter = true
    }
  }


  /**
   * Lazy-init / grow the preselection mesh pool. Returns the live
   * pool object. Called by `_setConwayPreselectionFromHit` immediately
   * before each fill; the `neededIndexLen` arg drives the growth
   * policy (round-up to a power of 2 keeps reallocs sparse across a
   * model's normal range of instance triangle counts).
   *
   * @param {number} neededIndexLen
   * @return {object} the pool — `{mesh, geometry, indexArray, indexAttribute, inHighlighter, attributeSource}`
   * @private
   */
  _ensureConwayPreselectionPool(neededIndexLen) {
    let pool = this._conwayPreselectionPool
    if (!pool) {
      const geometry = new BufferGeometry()
      const mesh = new Mesh(geometry, this.selector.getPreselectionMaterial())
      // The pool sits in the scene tree once a hover lands it there.
      // Without raycast-invisible the pool would compete with source
      // meshes for picks (it's geometrically coplanar with whichever
      // instance it's currently visualising).
      mesh.raycast = () => {/* raycast-invisible — see IfcInstanceMap subset */}
      mesh.visible = false
      mesh.userData.isConwayPreselectionPool = true
      pool = {
        mesh,
        geometry,
        indexArray: null,
        indexAttribute: null,
        attributeSource: null,
        inHighlighter: false,
      }
      this._conwayPreselectionPool = pool
    }
    // Grow if needed. Round up to the next power of 2 so adjacent
    // hovers of slightly-different instance sizes reuse the same
    // buffer without reallocation.
    if (!pool.indexArray || pool.indexArray.length < neededIndexLen) {
      const cap = nextPow2(Math.max(neededIndexLen, MIN_PRESELECTION_INDEX_CAP))
      pool.indexArray = new Uint32Array(cap)
      pool.indexAttribute = new BufferAttribute(pool.indexArray, 1)
      pool.geometry.setIndex(pool.indexAttribute)
    }
    return pool
  }


  /**
   * Hide the preselection pool. Sets `mesh.visible = false`, prunes
   * the highlighter, leaves the pool's GPU buffers alone so the next
   * hover is allocation-free. Idempotent.
   *
   * Named `_clearConwayPreselectionSubsets` (plural) for symmetry
   * with the older pluggable-tracker callers — kept stable so the
   * `_clearPreselectionForAllModels` site doesn't need to change.
   *
   * @private
   */
  _clearConwayPreselectionSubsets() {
    const pool = this._conwayPreselectionPool
    if (!pool) {
      return
    }
    if (pool.inHighlighter) {
      this.highlighter.removeFromHighlighting(pool.mesh)
      pool.inHighlighter = false
    }
    // Called on every hover miss, so ask only when this hid something.
    if (pool.mesh.visible) {
      requestPaint()
    }
    pool.mesh.visible = false
  }


  /**
   * The model, or while a load is still streaming and has none, its rows
   * (`streamingBatchPick.js#streamingTablesModel`): the per-instance queries
   * then answer for what is on screen, as they will for the finished model.
   *
   * @param {number} modelID
   * @return {object|null} something with `traverse`
   */
  _modelOrStreamingTables_(modelID) {
    const model = this._modelById(modelID)
    if (model) {
      return model
    }
    try {
      return streamingTablesModel(this.context?.getModelRoot?.() ?? null)
    } catch {
      // A disposed viewer.
      return null
    }
  }


  /**
   * Look up a registered model by modelID. Today the viewer holds
   * at most one model and call-sites always pass `0`; we still index
   * for symmetry with the underlying `ifcModels` array.
   *
   * @param {number} modelID
   * @return {object|null}
   * @private
   */
  _modelById(modelID) {
    const models = this.IFC?.context?.items?.ifcModels
    if (!Array.isArray(models)) {
      return null
    }
    return models[modelID] ?? null
  }


  /** Take the hover highlight off, wherever it was drawn. */
  clearHover() {
    this.selector.togglePreselectionVisibility(false)
    this._clearPreselectionForAllModels()
    // A hover the overlay drew asked for its own clear; one painted any
    // other way needs a full paint to come off (`_askForHoverPaint`).
    if (this._isHoverPaintedInFull) {
      this._isHoverPaintedInFull = false
      requestPaint()
    }
  }


  /**
   * Preview a tree row's element in the scene, as a hover (the path
   * dropdown's tree under `?feature=shell2`, design/new/interface-shell.md
   * Follow-up Y, #2555; the UI side is Components/NavTree/rowHoverPreview.js).
   *
   * One hover at a time: the preview replaces whatever hover is showing, and
   * the scene's picker takes the hover back on its next pick over the canvas
   * (`highlightIfcItem`). It goes through the very paths the scene's hover
   * does, so it changes nothing a hover doesn't: no selection, no store, no
   * URL. Drawn by the hover overlay on a cached frame in `look`; where the
   * overlay can't draw it (off, or a batch it can't draw) the hover recolour
   * draws it instead, in the fill look. An instance hidden by Hide, Isolate
   * or residency is never drawn: the overlay draws only what its batch draws
   * (hoverOverlay.js#isDrawable), and a recolour of a hidden instance shows
   * nothing.
   *
   * Batched models only (IFC and STEP both load batched), as the ids are
   * the batched tables' (parent express ids, or global occurrence ids).
   *
   * @param {{ids: Array<number>, byOccurrence: boolean, model: *}|null} target
   *   the row's parent express ids, or its occurrence ids when
   *   `byOccurrence`; `model`, when given, is `treeRowPreviewModel()` as the
   *   row was entered, and a target for a model no longer shown is dropped
   *   (rowHoverPreview.js, "No preview lands on another model")
   * @param {string} [look] a hoverOverlay.js `HoverLook`
   * @return {boolean} whether anything was put up
   */
  previewTreeRow(target, look) {
    if (this._isHoverSuspended || !target || !Array.isArray(target.ids) || target.ids.length === 0) {
      return false
    }
    if ('model' in target && target.model !== this.treeRowPreviewModel()) {
      return false
    }
    const model = this._modelOrStreamingTables_(0)
    if (!model || !isBatchedModel(model)) {
      return false
    }
    // Take the scene's hover (or a previous row's) off first, which also
    // resets the picker's dedup key, so a pick of the same instance after
    // the preview is drawn again rather than skipped as unchanged.
    this.clearHover()
    const {ids, byOccurrence} = target
    const color = this.selector.getPreselectionMaterial()?.color
    const overlay = this.highlighter?.hoverOverlay ?? null
    const isOverlaid = overlay !== null &&
      overlay.setHover(() => resolveBatchedHighlight(model, ids, byOccurrence), color, look)
    if (!isOverlaid) {
      if (byOccurrence) {
        applyBatchedInstancePreselection(model, ids, color)
      } else {
        applyBatchedPreselection(model, ids, color)
      }
      this._isHoverRecoloured = true
      this._askForHoverPaint()
    }
    this._isRowPreviewShown = true
    return true
  }


  /** Take a tree row's preview off, if it is still the hover showing. */
  clearTreeRowPreview() {
    if (this._isRowPreviewShown) {
      this._isRowPreviewShown = false
      this.clearHover()
    }
  }


  /**
   * Which model a tree row's preview is for: the session root shown (one
   * object for a model's whole load, streaming or finished, where the model
   * object itself changes; another model's open attaches another root), or
   * the model where nothing is attached.
   *
   * @return {object|null}
   */
  treeRowPreviewModel() {
    return this.attached ?? this._modelById(0) ?? null
  }


  /**
   * What a tree row's resolved instances depend on, for the row memo
   * (rowHoverPreview.js): the model, and every edit since its load (each
   * edit bumps its batch's revision, model/batchedEdit.js).
   *
   * @return {Array<*>} compared element by element
   */
  treeRowPreviewGeneration() {
    const model = this._modelOrStreamingTables_(0)
    let revisions = 0
    if (model) {
      eachBatch(model, (mesh) => {
        revisions += batchEditRevision(mesh)
      })
    }
    return [model, revisions]
  }


  /**
   * Stop or restart hover highlighting (Street View mode stops it while
   * walking). Stopping takes the current hover off.
   *
   * @param {boolean} isSuspended
   */
  setHoverSuspended(isSuspended) {
    this._isHoverSuspended = Boolean(isSuspended)
    if (this._isHoverSuspended) {
      this.clearHover()
    }
  }


  /**
   * Highlights the item pointed by the cursor.
   *
   */
  async highlightIfcItem() {
    // A pick over the canvas: the hover is the scene's again (a row preview
    // it replaces is the row's to forget, previewTreeRow).
    this._isRowPreviewShown = false
    // Street View mode (viewer/walk/WalkController.js): the pointer is locked
    // or drives the look, so what's under it isn't being pointed at.
    const found = this._isHoverSuspended ? null : this.context.castRayIfc()
    if (!found) {
      this.clearHover()
      return
    }
    const id = this.getPickedItemId(found)
    if ((id === null || id === undefined) || !this.isolator.canBePickedInScene(id)) {
      return
    }
    const model = this._modelForPickedObject(found.object)
    if (!modelHasCapability(model, 'expressIdPicking')) {
      return
    }
    if (modelHasCapability(model, 'instancePicking')) {
      // Conway-direct path: per-instance preselection. Resolves the
      // raycaster hit's faceIndex through the picked Mesh's own
      // `instanceMap` to find the exact PlacedGeometry under the
      // cursor, then highlights just its triangles. Matches the click
      // handler's no-shift semantic — hover preview should match what
      // a click would select.
      this._setConwayPreselectionFromHit(found.object, found.faceIndex)
    } else if (modelHasCapability(model, 'batchedPicking')) {
      // BatchedMesh render path: recolor in place (setColorAt). Coexists with
      // — and paints over — the selection recolor; cleared on cursor-leave by
      // `_clearPreselectionForAllModels`.
      //
      // Prefer the hovered INSTANCE (its global occurrence id, straight off
      // the hit's batchId — the same table the click funnel reads) over its
      // parent product. Parent-level hover paints every instance sharing that
      // `instanceParents` entry, which for a no-NAUO multibody STEP is the
      // whole model: hovering one body of BLSN_007 turned the entire hull
      // cyan (test-models-private#98). Falls back to the parent for models
      // whose batches carry no occurrence table (IFC, older cached batched
      // artifacts), where product-level hover is the correct granularity.
      //
      // Dedup: `highlightIfcItem` fires per animation frame while the cursor
      // rests and a repaint re-uploads the colours texture, so skip when the
      // hovered thing hasn't changed. The key must be the instance whenever
      // we highlight per instance — every body of a no-NAUO product shares
      // one parent id, so a parent-keyed dedup would pin the highlight to
      // whichever body was hovered first.
      const hovered = this._batchedHoverTarget(found)
      if (hovered.key !== this._lastBatchedPreselectKey) {
        this._lastBatchedPreselectKey = hovered.key
        const preMat = this.selector.getPreselectionMaterial()
        const byOccurrence = hovered.occurrenceId !== null
        const ids = byOccurrence ? [hovered.occurrenceId] : [id]
        // The hover overlay (three/hoverOverlay.js, on by default; off with
        // `?feature=disableHoverOverlay` or the prod rollback): draw the hover on
        // the cached frame rather than recolour the batch, which would repaint
        // the whole model. The overlay asks for its own (overlay-only) paint.
        // Where it can't draw this hover (a transmissive batch, …) it says so
        // and the recolour below runs instead, as without the flag.
        const overlay = this.highlighter?.hoverOverlay ?? null
        const isOverlaid = overlay !== null &&
          overlay.setHover(() => resolveBatchedHighlight(model, ids, byOccurrence), preMat?.color)
        if (isOverlaid) {
          if (this._isHoverRecoloured) {
            clearBatchedPreselection(model)
            this._isHoverRecoloured = false
          }
        } else {
          if (byOccurrence) {
            applyBatchedInstancePreselection(model, ids, preMat?.color)
          } else {
            applyBatchedPreselection(model, ids, preMat?.color)
          }
          this._isHoverRecoloured = true
          this._askForHoverPaint()
        }
      }
    } else if (modelHasCapability(model, 'ifcSubsets')) {
      // Real-IFC path: web-ifc-three's preselection.pick handles
      // subset construction.
      await this.selector.preselectFromPick(found)
      this.highlightPreselection()
    } else if (typeof model.createSubset === 'function') {
      // Per-vertex-element-ID path: synthesise a preselection
      // subset from the per-vertex attribute. The `'preselection'`
      // customID slot replaces the previous one each call, matching
      // IfcSelector.preselection semantics (hover replaces).
      //
      // Pass selector.preselection.material — the theme-blue
      // translucent overlay CadView installs at viewer init.
      // Without it the subset reuses the source material and no
      // visible overlay shows (only the outline edges).
      const subsetMeshes = model.createSubset({
        ids: [id],
        customID: 'preselection',
        removePrevious: true,
        material: this.selector.getPreselectionMaterial(),
      })
      for (const mesh of subsetMeshes) {
        this.highlighter.addToHighlighting(mesh)
      }
    }
    if (!modelHasCapability(model, 'batchedPicking')) {
      this._askForHoverPaint()
    }
  }


  /**
   * With the hover overlay on, a canvas pointer move opens no settle window
   * (renderDemandHooks.js#attachSessionNets), so a hover that changes the
   * picture other than through the overlay asks for a full paint itself:
   * every non-batched hover path, the recolour fallback, and the clear when
   * the cursor leaves the model. Without the overlay the settle window still
   * covers them, so this asks for nothing and those paths are as before.
   *
   * @private
   */
  _askForHoverPaint() {
    if (this.highlighter?.hoverOverlay) {
      this._isHoverPaintedInFull = true
      requestPaint()
    }
  }


  /**
   * Resolve a BatchedMesh raycast hit to what the hover highlight should
   * paint: the instance's global occurrence id when its batch carries the
   * table, else null (parent-level hover). `key` is the dedup key for the
   * per-frame hover throttle — namespaced by mode so the two id spaces
   * (occurrence ids and parent express ids) can't alias each other.
   *
   * O(1) per mouse-move: one typed-array index, no traversal. Deliberately
   * reads the hit's own `batchId` rather than re-deriving it, since
   * `getPickedItemId` already proved it in range on this same hit.
   *
   * @param {object} found raycaster hit (`object`, `batchId`)
   * @return {object} `{occurrenceId, key}` — occurrenceId null when unknown
   * @private
   */
  _batchedHoverTarget(found) {
    const mesh = found?.object
    const batchId = found?.batchId
    if (!mesh?.isBatchedMesh || batchId === undefined || batchId < 0) {
      return {occurrenceId: null, key: undefined}
    }
    const occurrenceId = mesh.instanceOccurrenceIds?.[batchId]
    if (occurrenceId === undefined) {
      return {occurrenceId: null, key: `p:${mesh.instanceParents?.[batchId]}`}
    }
    return {occurrenceId, key: `o:${occurrenceId}`}
  }


  /**
   * Drop any per-model preselection subset when the cursor leaves
   * all geometry. Mirrors what `selector.togglePreselectionVisibility(false)`
   * does for the real-IFC path — preselection is hover-only and
   * should not linger off-model.
   *
   * @private
   */
  _clearPreselectionForAllModels() {
    // Conway-direct preselection lives on the viewer (a single tracker
    // slot, not on each model) — clear it before walking models for
    // the legacy per-vertex subset removal. Cheap no-op when the slot
    // is empty / the flag isn't on.
    //
    // TODO(preselection-routing): the two clears are independent today
    // (different storage), but if Conway-direct models eventually also
    // gain a per-model `removeSubset('preselection')` (e.g. via the
    // isolate-routing follow-up that unifies subset construction —
    // viewer-replacement.md §3b.iii item 1), the order will matter.
    // The Conway path takes precedence on `instancePicking` models, so
    // it clears first; the IFC-model walk is a no-op then. Worth
    // revisiting once the unified subset API lands so this routing
    // logic stays in one place instead of being split between
    // ShareViewer (Conway) and each model's `removeSubset` (legacy).
    this._clearConwayPreselectionSubsets()
    // Reset the batched hover-dedup so re-entering the same instance repaints.
    this._lastBatchedPreselectKey = undefined
    // The overlay's hover, if one is up: it asks for its own overlay paint.
    this.highlighter?.hoverOverlay?.clear()
    this._isHoverRecoloured = false
    const models = this.IFC?.context?.items?.ifcModels
    if (!Array.isArray(models)) {
      return
    }
    for (const m of models) {
      if (modelHasCapability(m, 'batchedPicking')) {
        // Batched path: undo the hover recolor (restores selection / original).
        clearBatchedPreselection(m)
      } else if (typeof m?.removeSubset === 'function') {
        m.removeSubset('preselection')
      }
    }
  }


  /**
   * Take this viewer's selection and hover paint off `models` and let go of
   * every reference it took to them: a root's detach (viewer/rootAttachment.js,
   * layering.md §4.6). The selection subsets and the hover pool hang under the
   * model's own meshes with this viewer's highlight materials, so they leave
   * the root here, before its content is disposed with it
   * (model/disposeRoot.js). The pool itself is kept, with its index buffer,
   * for the next model; only the vertex attributes it borrowed are dropped.
   * The logical selection is the model's state and is not touched; an attach
   * paints it again (IfcIsolator#paintSelectionFromState).
   *
   * @param {Array<object>} models the root's registered models
   */
  forgetModelPaint(models) {
    // Each on its own, the two that hang this viewer's materials under the
    // model first: one that throws must not leave them in the root, whose
    // dispose follows (model/disposeRoot.js; review of #2427, round 2).
    const steps = [
      () => this._takePreselectionPoolOffModel_(),
      () => this._clearConwaySelectionSubsets(),
      () => this._clearPreselectionForAllModels(),
      () => this.highlighter?.setHighlighted(null),
      () => models.forEach((model) => {
        if (modelHasCapability(model, 'batchedPicking')) {
          clearBatchedSelection(model)
        }
      }),
    ]
    for (const step of steps) {
      try {
        step()
      } catch (e) {
        debug(WARN).warn('ShareViewer#forgetModelPaint: a step failed:', e)
      }
    }
    this._selectedExpressIds = []
  }


  /**
   * Take the hover pool out of the model it last hovered, and drop the
   * vertex attributes it borrowed from it; the pool and its index buffer
   * are kept for the next model (forgetModelPaint).
   *
   * @private
   */
  _takePreselectionPoolOffModel_() {
    const pool = this._conwayPreselectionPool
    if (!pool) {
      return
    }
    pool.mesh.removeFromParent()
    pool.mesh.userData.sourceMesh = null
    for (const name of Object.keys(pool.geometry.attributes)) {
      pool.geometry.deleteAttribute(name)
    }
    pool.attributeSource = null
  }


  /**
   * Walk a picked Object3D's ancestor chain to find the registered
   * model it belongs to. Necessary because the raycast hit gives us
   * a leaf Mesh, but capabilities live on the model root.
   *
   * @param {object} pickedObject
   * @return {object|null}
   * @private
   */
  _modelForPickedObject(pickedObject) {
    const models = this.IFC?.context?.items?.ifcModels
    if (!Array.isArray(models) || models.length === 0 || !pickedObject) {
      return null
    }
    const modelSet = new Set(models)
    let cursor = pickedObject
    while (cursor) {
      if (modelSet.has(cursor)) {
        return cursor
      }
      cursor = cursor.parent
    }
    // Fallback: single-model case (the common case today).
    return models[0] ?? null
  }


  /**
   * applies Preselection effect on an Element by Id
   *
   * @param {number} modelId
   * @param {number[]} expressIds express Ids of the elements
   */
  async preselectElementsByIds(modelId, expressIds) {
    const filteredIds = expressIds.filter((id) => this.isolator.canBePickedInScene(id)).map((a) => parseInt(a))
    debug().log('ShareViewer#preselectElementsByIds, filteredIds:', filteredIds)
    if (filteredIds.length) {
      await this.selector.preselectByIds(modelId, filteredIds, false, true)
      this.highlightPreselection()
    }
  }

  /**
   * adds the highlighting (outline effect) to the currently preselected element in the viewer
   */
  highlightPreselection() {
    // Deconstruct the preselection meshes set to get the first element in set
    // The preselection set always contains only one element or none
    const [targetMesh] = this.selector.getPreselectionMeshes()
    this.highlighter.addToHighlighting(targetMesh)
  }


  /** @param {Mesh} mesh */
  addToHighlighting(mesh) {
    this.highlighter.addToHighlighting(mesh)
  }


  /** @param {Array<Mesh>} meshes */
  setHighlighted(meshes) {
    this.highlighter.setHighlighted(meshes)
  }


  /**
   * Paint a selection made while a Conway load is still in flight, before
   * there is a model for `setSelection` to paint: on the parse-time preview
   * meshes (open-205 #2043), and on the durable batches streaming in
   * (`streamingBatchPick.js`), which keep painting rows that arrive later. A
   * no-op once the load has finished; the finished model's highlight is
   * `setSelection`'s.
   *
   * @param {Array<number>} expressIds the selected elements
   * @param {object} [narrowing]
   * @param {Array<number>} [narrowing.instanceIds] a scene pick's instance:
   *   on the streaming batches, only it is painted
   * @param {Array<number>|null} [narrowing.occurrencePath] a STEP
   *   occurrence: its rows, and its descendants', are painted, including
   *   rows that stream in later
   * @param {number|null} [narrowing.solidExpressId] the occurrence's one
   *   named body, when the selection is a body
   * @param {boolean} [narrowing.instancesExact] `instanceIds` are a scene
   *   pick's own, which then decide alone
   * @param {number|null} [narrowing.rootGeometryId] the shell a root-level
   *   STEP pick hit (NavTreeSlice#selectedRootGeometryId), which alone tells
   *   it from the product's other root shells
   * @return {number} preview meshes and streaming rows painted
   */
  setPreviewSelection(expressIds, {
    instanceIds = [], occurrencePath = null, solidExpressId = null, instancesExact = false,
    rootGeometryId = null,
  } = {}) {
    let root = null
    try {
      root = this.context?.getModelRoot?.() ?? null
    } catch {
      // A disposed viewer (a selection effect outliving a model switch).
      return 0
    }
    if (root === null) {
      return 0
    }
    const material = this.selector?.getSelectionMaterial?.() ?? null
    const painted = paintPreviewSelection(root, expressIds, material, occurrencePath, solidExpressId, rootGeometryId) +
      paintStreamingSelection(root,
        {parents: expressIds, instances: instanceIds, occurrencePath, solidExpressId, instancesExact, rootGeometryId},
        material?.color ?? null)
    // The scene changed under a viewer that may be painting on demand.
    this.context.getRenderDemand?.()?.invalidate()
    return painted
  }


  /**
   * Highlights the item pointed by the cursor.
   *
   * @param {object} picked item
   * @return {number} element id
   */
  getPickedItemId(picked) {
    const mesh = picked.object
    // BatchedMesh path (`?feature=batchedMesh`): the parent IFC product id
    // lives in the per-batch `instanceParents` table keyed by `batchId`,
    // not on any vertex — there's no per-face expressID to read. Resolve it
    // here so hover-preselection (highlightIfcItem) matches the click path.
    if (mesh.isBatchedMesh && mesh.instanceParents) {
      const batchId = picked.batchId
      if (batchId === undefined || batchId < 0) {
        return null
      }
      return mesh.instanceParents[batchId]
    }
    if (!areDefinedAndNotNull(mesh.geometry, picked.faceIndex)) {
      return null
    }
    // The viewer's one manager with a viewer per open; with one viewer for
    // the page (open-t200 slice 2d) there is none, and the picked model's own
    // answers: a mesh model's (Loader.js#convertToShareModel) is patched for
    // it, and a model without one reads the per-vertex attribute as the
    // viewer's did.
    const manager = this.IFC?.loader?.ifcManager ?? this._modelForPickedObject(mesh)?.ifcManager
    return typeof manager?.getExpressId === 'function' ?
      manager.getExpressId(mesh.geometry, picked.faceIndex) :
      expressIdOfFace(mesh.geometry, picked.faceIndex)
  }


  /**
   * Uses the internal renderer to take a screenshot of the current scene.
   *
   * The image may be fetched to bytes with:
   *
   *   const res = await fetch(dataURI)
   *   const img = await res.blob()
   *
   * @return {string}
   */
  takeScreenshot() {
    // newScreenshot() lives on the fork's IfcRenderer wrapper (it spins up
    // an offscreen WebGLRenderer). It is not on the underlying WebGLRenderer
    // that getRenderer() returns. Will be inlined into ShareViewer when
    // the fork's IfcRenderer is dropped (§3a, Phase 5).
    return this.context.getLegacyRendererWrapper().newScreenshot()
  }
}
