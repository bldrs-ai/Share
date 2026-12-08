import {occurrencePathKey} from '../../utils/occurrencePaths'


/**
 * A tree row's preview in the scene while the pointer rests on it (#2555;
 * design/new/interface-shell.md Follow-up Y): the row's element drawn as a
 * hover, the x-ray outline by default (ShareViewer#previewTreeRow). The new
 * shell's path dropdown asks for it (Shell/useTreeRowHover.js); the old
 * shell's NavTree doesn't, and a phone has no hover.
 *
 * This module is the UI half, kept pure so its rules are tested without a
 * viewer:
 *
 * - **Which instances** (`rowPreviewTarget`): the same resolution a click on
 *   the row selects through (CadView's tree funnel), so a hover previews
 *   what a click would select. A STEP row resolves through its occurrence
 *   path (`getInstanceIdsForOccurrencePath`): one placement of a reused
 *   part, and a body row, by its own geometry id, to that one body (#2554).
 *   An IFC row is its element and the elements under it (what selecting a
 *   container lights), a Type group its elements. The two formats differ
 *   only in data: STEP's geometry is keyed by occurrence (its tree ids are
 *   NAUO ids, which no instance carries as its parent), IFC's by express id.
 * - **A short delay** (`ROW_HOVER_DELAY_MS`): a row the pointer only
 *   crosses resolves and draws nothing.
 * - **A memo per row**, since resolving a row can be a scan of the model's
 *   occurrence keys (a STEP assembly), or a walk of its subtree (an IFC
 *   storey). Dropped whenever `generation` changes: another model, or an
 *   edit to this one (ShareViewer#treeRowPreviewGeneration).
 * - **No preview outlives its row**: leaving the row, its unmounting (a
 *   virtualised list drops rows scrolled away, closing the dropdown drops
 *   them all) and `dispose` (the host unmounting, a switch of model) all
 *   take it off, and cancel one still waiting on its delay.
 */


/** How long the pointer rests on a row before it is previewed. */
export const ROW_HOVER_DELAY_MS = 100
/** Rows whose resolution is kept; the oldest is dropped past this. */
export const ROW_MEMO_MAX = 256


/**
 * The row's identity for the memo and for enter / leave: a reused STEP
 * part's occurrences share their node id, so the path is part of it, and a
 * body row shares its part's path, so whether it is one is too.
 *
 * @param {object} node a row's node (treeRows.js's shape)
 * @param {boolean} isNavTree the Structure tab (false: the Type tab)
 * @return {string|null} null for a row that previews nothing ("N more…")
 */
export function rowPreviewKey(node, isNavTree) {
  if (!node || node.isMoreRow === true) {
    return null
  }
  const path = Array.isArray(node.occurrencePath) ? occurrencePathKey(node.occurrencePath) : ''
  return `${isNavTree ? 's' : 't'}|${node.nodeId}|${path}|${node.ephemeral === true ? 'b' : ''}`
}


/**
 * What a row previews: the batched tables' ids and which table they are.
 *
 * @param {object} viewer has `getInstanceIdsForOccurrencePath`
 * @param {{node: object, raw: (object|undefined), isNavTree: boolean}} row
 *   the row's node, and in the Structure tab the tree node it was made from
 *   (its children, which a paged row leaves out)
 * @return {{ids: Array<number>, byOccurrence: boolean}|null}
 */
export function rowPreviewTarget(viewer, {node, raw, isNavTree}) {
  if (!node || node.isMoreRow === true) {
    return null
  }
  if (Array.isArray(node.occurrencePath) && node.occurrencePath.length > 0) {
    if (typeof viewer?.getInstanceIdsForOccurrencePath !== 'function') {
      return null
    }
    // As the click funnel asks (CadView's tree selection,
    // `occurrenceInstanceIds`): an assembly scans its descendants, a leaf
    // takes the exact key, and a body row keeps only its own geometry.
    const ids = viewer.getInstanceIdsForOccurrencePath(0, node.occurrencePath, {
      includeDescendants: node.hasChildren === true,
      geometryExpressId: node.ephemeral === true ? Number(node.expressID) : null,
    })
    return {ids, byOccurrence: true}
  }
  if (!isNavTree && node.hasChildren === true) {
    // A Type group: its elements (RenderRow#handleSelect selects the same).
    return {ids: (node.children ?? []).map((child) => Number(child.expressID)), byOccurrence: false}
  }
  if (node.expressID === undefined || node.expressID === null) {
    return null
  }
  return {ids: subtreeIds(isNavTree ? (raw ?? node) : node), byOccurrence: false}
}


