// A three.js host for celestiary's Cesium guest page (celestiary's
// design/CesiumGuestAPI.md; adapted from its examples/cesium-guest-host/, with
// the guest pinned at v9 and Share's `tiles`):
// the iframe, portal-netgl's receiver with late frames corrected to the
// camera, the views from a three.js camera, and the drain into the canvas or
// a render target, with three's state kept valid round it.  Depends on three
// and portal-netgl only; the page that uses it is host.js.
//
// Render on demand: the guest draws a frame only when it is sent a view, and
// this module keeps one view in flight.  `setCamera` says where the camera
// is now (a view goes when none is out), each frame that comes in calls
// `onFrame` (paint), and `drain` lands the newest frame, or the last again,
// corrected to the camera, in the target.  While the guest's tiles load it
// asks for frames by itself, so a still camera still sharpens.

import {
  iframeTransport, makeNetGLHostReceiver, reprojection,
} from '@pablo-mayrgundter/portal-netgl/core'
import {MathUtils} from 'three'
import {geodeticToEcef} from '../../utils/wgs84'
import {withSentrySafeMessage} from '../../privacy/sentryRedaction'
import {ecefViewMatrix, nearFarOf, projectionFor, viewOf} from './cesiumGuestView'


/**
 * The hosted guest, at the protocol this module speaks (design/CesiumGuestAPI.md, "Versions").
 *
 * At its own address, never `pablo-mayrgundter.github.io/cesium-portal/`: that
 * site took the `pmy.party` domain (2026-12) and answers 301 there, so a guest
 * loaded from the old address runs on `https://pmy.party`, while the transport
 * accepts messages only from the origin of the URL it was given (`page.origin`
 * below). The guest's handshake was then dropped and the Earth failed after
 * NO_ANSWER_MS. celestiary made the same move (celestiary/web#417).
 */
export const HOSTED_GUEST = 'https://pmy.party/cesium-portal/v10/cesium-guest.html'
/** celestiary's data, which the guest's Earth is drawn from (the Blue Marble). */
export const CELESTIARY_DATA = 'https://celestiary.org/'
/**
 * The guest protocol this module needs: 10, `tiles=free` (celestiary/web#416);
 * 9 added Bldrs Share's origins as hosts and `tiles`, 8 the day frame's
 * `continues`. The wire is unchanged from 9.
 */
export const MIN_GUEST_VERSION = 10
// A guest page that never answers: not allowed (it posts nothing to a host it
// refuses), or down. celestiary's example host waits as long.
const NO_ANSWER_MS = 45000
// The guest's error text, cut short: it reaches the console only.
const MAX_MESSAGE_CHARS = 300
// How long, ms, to keep asking for frames once the tiles are in: the guest
// steps its fades (a new month's imagery, ion's detail, 1.5 s) only in frames.
const SETTLE_MS = 2000
/**
 * Why the guest page failed, as `Error#condition` on what onError gets: a
 * closed set, so a report can carry it without the error's own text (the
 * guest's message is free text from another origin).
 */
export const GuestFailure = Object.freeze({
  // Nothing from the guest in NO_ANSWER_MS: the page is down, or refuses this
  // origin (it then posts nothing at all), or the network blocks it.
  NO_ANSWER: 'no-answer',
  // The guest answered at a protocol older than MIN_GUEST_VERSION.
  OLD_PROTOCOL: 'old-protocol',
  // The guest said it failed (`cesium:error`), e.g. no WebGL2 in its frame.
  GUEST_ERROR: 'guest-error',
})
// The largest entry of a correction applied (celestiary's MAX_CORRECTION):
// past it float32 can't carry the move, and the frame is drawn as it came.
const MAX_CORRECTION = 1e4
// How many posted views' sizes are kept, for frames that come in late.
const VIEWS_KEPT = 64


/**
 * @param {object} opts
 * @param {object} opts.renderer three.js WebGLRenderer (WebGL2)
 * @param {string} [opts.guestUrl] The guest page; HOSTED_GUEST by default
 * @param {string} [opts.body] 'earth' (the Moon and Mars need ion)
 * @param {string} [opts.data] celestiary's data base, on the guest's allow-list
 * @param {string} [opts.tiles] 'free' (Blue Marble, USGS orthoimagery in the US and
 *   Mapterhorn terrain; no ion, no account), 'open' (OpenStreetMap) or 'ion' (Bldrs' own
 *   ion token): the guest's `tiles` (CesiumGuestAPI.md, "The URL")
 * @param {boolean} [opts.reproject] Correct late frames to the camera (default true)
 * @param {function(): void} [opts.onFrame] A frame is in: paint
 * @param {function(Array<object>): void} [opts.onCredits] The credits changed: [{text?, href?, img?}]
 * @param {function(object): void} [opts.onStatus] Each `cesium:status`
 * @param {function(Error): void} [opts.onError] once, with the error's
 *   `condition` a GuestFailure (and `guestVersion` for OLD_PROTOCOL)
 * @param {HTMLElement} [opts.container] Where the hidden iframe goes
 * @return {object} The host: {ready, setCamera, drain, depth, stats, status, credits, receiver, iframe, dispose}
 */
