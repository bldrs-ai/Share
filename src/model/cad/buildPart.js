/* eslint-disable new-cap -- SMLib's API is build123d's: Box(), Pos(), Rot() are factories, not constructors */
import {PartOp, PartProfile, PartSelector, childrenOf, partTreeError, signedArea} from './partTree'


/**
 * buildPart — evaluate a part tree (partTree.js) on SMLib
 * (create-320 Tier 2, design/new/create-engine.md §"Tier 2: SMLib").
 *
 * The kernel is a parameter, not an import: `Cad.worker.js` passes the
 * loaded `@classcad/smlibwasm` module, whose import awaits a 6 MB wasm at
 * module scope and must stay out of the main bundle, and the unit tests pass
 * a fake that records the calls. So this file knows SMLib's API only by the
 * names it calls; each is noted where it is used.
 *
 * Every node becomes one SMLib Part, built bottom-up. A kernel refusal
 * (SMLib's `ModelingError`, e.g. a fillet whose rounds would overlap) is not
 * caught: the worker sends its message back, which is what the assistant
 * needs to change the tree.
 */


const DEFAULT_REVOLVE_DEGREES = 360

/** SMLib's revolve sweeps about the sketch's Y; this turns that axis to Z. */
const Y_TO_Z_DEGREES = 90


/**
 * @param {object} S the smlibwasm module
 * @param {object} profile a checked `extrude` profile
 * @return {object} an SMLib Sketch on the XY plane, centred as IFC's profiles are
 */
function sketchOf(S, profile) {
  switch (profile.type) {
    case PartProfile.RECTANGLE:
      return S.Rectangle(profile.xDim, profile.yDim)
    case PartProfile.CIRCLE:
      return S.Circle(profile.radius)
    default:
      return S.Polygon(counterClockwise(profile.points))
  }
}


/**
 * @param {Array<Array<number>>} points
 * @return {Array<Array<number>>} the same outline, counter-clockwise
 */
function counterClockwise(points) {
  const copy = points.map(([x, y]) => [x, y])
  return signedArea(copy) < 0 ? copy.reverse() : copy
}


/**
 * The edges or faces a selector names, from SMLib's ShapeList.
 *
 * @param {object} S
 * @param {object} list a ShapeList of a part's edges or faces
 * @param {string} selector a {@link PartSelector}
 * @return {object} a ShapeList
 */
export function select(S, list, selector) {
  switch (selector) {
    case PartSelector.ALL: return list
    case PartSelector.TOP: return list.top()
    case PartSelector.BOTTOM: return list.bottom()
    case PartSelector.LEFT: return list.left()
    case PartSelector.RIGHT: return list.right()
    case PartSelector.FRONT: return list.front()
    case PartSelector.BACK: return list.back()
    case PartSelector.PARALLEL_X: return list.parallelTo(S.X)
    case PartSelector.PARALLEL_Y: return list.parallelTo(S.Y)
    case PartSelector.PARALLEL_Z: return list.parallelTo(S.Z)
    case PartSelector.CIRCLES: return list.circles()
    default: throw new TypeError(`buildPart: unknown selector ${JSON.stringify(selector)}`)
  }
}


/**
 * @param {object} S
 * @param {object} selection a ShapeList
 * @param {string} selector
 * @param {string} op
 * @return {object} the selection
 * @throws {RangeError} when it is empty, which SMLib would answer with a
 *   less specific error, or none
 */
function nonEmpty(S, selection, selector, op) {
  if (selection.length === 0) {
    throw new RangeError(`${op}: no edges or faces match ${JSON.stringify(selector)} on this part`)
  }
  return selection
}


/**
 * @param {object} S
 * @param {object} node a checked node
 * @param {Array<object>} parts its children, built
 * @return {object} an SMLib Part, before the node's own placement
 */
