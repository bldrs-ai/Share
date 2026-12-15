/**
 * Visibility as the user's hide and show rules on tree nodes, with an
 * isolation as a mask over them (owner, 2026-12-14; #2546,
 * design/new/model-display-controls.md §6.3d).
 *
 * A rule is `hide` or `show`, on one node. With no isolation a node is drawn
 * as its nearest ancestor-or-self with a rule says; with no rule on the way
 * up, it is drawn.
 *
 *   Hide Y            adds `Y: hide`
 *   Show Y            removes `Y: hide`; if a hide above still hides Y, adds
 *                     `Y: show`. Outside an isolation, Y joins the isolation
 *   Isolate X         sets the isolation to X
 *   End the isolation clears it; the user's rules stay
 *   Show all          removes every rule, and the isolation
 *
 * While isolating, a node is drawn only if an isolated node is at or above
 * it, and then as its nearest rule between it and the TOP-MOST isolated node
 * above it says, that node's own rule included. Rules above the isolation
 * don't reach in, so an element isolated under a hidden one is drawn; and a
 * hide on a container between two isolated nodes wins without the isolated
 * list being reduced to its top-most nodes.
 *
 * The isolation used to be two more rules in the same space, `root: hide`
 * and `X: show`. Then any `show` the user had made, for whatever reason, was
 * nearer than the root's hide and drew its node inside every later
 * isolation, and each fix moved the leak (review of #2604, rounds 1 to 4).
 * As a mask it competes with no rule of the user's. A `show` is kept only
 * while a `hide` above it needs it ({@link dropStaleShows}).
 *
 * Either layer, the isolation or the user's rules, can be switched off
 * without being forgotten (#2609, the tool chips): `isolationOff` beside the
 * isolation, `rulesOff` beside the rules. A layer that is off is left out of
 * every draw decision ({@link isDrawn}, {@link hasRules},
 * {@link undrawnInTree}, {@link coveredMembers}) and kept as it is, to be
 * switched on again. With the isolation off the user's rules are read as
 * with no isolation; with the rules off, inside an isolation everything
 * under an isolated node is drawn. Nothing is rewritten to express off, and
 * {@link nearestRule} and {@link dropStaleShows} read the rules as stored,
 * so tidying the rules never depends on a switch. Any change to a layer
 * switches it on: Hide and Show the rules, Isolate the isolation.
 *
 * Keys are whatever identifies a tree node to the caller: an element id for
 * IFC and the scene-graph formats, an occurrence key for STEP
 * (`occurrencePaths.occurrenceKey`). Nothing here knows three.js or the
 * store; IfcIsolator holds one rule set per key space and applies what it
 * answers to each backend.
 *
 * States are plain values and every change returns a new one.
 */


/** The hide rule. */
export const HIDE = 'hide'

/** The show rule. */
export const SHOW = 'show'


/**
 * @return {object} `{rules, isolation, rulesOff, isolationOff}`: a Map of
 *   node key → `hide` / `show`, the isolated keys (a Set) or null, and
 *   whether each is switched off (#2609). No rules, no isolation:
 *   everything drawn
 */
export function emptyRules() {
  return {rules: new Map(), isolation: null, rulesOff: false, isolationOff: false}
}


const NO_RULES = new Map()


/**
 * The state as it is drawn: a layer switched off reads as absent.
 *
 * @param {object} state
 * @return {object} `{rules, isolation}`
 */
function asDrawn(state) {
  if (!state.rulesOff && !state.isolationOff) {
    return state
  }
  return {
    rules: state.rulesOff ? NO_RULES : state.rules,
    isolation: state.isolationOff ? null : state.isolation,
  }
}


/**
 * Switch the user's rules off, keeping them, or back on as they were.
 *
 * @param {object} state
 * @param {boolean} on
 * @return {object}
 */
export function switchUserRules(state, on) {
  return {...state, rulesOff: !on}
}


/**
 * Switch the isolation off, keeping it, or back on as it was.
 *
 * @param {object} state
 * @param {boolean} on
 * @return {object}
 */
export function switchIsolation(state, on) {
  return {...state, isolationOff: !on}
}


/**
 * @param {object} state
 * @param {Array<*>} chain a node and its ancestors, nearest first
 * @return {string|null} the user's rule nearest the node, the isolation
 *   left out
 */
export function nearestRule(state, chain) {
  for (const key of chain) {
    const rule = state.rules.get(key)
    if (rule) {
      return rule
    }
  }
  return null
}


/**
 * @param {object} state
 * @param {Array<*>} chain the node and its ancestors, nearest first. Nodes
 *   with neither a rule nor a place in the isolation may be left out; every
 *   isolated ancestor must be there, or the node reads as outside it.
 * @return {boolean} whether the node is drawn: with no isolation, unless its
 *   nearest rule is `hide`; while isolating, only inside an isolated node,
 *   and unless its nearest rule between it and the top-most isolated node
 *   above it, that node included, is `hide`
 */
export function isDrawn(state, chain) {
  state = asDrawn(state)
  if (!state.isolation) {
    return nearestRule(state, chain) !== HIDE
  }
  let top = -1
  chain.forEach((key, index) => {
    if (state.isolation.has(key)) {
      top = index
    }
  })
  return top >= 0 && nearestRule(state, chain.slice(0, top + 1)) !== HIDE
}


/**
 * @param {object} state
 * @return {boolean} whether there is any rule at all (nothing hidden
 *   otherwise)
 */
export function hasRules(state) {
  state = asDrawn(state)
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
  return {...state, rules, rulesOff: false}
}


