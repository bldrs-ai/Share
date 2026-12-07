import {
  getHashParams,
  getObjectParams,
  removeHashParams,
  removeParamsFromHash,
  replaceHash,
  setParamsToHash,
} from '../../utils/location'
import {ColorMode} from '../../viewer/display/colorMode'
import {
  RESIDENCY_DEFAULT,
  RESIDENCY_FULL,
  isDefaultResidency,
  residencyOrDefault,
} from '../../viewer/display/residencyMode'
import {ShadingMode} from '../../viewer/display/shadingMode'
import {
  MOTION_RESIDENCY_DEFAULT,
  isDefaultMotionResidency,
  motionResidencyOrDefault,
} from '../../viewer/display/motionResidencyMode'
import {VOLUME_DEFAULT, volumeOrDefault} from '../../viewer/display/volumeMode'
import {gridOrDefault} from '../../viewer/display/gridMode'
import {MotionResidencyMode} from '../../viewer/residency/MotionResidency'
import {ResidencyMetric} from '../../model/ResidencyController'


/**
 * displayHash — the `#d:` permalink token for view-140 display state (S7,
 * design/new/model-display-controls.md §6).
 *
 * Follows the `cp:` convention (keyed `k=v` pairs joined by `,`, tokens by
 * `;`, via utils/location). This slice serializes the **model-scope** axes
 * that exist today — every setting the Display menu offers:
 *
 *   #d:color=src           whole model in its source colors
 *   #d:wire=1              whole model wireframe
 *   #d:res=40              40% resident, default (occupancy) priority
 *   #d:res=40.memory       40% resident, memory-budget priority
 *   #d:res=100.distance    fully resident, distance priority
 *   #d:color=src,wire=1,res=40   all three
 *   #d:mres=25             25% resident while the camera moves (B3)
 *   #d:mres=auto.memory    Auto while moving, memory-budget priority
 *   #d:vw=150_900          a volume's window, in its own units (HU for CT)
 *   #d:vo=60               a volume at 60% of its default density
 *   #d:grid=1              the model's IfcGrid axes shown (gridMode.js;
 *                          off is the default since #2535; `grid=0` still
 *                          reads, as off)
 *
 * `res` follows §6.1's `res=<pct>[.<metric>]`: the metric is appended only
 * when it isn't the default, and spelled out (`memory`, not `m`) so parsing
 * is a membership test against {@link ResidencyMetric} and a hand-edited
 * token is readable. The `.` separator is free here — `,` separates terms and
 * `=` separates key from value, so neither is available.
 *
 * Only NON-default terms serialize, so a model in its default display
 * contributes no token at all and the common share link stays as short as it
 * is today (§6.1). "Default" here is the app's default *display*: a colorless
 * model auto-colors, so `color=auto` is the default and only `color=src` is
 * ever written; `shaded` is the default and only `wire=1` is written; 100% +
 * occupancy is the default residency and neither half is written alone.
 *
 * The token is shared: visibilityHash.js writes the hide / isolate terms
 * (`hide=`, `show=`, `iso=`, #1250) into it too. Each writer owns its keys and
 * goes through {@link mergeDisplayTerms}, which leaves every other key as it
 * found it, so a Display-menu click doesn't drop the hidden list and a hide
 * doesn't drop the colors.
 *
 * `mres` is the camera-motion residency (motionResidencyMode.js) in the same
 * shape: `auto` or a percent, then `.<metric>` when it isn't the default.
 * Auto + occupancy is the default and writes nothing; under Auto the percent
 * is not written (it is inert there).
 *
 * `vw` and `vo` are a volume's (volumeMode.js). The window's two ends are
 * joined by `_`, not `.`: they can be negative and fractional (a CT's
 * `-500_300`, a float volume's `0.12_0.8`). Each end is written to eight
 * significant figures: about 256 slider steps span the volume's range, so
 * four figures could round a narrow window's two ends to one number on a
 * volume of large values (a 1-unit step at 10100), and eight cover float32
 * data, while a CT's integer HU still write as themselves (review of #2179).
 *
 * FORWARD COMPAT (not yet emitted): §6.1's grammar also has scoped terms
 * (`e<id>=…`, `o<pathKey>=…`, `m<idx>=…`). They slot into the same `d:` token
 * as extra comma-separated entries when S5 (the scoped overrides) lands.
 */


/** The prefix for the display-state token. */
export const HASH_PREFIX_DISPLAY = 'd'


// The order terms are written in, so a token reads the same whichever writer
// touched it last. Keys a newer writer added follow these, as found.
const TERM_ORDER = ['color', 'wire', 'res', 'mres', 'vw', 'vo', 'grid', 'hide', 'show', 'iso']

// The keys `writeModelDisplayHash` owns.
const MODEL_DISPLAY_KEYS = ['color', 'wire', 'res', 'mres', 'vw', 'vo', 'grid']

// Joins a volume window's two ends in `vw`.
const WINDOW_SEP = '_'
const WINDOW_DIGITS = 8