export function createCesiumGuestHost({renderer, guestUrl = HOSTED_GUEST, body = 'earth', data = CELESTIARY_DATA, tiles = 'free',
  reproject = true, onFrame = noop, onCredits = noop, onStatus = noop, onError = (e) => console.error(e),
  container = document.body}) {
  const page = new URL(guestUrl, location.href)
  page.searchParams.set('body', body)
  page.searchParams.set('month', String(new Date().getUTCMonth() + 1))
  page.searchParams.set('data', data)
  page.searchParams.set('tiles', tiles)
  // For a browser that gives the guest neither ancestorOrigins nor a referrer.
  page.searchParams.set('host', location.origin)

  // Laid out at the frame's size but not seen: Cesium sizes its canvas from
  // its page, which display: none would leave at 0.
  const iframe = document.createElement('iframe')
  Object.assign(iframe.style, {
    position: 'fixed', left: '0', top: '0', width: '1px', height: '1px', border: '0',
    visibility: 'hidden', pointerEvents: 'none', zIndex: '-1',
  })
  iframe.src = page.href
  container.appendChild(iframe)

  const gl = renderer.getContext()
  const stats = {posted: 0, frames: 0, drains: 0, reruns: 0, corrected: 0, refused: 0}
  const sizes = new Map()
  let viewId = 0
  // The view out (its id), the last posted, and the camera's view now.
  let waiting = null
  let posted = null
  let now = null
  let nowPosted = false
  // The frame being replayed's size, and the framebuffer a drain lands it in.
  let frameSize = null
  let target = null
  let targetSize = [1, 1]
  let lastDay = null
  let status = null
  let credits = []
  let settleUntil = 0
  // setPaused's: no views go out, and frames ask for no paints.
  let paused = false
  let failed = false
  let drainedFrames = 0
  // cesium:height's asks out, by id: their resolves.
  const heightAsks = new Map()
  let heightId = 0
  let resolveReady
  let rejectReady
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })
  // onError has it; a page that doesn't await `ready` shouldn't see it twice.
  ready.catch(noop)
  const fail = (err, condition, fields = {}) => {
    if (!failed) {
      err.condition = condition
      Object.assign(err, fields)
      // The message can hold the guest's own text (free text from another
      // origin), and the layer logs the error before it reports it, which
      // Sentry keeps as a console breadcrumb: the condition is what Sentry
      // may record of it (sentryRedaction.js#redactBreadcrumb). The console
      // keeps the whole message.
      withSentrySafeMessage(err, `Earth guest page failed: ${condition}`)
      failed = true
      rejectReady(err)
      onError(err)
    }
  }
  // A guest that never answers: not allowed (the page says so in itself and
  // posts nothing), or down.
  const timer = setTimeout(() => fail(
    new Error(`no answer from ${page.origin} in ${NO_ANSWER_MS} ms`), GuestFailure.NO_ANSWER), NO_ANSWER_MS)

  const receiver = makeNetGLHostReceiver({
    gl,
    transport: iframeTransport(iframe, {origin: page.origin}),
    replay: {
      // The guest's screen: the drain's target (null, the canvas).
      screenFramebuffer: () => target,
      // The guest draws at the view's size; the target may be another.
      remapScreenViewport: (x, y, w, h) => {
        if (!frameSize) {
          return null
        }
        const sx = targetSize[0] / frameSize[0]
        const sy = targetSize[1] / frameSize[1]
        return [Math.round(x * sx), Math.round(y * sy), Math.round(w * sx), Math.round(h * sy)]
      },
      // Over what the target holds, never clearing its colour; the guest
      // clears depth for itself, inside its viewport.
      screen: {blend: 'premultiplied-over', clear: 'depth-only'},
    },
    reproject: reproject ? {targets: 'named', correction: (id, end) => correction(id, end)} : undefined,
    beforeFrame: (end) => {
      frameSize = sizes.get(end.viewId) ?? posted?.size ?? null
      if (!end.part && end.viewMatrix && end.projectionMatrix) {
        lastDay = {viewMatrix: end.viewMatrix, projectionMatrix: end.projectionMatrix}
      }
    },
    onReady: () => {
      clearTimeout(timer)
      resolveReady()
      post()
    },
    onControl: (msg) => onMessage(msg),
    onError: (err) => console.warn('[cesium guest host] replay error:', err),
  })
  receiver.onFrame((end) => {
    if (end.part) {
      return
    }
    stats.frames++
    if (end.viewId === waiting) {
      waiting = null
    }
    // Paused (the layer hidden): the frame is kept, but nothing is painted
    // for it and no view follows it, so the guest goes idle.
    if (paused) {
      return
    }
    onFrame()
    post()
  })

  /**
   * The correction from a frame's view to the camera's now, or null to draw
   * it as it came: on time, several frusta, or a move float32 can't carry.
   *
   * @param {?number} id
   * @param {object} end
   * @return {?Array<number>}
   */
  function correction(id, end) {
    if (!now || (id === posted?.id && nowPosted) || !end.viewMatrix || !end.projectionMatrix) {
      return null
    }
    const c = reprojection(end, {viewMatrix: ecefViewMatrix(now), projectionMatrix: projectionFor(end.projectionMatrix, now)})
    if (!c || !c.every((x) => Math.abs(x) < MAX_CORRECTION)) {
      stats.refused++
      return null
    }
    stats.corrected++
    return c
  }

  /** Post the camera's view, if none is out and there's a reason to. */
  function post() {
    if (failed || paused || waiting !== null || !now || !receiver.ready) {
      return
    }
    const loading = status ? !status.tilesLoaded || performance.now() < settleUntil : true
    if (nowPosted && !loading && receiver.canRerun) {
      return
    }
    const id = ++viewId
    sizes.set(id, now.size)
    if (sizes.size > VIEWS_KEPT) {
      sizes.delete(sizes.keys().next().value)
    }
    if (iframe.style.width !== `${now.size[0]}px` || iframe.style.height !== `${now.size[1]}px`) {
      iframe.style.width = `${now.size[0]}px`
      iframe.style.height = `${now.size[1]}px`
    }
    waiting = id
    posted = {id, size: now.size}
    nowPosted = true
    stats.posted++
    receiver.post({type: 'cesium:view', viewId: id, view: now})
  }

  /**
   * The page's own messages.
   *
   * @param {object} msg
   */
  function onMessage(msg) {
    if (failed) {
      return
    }
    if (msg?.type === 'cesium:status') {
      // An older guest (or one with no version) may ignore `tiles` and the
      // host's view fields: refuse it, so the viewer drops the layer and
      // brings its own ground back rather than wait on frames that may be
      // wrong or never come.
      if (!(msg.guest >= MIN_GUEST_VERSION)) {
        const spoken = String(msg.guest).slice(0, MAX_MESSAGE_CHARS)
        // A number or nothing on the error, for a report: never the raw field.
        const guestVersion = Number.isFinite(msg.guest) ? msg.guest : null
        fail(new Error(`the guest page speaks protocol ${spoken}; this host needs ${MIN_GUEST_VERSION}`),
          GuestFailure.OLD_PROTOCOL, {guestVersion})
        return
      }
      if (msg.tilesLoaded && !status?.tilesLoaded) {
        settleUntil = performance.now() + SETTLE_MS
      }
      status = msg
      if (Array.isArray(msg.credits)) {
        credits = msg.credits
        onCredits(credits)
      }
      onStatus(msg)
      // Still loading: another frame, with the camera where it is.
      post()
    } else if (msg?.type === 'cesium:height') {
      const resolve = heightAsks.get(msg.id)
      heightAsks.delete(msg.id)
      resolve?.(Number.isFinite(msg.height) ? msg.height : null)
    } else if (msg?.type === 'cesium:error') {
      fail(new Error(`the Cesium guest page failed: ${String(msg.message).slice(0, MAX_MESSAGE_CHARS)}`),
        GuestFailure.GUEST_ERROR)
    }
  }

  return {
    ready,
    receiver,
    iframe,
    stats,
    /** @return {?object} The last cesium:status */
    get status() {
      return status
    },
    /** @return {Array<object>} The last credits */
    get credits() {
      return credits
    },
    /** @return {?object} The camera's view now (setCamera's), as posted */
    get view() {
      return now
    },
    /** @return {?object} The last day frame drained: the view and projection Cesium drew it with */
    get lastFrame() {
      return lastDay
    },

    /**
     * Stop sending views (and asking for paints) while the host doesn't
     * draw the guest, or start again. The guest renders and fetches tiles
     * only for views it's sent, so a paused guest goes idle, its page and
     * tiles kept for when it's resumed. Its status still comes in.
     *
     * @param {boolean} isPaused
     */
    setPaused(isPaused) {
      paused = isPaused === true
      if (!paused) {
        nowPosted = false
        post()
      }
    },

    /**
     * Where the camera is now: posts its view when none is out, and is what
     * a late frame is corrected to.  Call it before each drain.
     *
     * @param {object} camera three.js PerspectiveCamera, matrixWorld current
     * @param {object} renderToEcef three.js Matrix4, the host's world → ECEF metres
     * @param {object} opts viewOf's: {size, sunDirection, month?, monthBlend?, detail?}
     */
    setCamera(camera, renderToEcef, opts) {
      const view = viewOf(camera, renderToEcef, {...opts, nearShare: reproject ? opts.nearShare : null})
      if (!now || !sameView(view, now)) {
        now = view
        nowPosted = false
      }
      post()
    },

    /**
     * Replay the newest frame (or the last again, corrected to the camera)
     * into `into`: a three.js WebGLRenderTarget without multisampling, or
     * null for the canvas.  As it comes: sRGB-encoded light, premultiplied,
     * over what's there.  three's state is reset after, and its render
     * target restored.
     *
     * @param {?object} [into]
     * @return {boolean} Whether a frame was drawn
     */
    drain(into = null) {
      if (!receiver.hasFrame) {
        return false
      }
      const before = renderer.getRenderTarget()
      // three binds the target and creates its framebuffer; then its cache
      // and the GL state agree, from a known state.
      renderer.resetState()
      renderer.setRenderTarget(into)
      if (into) {
        if (into.samples > 0) {
          throw new Error('drain into a target without multisampling: three resolves its own after its own draws only')
        }
        target = renderer.properties.get(into).__webglFramebuffer
        targetSize = [into.width, into.height]
      } else {
        target = null
        targetSize = [gl.drawingBufferWidth, gl.drawingBufferHeight]
      }
      const fresh = stats.frames !== drainedFrames
      drainedFrames = stats.frames
      const drew = receiver.drain()
      // The replay set GL state behind three's back.
      renderer.resetState()
      renderer.setRenderTarget(before)
      stats.drains++
      if (drew && !fresh) {
        stats.reruns++
      }
      if (!drew) {
        // Nothing to re-run (a frame that read back): ask for one.
        nowPosted = false
        post()
      }
      return drew
    },

    /**
     * Cesium's depth for the last day frame drained (design/CesiumGuestAPI.md,
     * "Depth"): its depth texture in this context and its log depth's range.
     *
     * @return {?{texture: WebGLTexture, near: number, far: number, logRange: number}}
     */
    depth() {
      const id = status?.depthTexture
      const texture = Number.isFinite(id) ? receiver.replay.handleOf?.(id) : null
      const nf = lastDay && nearFarOf(lastDay.projectionMatrix)
      return texture && nf ? {texture, ...nf, logRange: Math.log2(nf.far - nf.near + 1)} : null
    },

    /**
     * The terrain's height at a place, from the tiles the guest has loaded so
     * far (CesiumGuestAPI.md, `cesium:height`): metres over the ellipsoid, or
     * null where no tile is loaded there yet, the guest isn't ready or the
     * host is closed. The guest takes the place on a sphere and looks the
     * height up where its ray from the centre meets the ellipsoid, so the
     * point is sent as its own geocentric latitude and radius: the same place.
     *
     * @param {number} latDeg geodetic latitude, degrees
     * @param {number} lonDeg longitude, degrees east
     * @return {Promise<?number>}
     */
    heightAt(latDeg, lonDeg) {
      if (failed || !receiver.ready) {
        return Promise.resolve(null)
      }
      const [x, y, z] = geodeticToEcef(latDeg, lonDeg, 0)
      const id = ++heightId
      const radius = Math.hypot(x, y, z)
      const lat = MathUtils.radToDeg(Math.asin(z / radius))
      return new Promise((resolve) => {
        heightAsks.set(id, resolve)
        receiver.post({type: 'cesium:height', id, lat, lng: lonDeg, radius})
      })
    },

    /** Stop, and remove the iframe. */
    dispose() {
      for (const resolve of heightAsks.values()) {
        resolve(null)
      }
      heightAsks.clear()
      clearTimeout(timer)
      failed = true
      receiver.stop()
      iframe.remove()
    },
  }
}


/** Does nothing: a callback not given. */
function noop() {
  // Nothing.
}


/**
 * @param {object} a A CesiumView
 * @param {object} b
 * @return {boolean} Whether the two would draw the same frame
 */
function sameView(a, b) {
  const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i])
  return same(a.position, b.position) && same(a.direction, b.direction) && same(a.up, b.up) &&
    same(a.size, b.size) && a.fov === b.fov && same(a.sunDirection, b.sunDirection) && a.month === b.month
}
