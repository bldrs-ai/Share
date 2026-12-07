import {OBJLoader} from 'three/examples/jsm/loaders/OBJLoader.js'


/**
 * Check OBJ text the assistant wrote (`tools/createTools.js`) before it is
 * opened, the way `engine/part21Check.js` checks IFC and STEP. Three's
 * OBJLoader, which Share opens OBJ with (`loader/Loader.js`), skips what it
 * can't read without a word, so a face pointing at a vertex that doesn't
 * exist, or a vertex with two coordinates, would load as a broken or empty
 * model. This reads every line strictly and says which one is wrong; then
 * OBJLoader parses it, and the text passes only if that makes geometry.
 *
 * Accepted statements are the ones a mesh needs, and the ones OBJLoader
 * reads or ignores harmlessly: `mtllib` and `usemtl` included (Share loads
 * no material file, so they change nothing).
 */


const MAX_EXCERPT_CHARS = 200
// Statements that are read by OBJLoader or harmless to it, beyond v/vt/vn/f.
const ACCEPTED = new Set(['vp', 'l', 'p', 'o', 'g', 's', 'usemtl', 'mtllib'])
// `f` refs: v, v/vt, v//vn or v/vt/vn, each a nonzero integer.
const FACE_REF = /^(-?\d+)(?:\/(-?\d*)(?:\/(-?\d+))?)?$/


/**
 * @param {string} text
 * @return {object} `{ok: true, vertices, faces, objects}`, or `{ok: false,
 *   message, line?, excerpt?}`
 */
export function checkObjText(text) {
  const counts = {v: 0, vt: 0, vn: 0}
  let faces = 0
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed === '' || trimmed.startsWith('#')) {
      continue
    }
    const [keyword, ...args] = trimmed.split(/\s+/)
    const problem = lineProblem(keyword, args, counts)
    if (problem) {
      return {ok: false, message: problem, line: i + 1, excerpt: lines[i].slice(0, MAX_EXCERPT_CHARS)}
    }
    if (keyword === 'f') {
      faces++
    }
  }
  if (counts.v < 3 || faces === 0) {
    return {ok: false, message: `a mesh needs at least 3 vertices and 1 face; this has ${counts.v} and ${faces}`}
  }
  let group
  try {
    group = new OBJLoader().parse(text)
  } catch (e) {
    return {ok: false, message: `three's OBJ parser failed: ${e.message}`}
  }
  const meshes = []
  group.traverse((object) => {
    if (object.isMesh && object.geometry?.attributes?.position?.count > 0) {
      meshes.push(object)
    }
  })
  if (meshes.length === 0) {
    return {ok: false, message: 'it parsed, but made no faces'}
  }
  return {ok: true, vertices: counts.v, faces, objects: group.children.length}
}


/**
 * @param {string} keyword the statement, e.g. 'v'
 * @param {Array<string>} args its arguments
 * @param {{v: number, vt: number, vn: number}} counts so far; a `v`, `vt` or
 *   `vn` line adds to its own
 * @return {string|null} what is wrong with the line, or null
 */
function lineProblem(keyword, args, counts) {
  if (keyword === 'v' || keyword === 'vn') {
    if (args.length < 3 || !args.slice(0, 3).every(isNumber)) {
      return `"${keyword}" needs three numbers`
    }
    counts[keyword]++
    return null
  }
  if (keyword === 'vt') {
    if (args.length < 1 || !args.every(isNumber)) {
      return '"vt" needs one to three numbers'
    }
    counts.vt++
    return null
  }
  if (keyword === 'f') {
    if (args.length < 3) {
      return '"f" needs at least three vertex references'
    }
    for (const ref of args) {
      const problem = faceRefProblem(ref, counts)
      if (problem) {
        return problem
      }
    }
    return null
  }
  if (ACCEPTED.has(keyword)) {
    return null
  }
  return `unknown statement "${keyword}"`
}


/**
 * @param {string} ref one `f` argument, e.g. '3', '3/1' or '3//2'
 * @param {{v: number, vt: number, vn: number}} counts defined so far
 * @return {string|null} what is wrong with it, or null
 */
function faceRefProblem(ref, counts) {
  const match = FACE_REF.exec(ref)
  if (!match) {
    return `face reference "${ref}" is not v, v/vt, v//vn or v/vt/vn`
  }
  const checks = [['v', match[1]], ['vt', match[2]], ['vn', match[3]]]
  for (const [kind, raw] of checks) {
    if (raw === undefined || raw === '') {
      continue
    }
    const index = Number(raw)
    // 1-based; a negative index counts back from the last one defined.
    const resolved = index < 0 ? counts[kind] + index + 1 : index
    if (index === 0 || resolved < 1 || resolved > counts[kind]) {
      return `face reference "${ref}" points at ${kind} ${index}, but ${counts[kind]} ${kind} ` +
        `${counts[kind] === 1 ? 'is' : 'are'} defined above it`
    }
  }
  return null
}


/**
 * @param {string} value
 * @return {boolean} whether it is a finite number
 */
function isNumber(value) {
  return value !== '' && Number.isFinite(Number(value))
}
