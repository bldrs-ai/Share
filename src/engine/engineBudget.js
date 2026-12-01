// The engine host's numbers (engine-worker.md §5.2, "The estimate" and "Caps
// and budget"), constants only, each with the measurement it comes from.
// Provisional until slice 6 re-fits them (engine-worker.md §7 step 8). Slice
// 1b of design/tracks/open-t200/layering.md uses them only for the estimate
// in `EngineHost#snapshot`: at cap 1 there is no budget to admit against.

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

/** Live engines under `workspace` (owner, 2026-11-19); used from slice 3b. */
export const MAX_LIVE_OWNERS_DESKTOP = 3
export const MAX_LIVE_OWNERS_PHONE = 2

/** The engine byte budget's ceilings under `workspace`, used from slice 3b. */
const ENGINE_BUDGET_MAX_DESKTOP_GIB = 4
export const ENGINE_BUDGET_MAX_DESKTOP_BYTES = ENGINE_BUDGET_MAX_DESKTOP_GIB * GIB
export const ENGINE_BUDGET_MAX_PHONE_BYTES = GIB
