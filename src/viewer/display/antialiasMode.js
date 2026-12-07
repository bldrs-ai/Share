import {flags, isFeatureEnabled} from '../../FeatureFlags'
import {getAntialiasing as readCookie, setAntialiasing as writeCookie} from '../../privacy/preferences'


/**
 * antialiasMode — the viewer's antialiasing setting (#2525; DESIGN.md
 * §"Render loop & perf monitor", "Antialiasing"; viewer-replacement.md §6e).
 *
 * Every frame is drawn through the post-processing composer into its own
 * buffers, so the canvas's `antialias: true` never applied: before #2525
 * nothing smoothed an edge. Two methods, each with its own control in the
 * Display menu, because the owner asked for both ("with options to turn
 * either or both on all the time or only at rest"):
 *
 *  - `multisample`: the scene drawn into a multisampled target and resolved
 *    into the composer's input (multisampleRenderPass.js). Smooths geometry
 *    edges only; costs memory and fill.
 *  - `post`: SMAA, a post-process pass run last, after tone mapping and the
 *    outlines (CustomPostProcessor#setEdgeSmoothingActive). Smooths every
 *    edge on screen, outlines and hover included; costs three full-screen
 *    passes.
 *
 * Each is `off`, `rest` (only while the camera is still and no model is
 * loading, through motionAO.js, the existing motion seam) or `always`.
 *
 * **A device preference, not a view term.** It is not in `#d:` and not part of
 * the restore step (model-display-controls.md §6.5): how smooth edges are is
 * a property of this device's GPU budget, not of what someone shares. A link
 * recipient sees their own setting, the default unless they changed it. It is
 * kept in a cookie beside the theme and the render mode (privacy/
 * preferences.js), and in memory for the page when cookies can't be written.
 */


export const AntialiasMode = Object.freeze({
  OFF: 'off',
  REST: 'rest',
  ALWAYS: 'always',
})


const MODES = Object.values(AntialiasMode)


/**
 * The setting a device starts with: edge smoothing at rest, multisampling
 * off. The measurements behind it are in the PR that added it (#2525): SMAA
 * at rest costs nothing while moving and one set of passes on the rest frame,
 * while multisampling adds a sample buffer the size of four frames.
 */
export const DEFAULT_ANTIALIASING = Object.freeze({
  multisample: AntialiasMode.OFF,
  post: AntialiasMode.REST,
})


/** Both off: the kill switch's setting, and the Playwright build's default. */
export const ANTIALIASING_OFF = Object.freeze({
  multisample: AntialiasMode.OFF,
  post: AntialiasMode.OFF,
})


/** Samples asked of multisampling, capped by the device's `MAX_SAMPLES`. */
export const MULTISAMPLE_SAMPLES = 4


/** Why antialiasing is off for the page, by `antialiasingOffReason`. */
export const AntialiasingOffReason = Object.freeze({
  // `disableAntialiasing` is on in FeatureFlags.js: the prod rollback.
  ROLLBACK: 'rollback',
  // `?feature=disableAntialiasing`, this session's kill switch.
  KILL_SWITCH: 'disableAntialiasing',
})


/**
 * @return {string|null} an `AntialiasingOffReason`, or null when the setting
 *   applies
 */
export function antialiasingOffReason() {
  // From the static flag alone first: the rollback must win over a URL.
  if (flags?.find((f) => f.name === 'disableAntialiasing')?.isActive) {
    return AntialiasingOffReason.ROLLBACK
  }
  if (isFeatureEnabled('disableAntialiasing')) {
    return AntialiasingOffReason.KILL_SWITCH
  }
  return null
}


/** @return {boolean} whether the setting applies (no kill switch) */
export function isAntialiasingAllowed() {
  return antialiasingOffReason() === null
}


/**
 * The default for this build. The Playwright build starts with both off
 * unless the page opted in (`withAntialiasing`, src/tests/e2e/
 * antialiasing.ts), as it does with the look (`LOOK_IS_OPT_IN`, lookMode.js):
 * edge smoothing changes the pixels of every model screenshot baseline, and
 * adds passes to every rest paint under CI's software rasteriser. Specs about
 * antialiasing opt in; the controls work either way.
 *
 * @return {{multisample: string, post: string}}
 */