function evaluateOwn(S, node, parts) {
  switch (node.op) {
    case PartOp.BOX: return S.Box(node.size[0], node.size[1], node.size[2])
    case PartOp.CYLINDER: return S.Cylinder(node.radius, node.height)
    case PartOp.CONE: return S.Cone(node.bottomRadius, node.topRadius, node.height)
    case PartOp.SPHERE: return S.Sphere(node.radius)
    case PartOp.TORUS: return S.Torus(node.majorRadius, node.minorRadius)
    case PartOp.EXTRUDE: return S.extrude(sketchOf(S, node.profile), node.depth)
    case PartOp.REVOLVE: {
      // The outline is [radius, height]: drawn on the sketch's XY plane with
      // height as Y, swept about Y, then stood up so the axis is Z, as every
      // other node's is.
      const sketch = S.Polygon(counterClockwise(node.points))
      const swept = S.revolve(sketch, S.Axis.Y, node.angle ?? DEFAULT_REVOLVE_DEGREES)
      return S.Rot(Y_TO_Z_DEGREES, 0, 0).mul(swept)
    }
    case PartOp.UNION: return parts[0].fuse(...parts.slice(1))
    case PartOp.SUBTRACT: return parts[0].cut(...parts.slice(1))
    case PartOp.INTERSECT: return parts[0].intersect(...parts.slice(1))
    case PartOp.FILLET: {
      const selector = node.edges ?? PartSelector.ALL
      return parts[0].fillet(nonEmpty(S, select(S, parts[0].edges(), selector), selector, 'fillet'), node.radius)
    }
    case PartOp.CHAMFER: {
      const selector = node.edges ?? PartSelector.ALL
      return parts[0].chamfer(nonEmpty(S, select(S, parts[0].edges(), selector), selector, 'chamfer'), node.length)
    }
    case PartOp.SHELL: {
      const openings = node.open === undefined ? null :
        nonEmpty(S, select(S, parts[0].faces(), node.open), node.open, 'shell')
      return parts[0].shell(node.thickness, openings)
    }
    default:
      throw new TypeError(`buildPart: unknown op ${JSON.stringify(node.op)}`)
  }
}


/**
 * @param {object} S
 * @param {object} node
 * @return {object} the node's Part, placed
 */
function evaluate(S, node) {
  const parts = childrenOf(node).map((child) => evaluate(S, child))
  let part = evaluateOwn(S, node, parts)
  if (node.rotate) {
    part = S.Rot(node.rotate[0], node.rotate[1], node.rotate[2]).mul(part)
  }
  if (node.translate) {
    part = S.Pos(node.translate[0], node.translate[1], node.translate[2]).mul(part)
  }
  return part
}


/**
 * @param {object} S the smlibwasm module
 * @param {object} tree a part tree
 * @return {object} the SMLib Part
 * @throws {TypeError} for a tree {@link partTreeError} refuses; SMLib's own
 *   errors (ModelingError, KernelError) for geometry the kernel refuses
 */
export function buildPart(S, tree) {
  const error = partTreeError(tree)
  if (error) {
    throw new TypeError(`buildPart: ${error}`)
  }
  return evaluate(S, tree)
}


/**
 * Build a tree and write it as STEP, with what the assistant needs to check
 * the result: its exact volume, its size, and whether the kernel calls the
 * body valid.
 *
 * @param {object} S the smlibwasm module
 * @param {object} tree a part tree
 * @param {string} name the STEP product's name
 * @return {object} `{step, volume, bboxMin, bboxMax, valid}`, lengths in mm
 */
export function buildPartStep(S, tree, name) {
  const part = buildPart(S, tree)
  try {
    const box = part.bbox()
    return {
      // AP214, mm, with the product named (smlibwasm `toStep`).
      step: S.toStep(part, {name, unit: 'mm'}),
      volume: part.volume,
      bboxMin: [box.min.x, box.min.y, box.min.z],
      bboxMax: [box.max.x, box.max.y, box.max.z],
      valid: part.isValid(),
    }
  } finally {
    // Kernel memory is outside the JS heap; free the body now rather than
    // whenever the GC gets to its handle (smlibwasm README §Memory).
    part.dispose?.()
  }
}