/**
 * @param {object} root a tree node
 * @return {Array<number>} its express id and every one under it, without
 *   recursion (a deep tree would run out of stack)
 */
function subtreeIds(root) {
  const ids = []
  const stack = [root]
  while (stack.length > 0) {
    const at = stack.pop()
    if (at.expressID !== undefined && at.expressID !== null) {
      ids.push(Number(at.expressID))
    }
    for (const child of at.children ?? []) {
      stack.push(child)
    }
  }
  return ids
}


/**
 * @param {Array<*>|*} a
 * @param {Array<*>|*} b
 * @return {boolean} element by element for arrays, else identity
 */
function isSameGeneration(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((value, i) => value === b[i])
  }
  return a === b
}


/**
 * The preview's state: which row waits on its delay, which is shown, and
 * the memo.
 *
 * @param {object} deps
 * @param {function(object): ({ids: Array<number>, byOccurrence: boolean}|null)} deps.resolve
 *   a row (`enter`'s) to its target
 * @param {function(object): boolean} deps.show puts a target up; whether it did
 * @param {function(): void} deps.clear takes it off
 * @param {function(): *} [deps.generation] what the memo depends on
 * @param {number} [deps.delayMs]
 * @param {Function} [deps.setTimer] `setTimeout`; tests pass a stand-in
 * @param {Function} [deps.clearTimer] `clearTimeout`
 * @return {{enter: Function, leave: Function, dispose: Function}}
 */
export function createRowHoverPreview({
  resolve, show, clear, generation = () => null, delayMs = ROW_HOVER_DELAY_MS,
  setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let pending = null
  let shownKey = null
  let memo = new Map()
  let memoGeneration

  const lookup = (key, row) => {
    const current = generation()
    if (!isSameGeneration(current, memoGeneration)) {
      memo = new Map()
      memoGeneration = current
    }
    if (memo.has(key)) {
      return memo.get(key)
    }
    const target = resolve(row)
    if (memo.size >= ROW_MEMO_MAX) {
      memo.delete(memo.keys().next().value)
    }
    memo.set(key, target)
    return target
  }
  const cancel = () => {
    if (pending !== null) {
      clearTimer(pending.timer)
      pending = null
    }
  }
  const hide = () => {
    if (shownKey !== null) {
      shownKey = null
      clear()
    }
  }

  return {
    /**
     * The pointer is on a row: preview it after the delay.
     *
     * @param {string} key rowPreviewKey's
     * @param {object} row what `resolve` takes
     */
    enter(key, row) {
      if (key === null || shownKey === key || pending?.key === key) {
        return
      }
      cancel()
      hide()
      const timer = setTimer(() => {
        pending = null
        const target = lookup(key, row)
        if (target && target.ids.length > 0 && show(target)) {
          shownKey = key
        }
      }, delayMs)
      pending = {key, timer}
    },
    /**
     * The pointer left the row, or the row is gone.
     *
     * @param {string} key
     */
    leave(key) {
      if (pending?.key === key) {
        cancel()
      }
      if (shownKey === key) {
        hide()
      }
    },
    /**
     * The host is going: nothing waits, nothing stays up, nothing is
     * remembered. Not final: React's StrictMode (dev and test builds) runs
     * an effect's cleanup and then the effect again on the same memoised
     * controller (Shell/useTreeRowHover.js), which must then still work. A
     * host that has really gone has no rows left to call `enter`.
     */
    dispose() {
      cancel()
      hide()
      memo = new Map()
    },
  }
}
