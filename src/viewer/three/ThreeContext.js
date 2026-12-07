import {Camera, Object3D, Plane, Scene, Vector2, WebGLRenderer} from 'three'


/**
 * ThreeContext — layered wrapper over the renderer / scene / camera /
 * input mechanics. Replaces ad-hoc reads of the legacy `IfcContext`
 * (from `web-ifc-viewer`) from the rest of the codebase.
 *
 * Per design/new/viewer-replacement.md §3a, every consumer in
 * `src/Components`, `src/Containers`, and the in-repo viewer modules
 * should access scene / camera / renderer / input through the methods
 * on this class. Direct property reach-throughs into the underlying
 * fork (e.g. `context.scene.scene.children`, `context.renderer.update`,
 * `context.ifcCamera.cameraControls`) are migrated to documented
 * accessors here so the eventual fork removal is a localized swap.
 *
 * The instance owns no three.js state of its own yet — it forwards to
 * the legacy context held internally. That changes in Phase 5 of the
 * spec, when the fork's `IfcContext` is dropped and `ThreeContext`
 * directly owns the `Scene`, `Camera`, `WebGLRenderer`, `CSS2DRenderer`,
 * `camera-controls`, and the resize / dispose machinery. The public
 * surface here stays the same across that swap; call-sites need not
 * change again.
 */
export default class ThreeContext {
  /**
   * @param {object} legacyContext An `IfcContext` instance from the
   *     `web-ifc-viewer` fork.
   */
  constructor(legacyContext) {
    this._legacy = legacyContext
  }


  // -- Three primitives ------------------------------------------------------


  /** @return {Scene} */
  getScene() {
    return this._legacy.getScene()
  }


  /** @return {Camera} */
  getCamera() {
    return this._legacy.getCamera()
  }


  /**
   * The underlying WebGLRenderer (not the fork's `IfcRenderer` wrapper).
   * Suitable for read-only access (`.domElement`, `.info`) and the
   * `.dispose()` / `.forceContextLoss()` calls made by viewer.js
   * teardown.
   *
   * @return {WebGLRenderer}
   */
  getRenderer() {
    return this._legacy.getRenderer()
  }


  /** @return {HTMLCanvasElement} */
  getDomElement() {
    return this._legacy.getDomElement()
  }


  /** @return {Array<Plane>} */
  getClippingPlanes() {
    return this._legacy.getClippingPlanes()
  }


  // -- Mouse / input ---------------------------------------------------------


  /**
   * Pointer position in normalized device coordinates ([-1, 1] in both
   * axes), kept up to date by the legacy context's mousemove listener.
   *
   * Returns the same `Vector2` instance every call — do not mutate it,
   * and do not retain a reference across frames (its values change in
   * place on every pointer event). Read-only consumers like
   * `Raycaster.setFromCamera` are the intended use.
   *
   * @return {Vector2}
   */
  getNormalizedMousePosition() {
    return this._legacy.mouse.position
  }


  // -- Camera controls -------------------------------------------------------


  /**
   * The npm `camera-controls` instance driving orbit / pan / zoom for the
   * scene. Use this rather than `viewer.IFC.context.ifcCamera.cameraControls`.
   *
   * Returns `null` if the camera subsystem is missing — primarily during
   * viewer teardown, where pointer events can still fire after the fork's
   * `ifcCamera` field has been cleared. Callers should treat `null` as
   * "controls not currently available" rather than guarding on it.
   *
   * @return {object|null}
   */
  getCameraControls() {
    return this._legacy?.ifcCamera?.cameraControls ?? null
  }


  /**
   * Fit the current camera to the bounds of the loaded model(s) using
   * whichever nav mode is active.
   *
   * @param {Object3D} [model] framing target; defaults to the session root
   *   this viewer shows (setModelRoot)
   */
  fitModelToFrame(model = null) {
    this._legacy.ifcCamera.currentNavMode.fitModelToFrame(model)
  }


  /**
   * Size the dolly range (`minDistance`/`maxDistance`) and the camera's
   * near/far clip planes to `model`'s bounds, without moving the camera.
   *
   * Call this on every model load, including the ones that restore a
   * permalinked camera pose instead of framing the model — see
   * OrbitControl#fitCameraLimitsToModel for why skipping it clips the
   * model against the default far plane (#1652).
   *
   * @param {Object3D} [model] framing target; defaults to the session root
   *   this viewer shows (setModelRoot)
   */
  fitCameraLimitsToModel(model = null) {
    this._legacy.ifcCamera.currentNavMode.fitCameraLimitsToModel(model)
  }


  /**
   * The session root this viewer shows (model/loadEvents.js): what a fit
   * with no target frames, and where the preview and streaming picks look.
   * Set by ShareViewer#attach.
   *
   * @param {Object3D|null} root
   */
  setModelRoot(root) {
    this._legacy.modelRoot = root
  }


  /** @return {Object3D|null} the session root this viewer shows, if any */
  getModelRoot() {
    return this._legacy?.modelRoot ?? null
  }


