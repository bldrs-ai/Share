/**
 * partTree — the recipe for one solid part, as the assistant writes it
 * (create-320 Tier 2, design/new/create-engine.md §"Tier 2: SMLib").
 *
 * A part is a tree of plain JSON nodes: primitives and profiles at the
 * leaves, booleans and edge/face features above them. The tree, not the
 * solid, is the source of truth: `buildPart.js` evaluates it on SMLib
 * (`@classcad/smlibwasm`, an exact B-rep kernel), and a STEP file or a mesh
 * is derived from that. So the tree must say everything the solid depends
 * on, and nothing here may read the kernel.
 *
 * **Why JSON and not code.** The assistant could write JS against SMLib's
 * build123d-shaped API directly, which is more expressive, but running
 * model-written code needs a sandbox (create-engine.md §"Tier 2: SMLib",
 * "What building our own costs"). A tree is safe to evaluate, can be checked
 * before the kernel loads, and can become a `create` op's payload as it is,
 * the way the extrusion generator's payload is (model/extrusionGeometry.js).
 *
 * **Why the vocabulary is this one.** Every leaf and boolean maps onto an
 * IFC geometry entity (IfcBlock, IfcRightCircularCylinder, IfcExtrudedAreaSolid,
 * IfcRevolvedAreaSolid, IfcBooleanResult, ...), so the same tree can later be
 * written as IFC as well as STEP; fillet, chamfer and shell are the B-rep
 * features IFC has no entity for, and are why SMLib was chosen over a mesh
 * kernel (create-engine.md §"Tier 2: SMLib").
 *
 * **Units** are millimetres, SMLib's own, and the STEP file says so.
 *
 * **Frames.** Z is up, as in STEP and in SMLib. Primitives are centred on the
 * origin (SMLib's default `align`); an extrusion starts at z = 0 and a
 * revolution's axis is Z. Any node may carry `rotate` (degrees about X, then
 * Y, then Z) and `translate`, applied to it in that order.
 *
 * The checks are all here, and all before any kernel call, so a bad tree is
 * a refusal with a reason the assistant can act on; geometry the kernel
 * itself refuses (a fillet too large for its edges) comes back from
 * `buildPart` as a `ModelingError` with SMLib's own message.
 */


/** The node kinds a tree may use. */
export const PartOp = Object.freeze({
  BOX: 'box',
  CYLINDER: 'cylinder',
  CONE: 'cone',
  SPHERE: 'sphere',
  TORUS: 'torus',
  EXTRUDE: 'extrude',
  REVOLVE: 'revolve',
  UNION: 'union',
  SUBTRACT: 'subtract',
  INTERSECT: 'intersect',
  FILLET: 'fillet',
  CHAMFER: 'chamfer',
  SHELL: 'shell',
})

/** The profile shapes `extrude` takes; the same three as the Tier 1 extrusion. */
export const PartProfile = Object.freeze({
  RECTANGLE: 'rectangle',
  CIRCLE: 'circle',
  POLYGON: 'polygon',
})

/**
 * Which edges a fillet or chamfer rounds, and which faces a shell opens.
 * Each names one of SMLib's ShapeList selections (`top()`, `parallelTo(Z)`,
 * `circles()`, ...), so a selector means what it does there.
 */
export const PartSelector = Object.freeze({
  ALL: 'all',
  TOP: 'top',
  BOTTOM: 'bottom',
  LEFT: 'left',
  RIGHT: 'right',
  FRONT: 'front',
  BACK: 'back',
  PARALLEL_X: 'parallelX',
  PARALLEL_Y: 'parallelY',
  PARALLEL_Z: 'parallelZ',
  CIRCLES: 'circles',
})

/** The face selectors `shell` takes: the ones that name one side of a part. */
export const FACE_SELECTORS = Object.freeze([
  PartSelector.TOP, PartSelector.BOTTOM, PartSelector.LEFT,
  PartSelector.RIGHT, PartSelector.FRONT, PartSelector.BACK,
])

/**
 * Caps on a tree's size. A tree can arrive in a saved or shared log as well
 * as from the assistant (model-edit.md §7, untrusted logs), and every node
 * is a kernel call, so it is bounded before any of them runs.
 */
export const MAX_PART_NODES = 200
export const MAX_PART_DEPTH = 32
export const MAX_PROFILE_POINTS = 1024

/** Largest length a tree may give, in mm: 1 km, past any part's size. */
export const MAX_LENGTH = 1e6

const VEC3 = 3
const TWO = 2
const MIN_POLYGON_POINTS = 3
const FULL_TURN = 360

/** The keys every node may carry besides its own. */
const PLACEMENT_KEYS = ['op', 'translate', 'rotate']