// `mres`'s spelling of Auto.
const MOTION_AUTO_TERM = 'auto'


/**
 * Set or drop some of the `#d:` token's terms, keeping the rest. The token is
 * removed once it has no terms, and the hash is only assigned when it
 * actually changes (each assignment is a browser history entry).
 *
 * @param {object} location window.location
 * @param {object} terms key → value string, or null / '' to drop the key
 * @param {object} [options]
 * @param {boolean} [options.inPlace] write with `history.replaceState`, no
 *   history entry: the live view link's writes (Share/viewLink.js)
 */
export function mergeDisplayTerms(location, terms, {inPlace = false} = {}) {
  const token = getHashParams(location, HASH_PREFIX_DISPLAY)
  const next = {}
  for (const [key, value] of Object.entries(token ? getObjectParams(token) : {})) {
    // A bare key decodes to 0 and a bare number to an index; neither is a
    // term any writer emits, and re-encoding either would change it.
    if (typeof value === 'string' && !/^\d+$/.test(key)) {
      next[key] = value
    }
  }
  for (const [key, value] of Object.entries(terms)) {
    if (typeof value === 'string' && value !== '') {
      next[key] = value
    } else {
      delete next[key]
    }
  }
  const rank = (key) => {
    const i = TERM_ORDER.indexOf(key)
    return i === -1 ? TERM_ORDER.length : i
  }
  const ordered = Object.fromEntries(
    Object.entries(next).sort(([a], [b]) => rank(a) - rank(b)))
  if (Object.keys(ordered).length === 0) {
    if (token) {
      if (inPlace) {
        replaceHash(location, removeParamsFromHash(location.hash, HASH_PREFIX_DISPLAY))
      } else {
        removeHashParams(location, HASH_PREFIX_DISPLAY)
      }
    }
    return
  }
  // includeNames: emit `k=v`, matching the cp: token shape.
  const hash = setParamsToHash(location.hash, HASH_PREFIX_DISPLAY, ordered, true)
  if (hash !== location.hash) {
    if (inPlace) {
      replaceHash(location, hash)
    } else {
      location.hash = hash
    }
  }
}


/**
 * The non-default model-scope params for an appearance, or an empty object
 * when every axis is at its default.
 *
 * Takes the whole appearance rather than one positional argument per axis so
 * it stays symmetric with {@link readModelDisplayHash} (which returns one) and
 * so the next axis — opacity, `hidden` (#1250) — widens the object instead of
 * the signature.
 *
 * @param {object} [appearance] `{color?, shading?, residency?, motionResidency?}`
 * @return {object} params like `{color: 'src', wire: '1', res: '40.memory'}`
 */
export function modelDisplayParams(appearance = {}) {
  const params = {}
  if (appearance.color === ColorMode.SOURCE) {
    params.color = 'src'
  }
  if (appearance.shading === ShadingMode.WIREFRAME) {
    params.wire = '1'
  }
  if (!isDefaultResidency(appearance.residency)) {
    const {percent, metric} = residencyOrDefault(appearance.residency)
    // Values are STRINGS deliberately: getEncodedParam emits a bare key for a
    // falsy value, so a numeric 0 percent would serialize as `res` with no
    // `=0` and read back as "no residency term".
    params.res = metric === RESIDENCY_DEFAULT.metric ?
      `${percent}` :
      `${percent}.${metric}`
  }
  if (!isDefaultMotionResidency(appearance.motionResidency)) {
    const {mode, percent, metric} = motionResidencyOrDefault(appearance.motionResidency)
    const amount = mode === MotionResidencyMode.AUTO ? MOTION_AUTO_TERM : `${percent}`
    params.mres = metric === MOTION_RESIDENCY_DEFAULT.metric ? amount : `${amount}.${metric}`
  }
  const volume = volumeOrDefault(appearance.volume)
  if (volume.window !== null) {
    params.vw = volume.window.map((end) => `${Number(end.toPrecision(WINDOW_DIGITS))}`).join(WINDOW_SEP)
  }
  if (volume.opacity !== VOLUME_DEFAULT.opacity) {
    params.vo = `${Math.round(volume.opacity)}`
  }
  // Off is the default (gridMode.js, the owner on #2535), so only `grid=1`
  // is ever written.
  if (gridOrDefault(appearance.grid)) {
    params.grid = '1'
  }
  return params
}


/**
 * Write (or clear) the `#d:` token's model-scope display terms. The token
 * goes once nothing is left in it, so the hash never carries an empty `d:`.
 *
 * @param {object} location window.location
 * @param {object} [appearance] `{color?, shading?, residency?}`
 * @param {object} [options] `{inPlace}`, as {@link mergeDisplayTerms}
 */
