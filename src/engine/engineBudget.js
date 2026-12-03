// The engine host's numbers (engine-worker.md §5.2, "The estimate" and "Caps
// and budget"), constants only, each with the measurement it comes from.
// Provisional until slice 6 re-fits them (engine-worker.md §7 step 8). Slice
// 1b of design/tracks/open-t200/layering.md used them only for the estimate
// in `EngineHost#snapshot`; slice 3b admits against them under `workspace`
// (`budgetLimits`).

const KIB = 1024
const MIB = KIB * KIB
const GIB = KIB * MIB

/**
 * An `Init`ed worker with no model: §3's floor, and duplex at rest
 * (engine-worker.md §5.2, "What an engine costs, measured").
 */
const ENGINE_FLOOR_MIB = 45
export const ENGINE_FLOOR_BYTES = ENGINE_FLOOR_MIB * MIB

/** The `Init`ed worker less its wasm (engine-worker.md §5.2, unchanged since 2026-11-03). */
const ENGINE_BASE_JS_MIB = 30
export const ENGINE_BASE_JS_BYTES = ENGINE_BASE_JS_MIB * MIB

/**
 * JS heap per source byte at rest, by format: the at-rest column of
 * engine-worker.md §5.2's table less wasm (PSB 259 MiB for 861, DOWA 194 for
 * 398 on IFC; BLSN_007 698 for 269 on STEP). Data, not a branch: the one
 * format difference the estimate keeps (§4.8 of layering.md).
 */
export const ENGINE_JS_BYTES_PER_SOURCE_BYTE = Object.freeze({ifc: 0.6, step: 3.0})

/** Live engines outside `workspace`, or under `disableBackgroundSessions`: switch = close. */
export const MAX_LIVE_OWNERS_SINGLE = 1

/** Live engines under `workspace` (owner, 2026-11-19); from slice 3b. */
export const MAX_LIVE_OWNERS_DESKTOP = 3
export const MAX_LIVE_OWNERS_PHONE = 2

/** The engine byte budget's ceilings under `workspace`, from slice 3b. */
const ENGINE_BUDGET_MAX_DESKTOP_GIB = 4
export const ENGINE_BUDGET_MAX_DESKTOP_BYTES = ENGINE_BUDGET_MAX_DESKTOP_GIB * GIB
export const ENGINE_BUDGET_MAX_PHONE_BYTES = GIB


/**
 * The host's numbers for a page (engine-worker.md §5.2, "Caps and budget",
 * decided by the owner 2026-11-19): outside `workspace` one live owner, one
 * scene and no byte budget, which is switch = close; under it 3 owners and
 * half of `deviceMemory` up to 4 GiB on a desktop, 2 and up to 1 GiB on a
 * phone, 4 GiB or 1 GiB when the browser does not say (Safari, Firefox).
 * Sessions keeping a scene equal the engine count (#2011 decision 7).
 *
 * @param {object} options
 * @param {boolean} options.isBackgroundOn utils/backgroundSessionsMode.js
 * @param {number|null} options.deviceMemoryGiB `navigator.deviceMemory`
 * @param {boolean} options.isMobile the repo's form-factor rule (MOBILE_WIDTH)
 * @return {{maxLiveOwners: number, maxScenes: number, budgetBytes: (number|null)}}
 */
export function budgetLimits({isBackgroundOn, deviceMemoryGiB, isMobile}) {
  if (!isBackgroundOn) {
    return {maxLiveOwners: MAX_LIVE_OWNERS_SINGLE, maxScenes: MAX_LIVE_OWNERS_SINGLE, budgetBytes: null}
  }
  const maxLiveOwners = isMobile ? MAX_LIVE_OWNERS_PHONE : MAX_LIVE_OWNERS_DESKTOP
  const ceiling = isMobile ? ENGINE_BUDGET_MAX_PHONE_BYTES : ENGINE_BUDGET_MAX_DESKTOP_BYTES
  const half = Number.isFinite(deviceMemoryGiB) && deviceMemoryGiB > 0 ? (deviceMemoryGiB * GIB) / 2 : ceiling
  return {maxLiveOwners, maxScenes: maxLiveOwners, budgetBytes: Math.min(half, ceiling)}
}