/** Each kind's own keys; a key no kind lists is refused, so a typo is caught. */
const OWN_KEYS = Object.freeze({
  [PartOp.BOX]: ['size'],
  [PartOp.CYLINDER]: ['radius', 'height'],
  [PartOp.CONE]: ['bottomRadius', 'topRadius', 'height'],
  [PartOp.SPHERE]: ['radius'],
  [PartOp.TORUS]: ['majorRadius', 'minorRadius'],
  [PartOp.EXTRUDE]: ['profile', 'depth'],
  [PartOp.REVOLVE]: ['points', 'angle'],
  [PartOp.UNION]: ['children'],
  [PartOp.SUBTRACT]: ['children'],
  [PartOp.INTERSECT]: ['children'],
  [PartOp.FILLET]: ['child', 'radius', 'edges'],
  [PartOp.CHAMFER]: ['child', 'length', 'edges'],
  [PartOp.SHELL]: ['child', 'thickness', 'open'],
})

const PROFILE_KEYS = Object.freeze({
  [PartProfile.RECTANGLE]: ['type', 'xDim', 'yDim'],
  [PartProfile.CIRCLE]: ['type', 'radius'],
  [PartProfile.POLYGON]: ['type', 'points'],
})


/**
 * A table's entry for a kind named in a tree, or null. The name must be a
 * string and the table's own key: a plain lookup would coerce `["union"]`
 * to `"union"` (which the evaluator's switch then does not match, after
 * building the children), and find `constructor` on the prototype (codex on
 * #2577).
 *
 * @param {object} table
 * @param {*} name
 * @return {Array<string>|null}
 */
function ownEntry(table, name) {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(table, name) ? table[name] : null
}


/**
 * @param {*} value
 * @return {boolean} a finite length above zero and within {@link MAX_LENGTH}
 */
function isLength(value) {
  return Number.isFinite(value) && value > 0 && value <= MAX_LENGTH
}


/**
 * @param {*} value
 * @return {boolean} three finite numbers
 */
function isVec3(value) {
  return Array.isArray(value) && value.length === VEC3 && value.every(Number.isFinite)
}


/**
 * @param {*} points
 * @param {string} what for the message
 * @return {string|null} why these are not an outline's points
 */
function pointsError(points, what) {
  if (!Array.isArray(points) || points.length < MIN_POLYGON_POINTS) {
    return `${what} needs at least ${MIN_POLYGON_POINTS} points`
  }
  if (points.length > MAX_PROFILE_POINTS) {
    return `${what} may have at most ${MAX_PROFILE_POINTS} points`
  }
  const isPoint = (p) => Array.isArray(p) && p.length === TWO &&
    p.every((c) => Number.isFinite(c) && Math.abs(c) <= MAX_LENGTH)
  if (!points.every(isPoint)) {
    return `${what}'s points are [x, y] pairs of finite numbers`
  }
  return signedArea(points) === 0 ? `${what} needs a non-zero area` : null
}


/**
 * Twice the outline's signed area: positive counter-clockwise.
 *
 * @param {Array<Array<number>>} points
 * @return {number}
 */
export function signedArea(points) {
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const [x0, y0] = points[i]
    const [x1, y1] = points[(i + 1) % points.length]
    sum += (x0 * y1) - (x1 * y0)
  }
  return sum
}


/**
 * @param {*} profile
 * @return {string|null} why it is not a profile `extrude` can take
 */
function profileError(profile) {
  if (profile === null || typeof profile !== 'object' || Array.isArray(profile)) {
    return 'extrude needs a profile object'
  }
  const keys = ownEntry(PROFILE_KEYS, profile.type)
  if (!keys) {
    return `unknown profile type ${JSON.stringify(profile.type)}; one of ${Object.values(PartProfile).join(', ')}`
  }
  const extra = Object.keys(profile).filter((key) => !keys.includes(key))
  if (extra.length > 0) {
    return `a ${profile.type} profile has no ${extra.join(', ')}`
  }
  switch (profile.type) {
    case PartProfile.RECTANGLE:
      return isLength(profile.xDim) && isLength(profile.yDim) ? null :
        'a rectangle profile needs xDim and yDim above zero'
    case PartProfile.CIRCLE:
      return isLength(profile.radius) ? null : 'a circle profile needs a radius above zero'
    default:
      return pointsError(profile.points, 'a polygon profile')
  }
}


/**
 * @param {*} selector
 * @param {Array<string>} allowed
 * @param {string} what
 * @return {string|null}
 */
function selectorError(selector, allowed, what) {
  return allowed.includes(selector) ? null :
    `${what} is one of ${allowed.join(', ')}; got ${JSON.stringify(selector)}`
}


/**
 * The checks on one node's own fields, not its children's.
 *
 * @param {object} node
 * @return {string|null}
 */
