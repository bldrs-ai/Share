// What an IFC says about where it is, read from the engine: the IfcSite's
// reference latitude, longitude and elevation, and the model context's
// TrueNorth. The model layer turns it into a frame on Earth
// (`model/earthFrame.js#earthFrameFromIfcSite`, Share#2412).
//
// Window-aware. Conway's store-backed open (every IFC staged in OPFS, or one
// spilled after its load) keeps only a few windows of the file resident, and
// a sync `GetLine` on a record outside them throws StepBufferNotResidentError
// (#2038). On such a source each record is read through the passthrough
// proxy's `getLineResident`, which pages it in, as bldrsElementPropertiesCapture
// does; a resident source is read with `GetLine`. So this is async.
//
// Read engine-side and returned as plain numbers, so the same function serves
// the main-thread engine and the worker (`engineHandler.js` puts it on the
// load summary, which crosses the protocol as structured-clone data), and the
// result is JSON for the GLB cache.
//
// Shape, as conway's `GetLine` gives it for index.ifc:
//   IfcSite.RefLatitude  [{type: 4, value: 46}, {value: 54}, {value: 0}, {value: 0}]
//   IfcSite.RefElevation {type: 4, value: 0}
//   context.TrueNorth    {type: 5, value: <expressID of an IfcDirection>}
//   IfcDirection.DirectionRatios [{value: 0}, {value: 1}]
/* eslint-disable new-cap */
import {IFCGEOMETRICREPRESENTATIONCONTEXT, IFCSITE} from '@bldrs-ai/conway/web-ifc'


/**
 * @typedef {object} IfcSiteReference
 * @property {Array<number>} [RefLatitude] degrees, minutes, seconds[, millionths]
 * @property {Array<number>} [RefLongitude] degrees, minutes, seconds[, millionths]
 * @property {number} [RefElevation] in the file's length unit
 * @property {Array<number>} [trueNorth] the model context's TrueNorth ratios
 */


/**
 * @param {object} api conway's IfcAPI (web-ifc compatible)
 * @param {number} modelID
 * @return {Promise<?IfcSiteReference>} null when the model has no IfcSite
 *   or the engine can't be asked; fields absent when the file leaves them unset
 */
export async function readIfcSiteReference(api, modelID) {
  if (typeof api?.GetLineIDsWithType !== 'function' || typeof api?.GetLine !== 'function') {
    return null
  }
  try {
    const readLine = lineReader(api, modelID)
    const sites = idsOf(api.GetLineIDsWithType(modelID, IFCSITE))
    // A file with several sites (a campus) has one reference per site; the
    // first with a latitude places the model, which is what a single-origin
    // Earth frame can hold.
    let site = null
    for (const id of sites) {
      const line = await readLine(id)
      if (line?.RefLatitude && line?.RefLongitude) {
        site = line
        break
      }
    }
    if (!site) {
      return null
    }
    const ref = {
      RefLatitude: numbers(site.RefLatitude),
      RefLongitude: numbers(site.RefLongitude),
    }
    const elevation = scalar(site.RefElevation)
    if (elevation !== null) {
      ref.RefElevation = elevation
    }
    const trueNorth = await readTrueNorth(api, modelID, readLine)
    if (trueNorth) {
      ref.trueNorth = trueNorth
    }
    return ref
  } catch {
    // Best-effort, like the coordination stamp: a model without a place on
    // Earth still opens.
    return null
  }
}


/**
 * The model context's TrueNorth: the 'Model' context's when several carry
 * one (sub-contexts repeat the parent's), else the first that has one.
 *
 * @param {object} api
 * @param {number} modelID
 * @param {function(number): Promise<object>} readLine
 * @return {Promise<?Array<number>>}
 */
async function readTrueNorth(api, modelID, readLine) {
  let fallback = null
  for (const id of idsOf(api.GetLineIDsWithType(modelID, IFCGEOMETRICREPRESENTATIONCONTEXT))) {
    const ctx = await readLine(id)
    const dirId = ctx?.TrueNorth?.value
    if (typeof dirId !== 'number') {
      continue
    }
    const ratios = numbers((await readLine(dirId))?.DirectionRatios)
    if (!ratios) {
      continue
    }
    if (scalar(ctx.ContextType) === 'Model') {
      return ratios
    }
    fallback = fallback ?? ratios
  }
  return fallback
}


/**
 * How to read one record: paged in on a windowed source, `GetLine` otherwise.
 * The type index (`GetLineIDsWithType`) is resident either way.
 *
 * @param {object} api
 * @param {number} modelID
 * @return {function(number): Promise<object>}
 */
function lineReader(api, modelID) {
  const proxy = typeof api.getPassthrough === 'function' ? api.getPassthrough(modelID) : null
  if (proxy?.sourceIsExternal === true && typeof proxy.getLineResident === 'function') {
    return (id) => proxy.getLineResident(id, false)
  }
  return (id) => Promise.resolve(api.GetLine(modelID, id, false))
}


/**
 * @param {*} vector conway's id vector (`size()`/`get(i)`) or an Array
 * @return {Array<number>}
 */
function idsOf(vector) {
  if (Array.isArray(vector)) {
    return vector
  }
  const out = []
  const n = typeof vector?.size === 'function' ? vector.size() : 0
  for (let i = 0; i < n; i++) {
    out.push(vector.get(i))
  }
  return out
}


/**
 * @param {*} v a `{type, value}` wrapper or a bare value
 * @return {*} the bare value, or null
 */
function scalar(v) {
  if (v && typeof v === 'object' && 'value' in v) {
    return v.value
  }
  return v ?? null
}


/**
 * @param {*} list an Array of wrappers or numbers
 * @return {?Array<number>} plain numbers, or null when any isn't one
 */
function numbers(list) {
  if (!Array.isArray(list)) {
    return null
  }
  const out = list.map(scalar)
  return out.every((n) => typeof n === 'number' && Number.isFinite(n)) ? out : null
}
