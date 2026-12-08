import {Color} from 'three'
import {getMeshMaterials} from '../model/ShareModel'
import {ShareViewer} from '../viewer/ShareViewer'
import {isFeatureEnabled} from '../FeatureFlags'
import {getEngineHost} from '../engine/EngineHost'
import {createFrameHoverPicker, createTimerHoverPicker} from '../viewer/hoverPick'
import {isSingleViewerOn} from '../utils/singleViewerMode'


// Track the current viewer for cleanup so a subsequent call to
// initViewer() can dispose its WebGL/Three.js resources before
// constructing a new one.  Keeps GPU memory bounded across model loads.
let currentViewer = null
let mouseDownHandler = null
let mouseUpHandler = null
let mouseMoveHandler = null
let mouseLeaveHandler = null
let hoverCanvas = null
let hoverPicker = null
let stopHoverFrame = null
// The current viewer build's idle-engine lease (initViewer).
let viewerEngineLease = null


// Texture map slots that may exist on a Three.js material; iterated by
// disposeViewer to release any GPU textures the scene holds.
const TEXTURE_MAP_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'bumpMap',
  'displacementMap',
  'alphaMap',
  'lightMap',
  'envMap',
]


/**
 * Dispose the previous viewer and all its resources.
 */
export function disposeViewer() {
  if (!currentViewer) {
    return
  }
  try {
    if (mouseDownHandler) {
      window.removeEventListener('mousedown', mouseDownHandler)
    }
    if (mouseUpHandler) {
      window.removeEventListener('mouseup', mouseUpHandler)
    }
    if (mouseMoveHandler) {
      window.removeEventListener('mousemove', mouseMoveHandler)
    }
    if (mouseLeaveHandler) {
      hoverCanvas?.removeEventListener('mouseleave', mouseLeaveHandler)
    }
    mouseLeaveHandler = null
    hoverCanvas = null
    stopHoverFrame?.()
    stopHoverFrame = null
    hoverPicker?.dispose()
    hoverPicker = null
    mouseDownHandler = null
    mouseUpHandler = null
    mouseMoveHandler = null

    if (currentViewer._resizeObserver) {
      currentViewer._resizeObserver.disconnect()
      currentViewer._resizeObserver = null
    }

    // A viewer frees only its own things, never a session's root
    // (layering.md §4.6): take a root still shown out of the scene before the
    // walk below. The binder has normally done it already (CadView's
    // initViewerCb, a session's `closing`); its content is the session's to
    // free (model/disposeRoot.js).
    currentViewer.detach?.(currentViewer.attached)

    // A degenerate scene (a partial test mock, or a viewer torn down before its
    // scene was built) has no `traverse` — skip the per-object GPU cleanup
    // rather than throwing into the outer catch, which logged "Error disposing
    // viewer: scene.traverse is not a function" on every such teardown.
    const scene = currentViewer.context.getScene()
    if (scene && typeof scene.traverse === 'function') {
      scene.traverse((obj) => {
        if (obj.geometry) {
          obj.geometry.dispose()
        }
        const materials = getMeshMaterials(obj)
        if (materials.length > 0) {
          materials.forEach((mat) => {
            TEXTURE_MAP_SLOTS.forEach((slot) => {
              if (mat[slot]) {
                mat[slot].dispose()
              }
            })
            mat.dispose()
          })
        }
      })
    }

    const renderer = currentViewer.context.getRenderer()
    if (renderer && typeof renderer.dispose === 'function') {
      renderer.dispose()
    }
    // renderer.dispose() does not free the WebGL context itself; force
    // context loss so the browser can reclaim it.  Browsers cap active
    // WebGL contexts (~16 in Chrome) and we'd otherwise hit it after
    // many model loads.
    if (renderer && typeof renderer.forceContextLoss === 'function') {
      renderer.forceContextLoss()
    }

    if (currentViewer.clipper && typeof currentViewer.clipper.dispose === 'function') {
      currentViewer.clipper.dispose()
    }

    // Belt-and-suspenders: call any built-in dispose on the viewer for
    // subsystems the manual traverse above doesn't reach (controls,
    // post-processor, highlighter, isolator, etc.).
    if (typeof currentViewer.dispose === 'function') {
      try {
        currentViewer.dispose()
      } catch (e) {
        console.warn('viewer.dispose failed:', e)
      }
    }

    currentViewer = null
  } catch (e) {
    console.warn('Error disposing viewer:', e)
  } finally {
    // The viewer build's own engine goes with it (initViewer); the models'
    // engines are their sessions' to release.
    viewerEngineLease?.release()
    viewerEngineLease = null
  }
}


/**
 * The page's viewer, kept rather than rebuilt (one viewer for the page,
 * utils/singleViewerMode.js; open-t200 slice 2d, engine-worker.md §5.2a), or
 * null when there is none to keep: none built yet, it was disposed (WebGL
 * unavailable), or its WebGL context is lost. A lost context that comes back
 * is restored in place (three's own restore, and the paint
 * renderDemandHooks.js asks for; singleViewer.spec.ts draws and picks after
 * one); one that has not come back by the next open is given up here, and
 * that open builds a viewer as a viewer per open always did, which is what
 * hid a lost context before (layering.md §8). A CadView remounted across
 * route families (`/v/u` and the rest, ShareRoutes.jsx) renders a new
 * `#viewer-container`; the kept viewer's canvas moves into it.
 *
 * @return {object|null} the ShareViewer
 */