/**
 * Show Y, each key in turn, so a key shown first counts for one below it.
 *
 * Inside the isolation (an isolated node at or above Y), or with no
 * isolation: drop `Y: hide`; then, if a hide above it still hides Y, add
 * `Y: show`. Outside the isolation, Y joins it instead, and loses a hide of
 * its own: a `show` there would be a rule in the same space as the user's,
 * outliving the isolation and leaking into the next one (review of #2604).
 *
 * Switches the user's rules on (#2609). An isolation switched off is read
 * as none, as the user sees it: Y is shown by the rules alone and the kept
 * isolation is left as it is, neither joined nor switched on.
 *
 * @param {object} state
 * @param {Array<*>} keys
 * @param {Function} ancestorsOf key → its ancestors, nearest first (every
 *   isolated one among them, and every one with a rule)
 * @return {object} the new state
 */
export function show(state, keys, ancestorsOf) {
  const next = {...state, rules: new Map(state.rules), rulesOff: false}
  for (const key of keys) {
    const chain = [key, ...ancestorsOf(key)]
    if (next.rules.get(key) === HIDE) {
      next.rules.delete(key)
    }
    if (next.isolation && !next.isolationOff && !chain.some((node) => next.isolation.has(node))) {
      next.isolation = new Set([...next.isolation, key])
      continue
    }
    if (!isDrawn(next, chain)) {
      next.rules.set(key, SHOW)
    }
  }
  return next
}


/**
 * Drop every `show` with no `hide` to answer: one whose nearest rule above it
 * is not `hide` draws nothing the node wouldn't draw without it. Left in
 * place, it would be read by a later change, an isolation's or a hide's
 * removal, in a way the user never asked for (review of #2604, cases I and
 * J). One pass is enough: a `show` under a dropped one was nearest to a
 * `show` too. Read on the rules as stored, whatever is switched off: a
 * switch never makes a show stale (#2609).
 *
 * @param {object} state
 * @param {Function} ancestorsOf as {@link show}
 * @return {object} the state, or a new one without the stale shows
 */
export function dropStaleShows(state, ancestorsOf) {
  const stale = [...state.rules]
    .filter(([key, rule]) => rule === SHOW && nearestRule(state, ancestorsOf(key)) !== HIDE)
    .map(([key]) => key)
  if (stale.length === 0) {
    return state
  }
  const rules = new Map(state.rules)
  stale.forEach((key) => rules.delete(key))
  return {...state, rules}
}


/**
 * Isolate X: only X and what is below it are drawn, replacing an isolation
 * already on. The user's rules are kept apart and read under it.
 *
 * @param {object} state
 * @param {Array<*>} keys
 * @return {object}
 */
export function isolate(state, keys) {
  return {...state, isolation: new Set(keys), isolationOff: false}
}


/**
 * End the isolation: the user's rules stay.
 *
 * @param {object} state
 * @return {object}
 */
export function endIsolation(state) {
  return {...state, isolation: null, isolationOff: false}
}


/**
 * Show all: every rule goes, and the isolation.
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
  state = asDrawn(state)
  const undrawn = new Set()
  if (!hasRules(state)) {
    return undrawn
  }
  const isolation = state.isolation
  // Per node: whether an isolated node is at or above it, and the user's
  // nearest rule, counted from the top-most isolated node down while
  // isolating (a rule above it does not reach in).
  const decided = new Map()
  const outside = {inside: false, rule: null}
  for (const {id, parent} of order) {
    const above = (parent === undefined ? null : decided.get(parent)) ?? outside
    const own = state.rules.get(id) ?? null
    let node
    if (!isolation) {
      node = {inside: true, rule: own ?? above.rule}
    } else if (above.inside) {
      node = {inside: true, rule: own ?? above.rule}
    } else if (isolation.has(id)) {
      node = {inside: true, rule: own}
    } else {
      node = outside
    }
    decided.set(id, node)
    if (!node.inside || node.rule === HIDE) {
      undrawn.add(id)
    }
  }
  return undrawn
}


/**
 * Each member's verdict where a node is given by the members it covers
 * rather than by its place in a tree: a STEP occurrence covers its own
 * geometry instances and every descendant's. A member's ancestors are the
 * nodes covering it, and the deeper of two is the nearer.
 *
 * With no isolation, a member covered by a ruled node takes the deepest such
 * rule. While isolating, a member covered by an isolated node is `show`
 * unless the deepest user rule covering it, no shallower than the top-most
 * isolated node covering it, is `hide`: the same reading as {@link isDrawn}.
 *
 * @param {object} state
 * @param {Array<{key: *, depth: number, members: Array<*>}>} nodes every
 *   node with a rule or in the isolation (others are ignored; a key may be
 *   listed more than once)
 * @return {Map<*, string>} member → `hide` / `show`. A member absent is
 *   drawn with no isolation and not drawn while isolating
 */
export function coveredMembers(state, nodes) {
  state = asDrawn(state)
  const best = new Map()
  const topIsolated = new Map()
  for (const {key, depth, members} of nodes) {
    const rule = state.rules.get(key)
    const isIsolated = state.isolation?.has(key) === true
    for (const member of members) {
      if (rule) {
        const current = best.get(member)
        if (!current || depth > current.depth) {
          best.set(member, {depth, rule})
        }
      }
      if (isIsolated && !(topIsolated.get(member) <= depth)) {
        topIsolated.set(member, depth)
      }
    }
  }
  if (!state.isolation) {
    return new Map([...best].map(([member, {rule}]) => [member, rule]))
  }
  const verdicts = new Map()
  for (const [member, top] of topIsolated) {
    const nearest = best.get(member)
    verdicts.set(member, nearest && nearest.depth >= top && nearest.rule === HIDE ? HIDE : SHOW)
  }
  return verdicts
}