function ownFieldsError(node) {
  switch (node.op) {
    case PartOp.BOX:
      return isVec3(node.size) && node.size.every(isLength) ? null :
        'box needs size: [x, y, z], each above zero'
    case PartOp.CYLINDER:
      return isLength(node.radius) && isLength(node.height) ? null :
        'cylinder needs radius and height above zero'
    case PartOp.CONE: {
      const {bottomRadius, topRadius} = node
      const radiiOk = [bottomRadius, topRadius].every((r) => r === 0 || isLength(r)) &&
        (bottomRadius > 0 || topRadius > 0)
      return radiiOk && isLength(node.height) ? null :
        'cone needs bottomRadius and topRadius (one may be zero) and height above zero'
    }
    case PartOp.SPHERE:
      return isLength(node.radius) ? null : 'sphere needs a radius above zero'
    case PartOp.TORUS:
      return isLength(node.majorRadius) && isLength(node.minorRadius) &&
        node.minorRadius < node.majorRadius ? null :
        'torus needs majorRadius above minorRadius above zero'
    case PartOp.EXTRUDE:
      return isLength(node.depth) ? profileError(node.profile) : 'extrude needs a depth above zero'
    case PartOp.REVOLVE: {
      const {angle} = node
      if (angle !== undefined && !(Number.isFinite(angle) && angle > 0 && angle <= FULL_TURN)) {
        return 'revolve\'s angle is in degrees, above 0 and at most 360'
      }
      const error = pointsError(node.points, 'revolve\'s outline')
      if (error) {
        return error
      }
      // The axis is the outline's x = 0 line; an outline across it would
      // sweep through itself, which the kernel answers with a bad body.
      return node.points.every(([r]) => r >= 0) ? null :
        'revolve\'s points are [radius, height] pairs and every radius is zero or more'
    }
    case PartOp.FILLET:
      return isLength(node.radius) ? selectorError(node.edges ?? PartSelector.ALL,
        Object.values(PartSelector), 'fillet\'s edges') : 'fillet needs a radius above zero'
    case PartOp.CHAMFER:
      return isLength(node.length) ? selectorError(node.edges ?? PartSelector.ALL,
        Object.values(PartSelector), 'chamfer\'s edges') : 'chamfer needs a length above zero'
    case PartOp.SHELL:
      if (!isLength(node.thickness)) {
        return 'shell needs a thickness above zero'
      }
      return node.open === undefined ? null :
        selectorError(node.open, FACE_SELECTORS, 'shell\'s open face')
    default:
      // The booleans have no fields of their own beyond `children`.
      return null
  }
}


/**
 * @param {object} node
 * @return {Array<object>} the node's child nodes, in order
 */
export function childrenOf(node) {
  if (Array.isArray(node.children)) {
    return node.children
  }
  return node.child === undefined ? [] : [node.child]
}


/**
 * Why a tree cannot be built, with the path of the node at fault, or null
 * when it can. Exact: a key no kind lists is refused.
 *
 * @param {*} tree the root node
 * @return {string|null}
 */
export function partTreeError(tree) {
  let count = 0
  /**
   * @param {*} node
   * @param {string} path
   * @param {number} depth
   * @return {string|null}
   */
  function check(node, path, depth) {
    if (depth > MAX_PART_DEPTH) {
      return `${path}: the tree is deeper than ${MAX_PART_DEPTH}`
    }
    count += 1
    if (count > MAX_PART_NODES) {
      return `the tree has more than ${MAX_PART_NODES} nodes`
    }
    if (node === null || typeof node !== 'object' || Array.isArray(node)) {
      return `${path}: a node is an object with an op`
    }
    const own = ownEntry(OWN_KEYS, node.op)
    if (!own) {
      return `${path}: unknown op ${JSON.stringify(node.op)}; one of ${Object.values(PartOp).join(', ')}`
    }
    const extra = Object.keys(node).filter((key) => !PLACEMENT_KEYS.includes(key) && !own.includes(key))
    if (extra.length > 0) {
      return `${path}: ${node.op} has no ${extra.join(', ')}`
    }
    for (const key of ['translate', 'rotate']) {
      if (node[key] !== undefined && !(isVec3(node[key]) && node[key].every((c) => Math.abs(c) <= MAX_LENGTH))) {
        return `${path}: ${key} is [x, y, z], three finite numbers`
      }
    }
    const ownError = ownFieldsError(node)
    if (ownError) {
      return `${path}: ${ownError}`
    }
    if (own.includes('children')) {
      if (!Array.isArray(node.children) || node.children.length < TWO) {
        const which = node.op === PartOp.SUBTRACT ? ', the first the one the rest are cut from' : ''
        return `${path}: ${node.op} needs children: at least two nodes${which}`
      }
      for (let i = 0; i < node.children.length; i++) {
        const error = check(node.children[i], `${path}.children[${i}]`, depth + 1)
        if (error) {
          return error
        }
      }
    } else if (own.includes('child')) {
      if (node.child === undefined) {
        return `${path}: ${node.op} needs a child: the node it is applied to`
      }
      return check(node.child, `${path}.child`, depth + 1)
    }
    return null
  }
  return check(tree, 'tree', 1)
}