export function keptViewer() {
  if (!currentViewer || currentViewer.isDisposed) {
    return null
  }
  if (currentViewer.context.getRenderer()?.getContext?.()?.isContextLost?.() === true) {
    return null
  }
  const container = document.getElementById('viewer-container')
  if (container && currentViewer.container !== container) {
    currentViewer.moveTo(container)
    currentViewer.container = container
  }
  return currentViewer
}


/**
 * @param {string} pathPrefix E.g. /share/v/p
 * @param {string} backgroundColorStr CSS str like '#abcdef'
 * @return {object} ShareViewer instance, with a .container property
 *     referencing its container.
 */
export function initViewer(pathPrefix, backgroundColorStr = '#abcdef') {
  // Dispose previous viewer first so its WebGL context, geometries,
  // materials and textures are released before we allocate new ones.
  disposeViewer()

  const container = document.getElementById('viewer-container')

  // Clear any existing scene.
  container.textContent = ''
  // Serving directory of Conway's conway-geom wasm + glue, which
  // `build-share-copy-wasm-conway-MT` copies into docs/static/js, for every
  // main-thread engine the host makes (this build's, and a kill-switch load's).
  const host = getEngineHost()
  host.setWasmPath('./static/js/')
  // With a viewer per open (utils/singleViewerMode.js off), the viewer
  // build's idle ConwayEngine: a `mainThread` lease, held here and released
  // by disposeViewer, one per viewer build as ShareIfc's own engine was
  // (design/tracks/open-t200/layering.md §4.1, "The main-thread lease"). It
  // is what Loader.js#canOpenFromStore probes and the manager a GLB cache hit
  // and a mesh model share. With one viewer for the page (slice 2d) there is
  // none: only a main-thread load acquires one, so a worker-route page has no
  // IfcAPI at all, and a mesh model gets a manager of its own
  // (Loader.js#convertToShareModel).
  const engineLease = isSingleViewerOn() ? null : host.acquireMainThread('viewer')
  let viewer
  try {
    viewer = new ShareViewer({
      container,
      backgroundColor: new Color(backgroundColorStr),
      engine: engineLease?.engine ?? null,
    })
  } catch (e) {
    // No viewer to dispose (WebGL unavailable), so nothing else would.
    engineLease?.release()
    throw e
  }
  viewerEngineLease = engineLease
  viewer.clipper.active = true
  viewer.clipper.orthogonalY = false

  mouseDownHandler = () => {
    viewer.clipper.clickDrag = true
  }
  // Only an event over the canvas itself is the pointer over the model. One
  // over a control drawn on top of the canvas (a bar button, the path
  // dropdown) leaves the canvas pointer where it was, and before the pointer
  // has ever been over the canvas that is its start value, the canvas's
  // centre: the first move onto a bar button, or the first click on one,
  // then tinted whatever sat mid-screen as hovered (Share#2425). A call with
  // no event (tests) counts as over the canvas.
  const isOverCanvas = (event) => !event?.target || event.target === viewer.context.getDomElement()
  mouseUpHandler = (event) => {
    viewer.clipper.clickDrag = false
    // A hover dropped while the button was down (the moves of a drag) is
    // caught up where the pointer let go: on the next frame under the frame
    // scheduler, at once under the timer one. A click that didn't move it
    // picks nothing, and neither does one let go on a control.
    if (isOverCanvas(event)) {
      hoverPicker?.onMove()
    }
  }

  // Highlight items when hovering over them (viewer/hoverPick.js). The
  // window's mousemove only marks the pointer dirty; the pick runs in the
  // render loop's frame, after the camera moves and before the paint
  // decision (ThreeContext#onFrame), so the highlight changes in the frame
  // whose input moved the pointer. Skipped while dragging (rotation) and while
  // the pointer hasn't moved over the canvas, spaced out by its own measured
  // cost when picks are dear, and skipped while the pointer sweeps fast over
  // a model whose paint is expensive (the last paint's cost, from the
  // viewer's RenderDemand). `?feature=disableFrameHover` puts back the timer
  // scheduler, which picks in the mousemove handler.
  const hoverDeps = {
    pick: () => viewer.highlightIfcItem(),
    isDragging: () => Boolean(viewer.clipper.clickDrag),
    pointer: () => viewer.context.getNormalizedMousePosition?.() ?? null,
    paintCostMs: () => viewer.context.getRenderDemand?.()?.paintCostMs?.() ?? 0,
  }
  if (isFeatureEnabled('disableFrameHover')) {
    hoverPicker = createTimerHoverPicker(hoverDeps)
  } else {
    hoverPicker = createFrameHoverPicker(hoverDeps)
    stopHoverFrame = viewer.context.onFrame?.(hoverPicker.onFrame) ?? null
  }
  mouseMoveHandler = (event) => {
    if (isOverCanvas(event)) {
      hoverPicker.onMove(event)
    }
  }

  window.addEventListener('mousedown', mouseDownHandler)
  window.addEventListener('mouseup', mouseUpHandler)
  window.addEventListener('mousemove', mouseMoveHandler)

  viewer.container = container

  // This is necessary so that canvas can receive key events for shortcuts.
  const canvas = viewer.context.getDomElement()
  canvas.setAttribute('tabIndex', '0')

  // The hover follows the pointer only over the canvas (the ray is cast
  // from its last position there, three/context/mouse.js), so leaving the
  // canvas for a bar, the path dropdown or a panel over it takes the hover
  // off rather than leave the element under the exit point lit
  // (viewer/hoverPick.js, "Off when the pointer leaves the canvas").
  mouseLeaveHandler = () => {
    hoverPicker?.onLeave()
    viewer.clearHover()
  }
  hoverCanvas = canvas
  canvas.addEventListener('mouseleave', mouseLeaveHandler)

  currentViewer = viewer
  return viewer
}