export function writeModelDisplayHash(location, appearance = {}, options = {}) {
  const params = modelDisplayParams(appearance)
  // Every model-display key is set or dropped, not merged: an axis returning
  // to its default stops being emitted, and a merge would keep it from the
  // previous write — Source+Wireframe -> Auto+Wireframe kept a stale
  // `color=src` and the shared URL restored a different display than the
  // sender saw. Only the other writers' keys (hide / show / iso) are kept.
  mergeDisplayTerms(location, Object.fromEntries(
    MODEL_DISPLAY_KEYS.map((key) => [key, params[key] ?? null])), options)
}


/**
 * Parse the residency term out of a `#d:` token's params.
 *
 * @param {object} obj decoded token params
 * @return {object|undefined} `{percent?, metric?}`, or undefined when there's
 *   nothing usable
 */
function readResidency(obj) {
  // A bare `res` with no `=` decodes to the NUMBER 0 in getObjectParams; the
  // typeof guard is what keeps that from reading as "0% resident", i.e. an
  // entirely evicted model from a token that said nothing.
  if (typeof obj.res !== 'string') {
    return undefined
  }
  const [percentPart, metricPart] = obj.res.split('.')
  const residency = {}
  const percent = Number(percentPart)
  if (percentPart !== '' && Number.isFinite(percent) &&
      percent >= 0 && percent <= RESIDENCY_FULL) {
    residency.percent = Math.round(percent)
  }
  if (Object.values(ResidencyMetric).includes(metricPart)) {
    residency.metric = metricPart
  }
  return Object.keys(residency).length > 0 ? residency : undefined
}


/**
 * Parse the motion-residency term (`mres`) out of a `#d:` token's params,
 * with `readResidency`'s per-half tolerance.
 *
 * @param {object} obj decoded token params
 * @return {object|undefined} `{mode?, percent?, metric?}`, or undefined
 */
function readMotionResidency(obj) {
  if (typeof obj.mres !== 'string') {
    return undefined
  }
  const [amountPart, metricPart] = obj.mres.split('.')
  const motion = {}
  if (amountPart === MOTION_AUTO_TERM) {
    motion.mode = MotionResidencyMode.AUTO
  } else {
    const percent = Number(amountPart)
    if (amountPart !== '' && Number.isFinite(percent) &&
        percent >= 0 && percent <= RESIDENCY_FULL) {
      motion.mode = MotionResidencyMode.MANUAL
      motion.percent = Math.round(percent)
    }
  }
  if (Object.values(ResidencyMetric).includes(metricPart)) {
    motion.metric = metricPart
  }
  return Object.keys(motion).length > 0 ? motion : undefined
}


/**
 * Parse the model-scope appearance out of the current `#d:` token. Unknown or
 * malformed values are dropped (an axis simply stays unset), so a
 * hand-edited or future-versioned token degrades to "apply what I understand"
 * rather than throwing. That tolerance is per-half within `res` too: a good
 * percent with a junk metric keeps the percent.
 *
 * @param {object} location window.location
 * @return {object} appearance patch, e.g. `{color, shading, residency}` (may
 *   be empty, and `residency` may itself be partial)
 */
export function readModelDisplayHash(location) {
  const token = getHashParams(location, HASH_PREFIX_DISPLAY)
  if (!token) {
    return {}
  }
  const obj = getObjectParams(token)
  const appearance = {}
  if (obj.color === 'src') {
    appearance.color = ColorMode.SOURCE
  } else if (obj.color === 'auto') {
    appearance.color = ColorMode.AUTO
  }
  if (obj.wire === '1') {
    appearance.shading = ShadingMode.WIREFRAME
  } else if (obj.wire === '0') {
    appearance.shading = ShadingMode.SHADED
  }
  const residency = readResidency(obj)
  if (residency) {
    appearance.residency = residency
  }
  const motionResidency = readMotionResidency(obj)
  if (motionResidency) {
    appearance.motionResidency = motionResidency
  }
  const volume = readVolume(obj)
  if (volume) {
    appearance.volume = volume
  }
  // Both values read: `grid=1` is what is written (on; off is the default
  // since #2535), and `grid=0` is what links written while on was the
  // default carry, which still means off. Anything else, and no term, leaves
  // the axis unset: off.
  if (obj.grid === '1') {
    appearance.grid = true
  } else if (obj.grid === '0') {
    appearance.grid = false
  }
  return appearance
}


/**
 * Parse the volume terms (`vw`, `vo`). A malformed one is dropped and the
 * other kept, as `res`'s halves are.
 *
 * @param {object} obj the token's params
 * @return {object|undefined} a volumeMode.js `VolumeAxis`
 */
function readVolume(obj) {
  let window = null
  if (typeof obj.vw === 'string') {
    const ends = obj.vw.split(WINDOW_SEP).map(Number)
    if (ends.length === 2 && ends.every(Number.isFinite) && ends[0] < ends[1]) {
      window = ends
    }
  }
  const opacity = typeof obj.vo === 'string' && /^\d+$/.test(obj.vo) ? Number(obj.vo) : undefined
  if (window === null && opacity === undefined) {
    return undefined
  }
  return volumeOrDefault({window, opacity})
}
