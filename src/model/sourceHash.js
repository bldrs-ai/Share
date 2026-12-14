/**
 * Which source bytes a loaded model was built from: the hash the GLB cache
 * keys the source by (loader/sourceCacheKey.js), stamped on the model root
 * by `Loader#load` as `userData[SOURCE_HASH_KEY]`.
 *
 * A GitHub model's is the SHA the GitHub API gave for it; any other's is a
 * SHA-1 of its bytes. Absent when the load had none to give: no OPFS, a
 * download unwrapped from an archive, a cache lookup that failed.
 *
 * What reads it: a saved edit log that names STEP occurrences (`o` refs) is
 * bound to it, because an occurrence path is NAUO express ids, which a
 * re-export renumbers. Over other bytes the same path can name another
 * part, so those ops are replayed only over the bytes they were recorded
 * against (session/edit/editLogFile.js; design/new/model-edit.md §5.2,
 * §6f). It is an identifier of private content, never a place: it is
 * stored on this device beside the log and goes nowhere else.
 */


/** The model root's `userData` key. */
export const SOURCE_HASH_KEY = 'bldrsSourceHash'

// Hex, as both producers write it. The bounds only refuse what is plainly
// not one: a short git SHA is 7, a SHA-512 128.
const SOURCE_HASH = /^[0-9a-f]{7,128}$/i


/**
 * @param {*} value
 * @return {?string} the value when it is a source hash, else null
 */
export function validSourceHash(value) {
  return typeof value === 'string' && SOURCE_HASH.test(value) ? value : null
}


/**
 * @param {object|null} model a loaded model root
 * @return {?string} the hash of the bytes it was built from, when known
 */
export function sourceHashOf(model) {
  return validSourceHash(model?.userData?.[SOURCE_HASH_KEY])
}
