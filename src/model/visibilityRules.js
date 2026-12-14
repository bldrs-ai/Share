/**
 * Visibility as a set of rules on tree nodes: the nearest rule wins (owner,
 * 2026-12-14; #2546, design/new/model-display-controls.md §6.3d).
 *
 * A rule is `hide` or `show`, on one node. A node is drawn as its nearest
 * ancestor-or-self with a rule says; with no rule on the way up, it is drawn.
 *
 *   Hide Y            adds `Y: hide`
 *   Show Y            removes `Y: hide`; if Y is still hidden by an
 *                     ancestor's rule, adds `Y: show`
 *   Isolate X         adds `root: hide` and `X: show`
 *   End the isolation removes only those two rules
 *   Show all          removes every rule
 *
 * The user's rules and the isolation's are kept apart, so ending the
 * isolation removes exactly its own two and nothing the user set inside it.
 * On one node holding both, the user's rule wins: hiding the isolated
 * element itself hides it, and an element hidden before it was isolated
 * stays hidden (the isolator then refuses the isolation, which would show
 * nothing).
 *
 * Keys are whatever identifies a tree node to the caller: an element id for
 * IFC and the scene-graph formats, an occurrence key for STEP
 * (`occurrencePaths.occurrenceKey`). The isolation's `root` is implicit, above
 * every node. Nothing here knows three.js or the store; IfcIsolator holds one
 * rule set per key space and applies what it answers to each backend.
 *
 * States are plain values and every change returns a new one.
 */


/** The hide rule. */
export const HIDE = 'hide'

/** The show rule. */
export const SHOW = 'show'


/**
 * @return {object} `{rules, isolation}`: a Map of node key → `hide` / `show`,
 *   and the isolated keys (a Set) or null. No rules, no isolation:
 *   everything drawn
 */
export function emptyRules() {
  return {rules: new Map(), isolation: null}
}


/**
 * @param {object} state
 * @param {*} key
 * @return {string|null} the rule on this node: the user's, else the
 *   isolation's `show` on an isolated node, else none
 */
export function ruleAt(state, key) {
  const own = state.rules.get(key)
  if (own) {
    return own
  }
  return state.isolation?.has(key) ? SHOW : null
}


/**
 * @param {object} state
 * @return {string|null} the rule above every node: `hide` while isolating
 */
export function rootRule(state) {
  return state.isolation ? HIDE : null
}


/**
 * @param {object} state
 * @param {Array<*>} chain the node and its ancestors, nearest first (the
 *   implicit root left out). Nodes without a rule may be left out too.
 * @return {string|null} the rule that decides the node
 */
export function nearestRule(state, chain) {
  for (const key of chain) {
    const rule = ruleAt(state, key)
    if (rule) {
      return rule
    }
  }
  return rootRule(state)
}


/**
 * @param {object} state
 * @param {Array<*>} chain as {@link nearestRule}
 * @return {boolean} whether the node is drawn
 */
export function isDrawn(state, chain) {
  return nearestRule(state, chain) !== HIDE
}


/**
 * @param {object} state
 * @return {boolean} whether there is any rule at all (nothing hidden
 *   otherwise)
 */
export function hasRules(state) {
  return state.rules.size > 0 || state.isolation !== null
}


/**
 * Hide Y: `Y: hide`, in place of any `show` Y had.
 *
 * @param {object} state
 * @param {Array<*>} keys
 * @return {object} the new state
 */
export function hide(state, keys) {
  const rules = new Map(state.rules)
  keys.forEach((key) => rules.set(key, HIDE))
  return {...state, rules}
}


/**
 * Show Y: drop `Y: hide`; then, if an ancestor's rule still hides Y, add
 * `Y: show`. Each key in turn, so a key shown first counts for one below it.
 *
 * @param {object} state
 * @param {Array<*>} keys
 * @param {Function} ancestorsOf key → its ancestors, nearest first (only
 *   nodes with a rule matter)
 * @return {object} the new state
 */
export function show(state, keys, ancestorsOf) {
  const next = {...state, rules: new Map(state.rules)}
  for (const key of keys) {
    if (next.rules.get(key) === HIDE) {
      next.rules.delete(key)
    }
    if (!isDrawn(next, [key, ...ancestorsOf(key)])) {
      next.rules.set(key, SHOW)
    }
  }
  return next
}


/**
 * Isolate X: `root: hide` and `X: show`, replacing an isolation already on.
 *
 * @param {object} state
 * @param {Array<*>} keys
 * @return {object}
 */
export function isolate(state, keys) {
  return {...state, isolation: new Set(keys)}
}


/**
 * End the isolation: its two rules go, the user's stay.
 *
 * @param {object} state
 * @return {object}
 */
export function endIsolation(state) {
  return {...state, isolation: null}
}


/**
 * Show all: every rule goes, the isolation's too.
 *
 * @return {object}
 */
export function showAll() {
  return emptyRules()
}


/**
 * Every node of a tree that is not drawn, in one walk.
 *
 * @param {object} state
 * @param {Array<{id: *, parent: *}>} order every node, each after its
 *   parent; `parent` undefined at a top node (whose parent is the root)
 * @return {Set<*>} the nodes not drawn
 */
export function undrawnInTree(state, order) {
  const undrawn = new Set()
  if (!hasRules(state)) {
    return undrawn
  }
  const top = rootRule(state)
  const decided = new Map()
  for (const {id, parent} of order) {
    const rule = ruleAt(state, id) ?? (parent === undefined ? top : decided.get(parent) ?? top)
    decided.set(id, rule)
    if (rule === HIDE) {
      undrawn.add(id)
    }
  }
  return undrawn
}


/**
 * The rule that decides each member of a ruled node, where a node is given
 * by the members it covers rather than by its place in a tree: a STEP
 * occurrence covers its own geometry instances and every descendant's. A
 * member's nearest node is the deepest one covering it.
 *
 * @param {object} state
 * @param {Array<{key: *, depth: number, members: Array<*>}>} nodes every
 *   node with a rule (others are ignored)
 * @return {Map<*, string>} member → the rule that decides it; a member no
 *   ruled node covers is absent, and decided by {@link rootRule}
 */
export function coveredMembers(state, nodes) {
  const best = new Map()
  for (const {key, depth, members} of nodes) {
    const rule = ruleAt(state, key)
    if (!rule) {
      continue
    }
    for (const member of members) {
      const current = best.get(member)
      if (!current || depth > current.depth) {
        best.set(member, {depth, rule})
      }
    }
  }
  return new Map([...best].map(([member, {rule}]) => [member, rule]))
}