  // -- Loaded-model registry -------------------------------------------------


  /**
   * The list of IFC-like models currently loaded. Callers may mutate the
   * returned array directly — its mutation surface is what registers a
   * model with the fork's downstream IFC machinery. Once the IfcModelService
   * lands (Phase 3 of the spec) this becomes immutable and a setter on
   * the service takes over.
   *
   * @return {Array<Object3D>}
   */
  getLoadedModels() {
    return this._legacy.items.ifcModels
  }


  /**
   * The list of models the picker raycasts against. Mutated by
   * `Isolator` when switching between full-model, hide-subset, and
   * isolate-subset views.
   *
   * @return {Array<Object3D>}
   */
  getPickableModels() {
    return this._legacy.items.pickableIfcModels
  }


  // -- Raycasting ------------------------------------------------------------


  /**
   * Raycast the loaded IFC-like models using the current pointer.
   * Returns the closest three.js `Intersection`
   * (`{object, distance, point, face, faceIndex, ...}`), or `null`.
   * Passthrough to the fork's internal raycaster today; will be replaced
   * with the in-repo Picker service when ThreeContext takes over input
   * ownership (§3a, Phase 5).
   *
   * @return {object|null}
   */
  castRayIfc() {
    return this._legacy.castRayIfc()
  }


  /**
   * Raycast against an arbitrary list of objects with the current pointer.
   * Returns the array of three.js `Intersection` records (sorted
   * nearest-first), or an empty array if nothing was hit. Same passthrough
   * caveat as `castRayIfc()`.
   *
   * @param {Array<Object3D>} items
   * @return {Array<object>}
   */
  castRay(items) {
    return this._legacy.castRay(items)
  }


  // -- Render loop -----------------------------------------------------------


  /**
   * Replace the per-frame update function used by the renderer. Used by
   * `Highlighter` to substitute an `EffectComposer.render()` path that
   * runs the outline-effect pipeline.
   *
   * The function is invoked once per frame with `(delta)` and is not
   * bound to any particular `this` — callers should close over whatever
   * state they need rather than reading off the invocation receiver.
   *
   * @param {Function} fn invoked once per frame with `(delta)`.
   */
  setRenderUpdate(fn) {
    this._legacy.renderer.update = fn
  }


  /**
   * Hand the renderer the composer every frame is drawn through
   * (CustomPostProcessor's), so its buffers are resized with the canvas
   * (IfcRenderer#adjustRendererSize, #2521). Null lets it go.
   *
   * @param {object|null} composer a postprocessing EffectComposer
   */
  setFrameComposer(composer) {
    this._legacy?.renderer?.setComposer?.(composer)
  }


  /**
   * Run `fn` once per animation frame in the viewer's own loop, as one of its
   * components: under `?feature=renderOnDemand` before the frame's paint
   * (IfcContext#updateAllComponents), otherwise in registration order, after
   * it. For per-frame scene upkeep that follows the camera (PlaceMark's
   * sprite scale), so it needs no rAF loop of its own, and a change it makes
   * shows in the same frame. A change still has to ask for its paint
   * (`requestPaint`), or a viewer painting on demand won't show it.
   *
   * @param {Function} fn called with the frame's delta in seconds
   * @return {Function} stops calling it; idempotent
   */
  onFrame(fn) {
    const component = {update: fn}
    // A test harness's legacy stand-in may have no component list; the
    // vendored IfcContext always does.
    if (typeof this._legacy?.addComponent !== 'function') {
      return () => undefined
    }
    this._legacy.addComponent(component)
    return () => {
      const components = this._legacy?.items?.components
      const at = components?.indexOf(component) ?? -1
      if (at >= 0) {
        components.splice(at, 1)
      }
    }
  }


  /**
   * The viewer's on-demand painting state (open-205 #2043): inert outside a
   * progressive load, and while one streams, what decides whether a frame
   * paints. See `renderDemand.js`.
   *
   * @return {object|null} the RenderDemand, or null on a context without one
   */
  getRenderDemand() {
    return this._legacy?.renderDemand ?? null
  }


  // -- Legacy escape hatches (kept narrow on purpose) -----------------------


  /**
   * The fork's `IfcRenderer` wrapper. Only retained for the
   * `Clipper.updateRendererPlanes()` path, which sets a few fields on
   * the wrapper itself. Goes away with the unified Clipper (§3c).
   *
   * @deprecated prefer `getRenderer()` plus a documented setter on this class.
   * @return {object}
   */
  getLegacyRendererWrapper() {
    return this._legacy.renderer
  }


  /**
   * Dispose passthrough. The fork's `IfcViewerAPI.dispose()` calls
   * `this.context.dispose()`; since we replaced that reference with this
   * wrapper, we need to forward the call.
   */
  dispose() {
    if (this._legacy && typeof this._legacy.dispose === 'function') {
      this._legacy.dispose()
    }
    this._legacy = null
  }
}