export function defaultAntialiasing() {
  // A boolean from the esbuild define; Jest's process.env holds strings.
  const isOptIn = process.env.ANTIALIASING_IS_OPT_IN === true || process.env.ANTIALIASING_IS_OPT_IN === 'true'
  if (isOptIn && globalThis.__bldrsAntialiasingOptIn !== true) {
    return ANTIALIASING_OFF
  }
  return DEFAULT_ANTIALIASING
}


/**
 * @param {*} mode
 * @return {boolean}
 */
export function isAntialiasMode(mode) {
  return MODES.includes(mode)
}


/**
 * Fill a partial or malformed setting from the default.
 *
 * @param {object} [value] `{multisample?, post?}`
 * @param {object} [fallback] defaults to `defaultAntialiasing()`
 * @return {{multisample: string, post: string}}
 */
export function antialiasingOrDefault(value, fallback = defaultAntialiasing()) {
  return {
    multisample: isAntialiasMode(value?.multisample) ? value.multisample : fallback.multisample,
    post: isAntialiasMode(value?.post) ? value.post : fallback.post,
  }
}


/**
 * Whether a method with this mode draws now.
 *
 * @param {string} mode an AntialiasMode
 * @param {boolean} isAtRest the camera still and no model loading
 * @return {boolean}
 */
export function isMethodActive(mode, isAtRest) {
  return mode === AntialiasMode.ALWAYS || (mode === AntialiasMode.REST && isAtRest === true)
}


/**
 * How many samples multisampling uses on a device, or 0 where it can't.
 *
 * @param {number} maxSamples the renderer's `capabilities.maxSamples`
 * @return {number}
 */
export function multisampleSamplesFor(maxSamples) {
  const max = Number(maxSamples) || 0
  return max >= 2 ? Math.min(MULTISAMPLE_SAMPLES, max) : 0
}


/**
 * @param {object} value
 * @return {string} the cookie form, `m=<mode>;p=<mode>`
 */
export function encodeAntialiasing(value) {
  const {multisample, post} = antialiasingOrDefault(value)
  return `m=${multisample};p=${post}`
}


/**
 * @param {string} [text] the cookie form
 * @return {object|null} `{multisample?, post?}`, or null when unreadable
 */
export function decodeAntialiasing(text) {
  if (typeof text !== 'string') {
    return null
  }
  const out = {}
  for (const part of text.split(';')) {
    const [key, mode] = part.split('=')
    if (key === 'm' && isAntialiasMode(mode)) {
      out.multisample = mode
    } else if (key === 'p' && isAntialiasMode(mode)) {
      out.post = mode
    }
  }
  return Object.keys(out).length > 0 ? out : null
}


// This page's setting once the user changed it, so a cookie that can't be
// written (blocked, a sandboxed frame) still keeps it for the page.
let pageSetting = null


/**
 * The setting the viewer applies: the user's (this page's, else the
 * cookie's) over the build's default, and both off under the kill switch.
 *
 * @return {{multisample: string, post: string}}
 */
export function getAntialiasing() {
  if (!isAntialiasingAllowed()) {
    return ANTIALIASING_OFF
  }
  if (pageSetting !== null) {
    return pageSetting
  }
  let saved = null
  try {
    saved = decodeAntialiasing(readCookie())
  } catch {
    // document.cookie throws in a sandboxed frame: the default, then.
  }
  return antialiasingOrDefault(saved)
}


/**
 * Keep the user's setting for this page and this device.
 *
 * @param {object} value `{multisample?, post?}`; missing fields keep theirs
 * @return {{multisample: string, post: string}} what was kept
 */
export function setAntialiasing(value) {
  const next = antialiasingOrDefault(value, getAntialiasing())
  pageSetting = next
  try {
    writeCookie(encodeAntialiasing(next))
  } catch {
    // Kept for the page only.
  }
  return next
}


/** Test seam: forget this page's setting. */
export function resetAntialiasingForTest() {
  pageSetting = null
}
