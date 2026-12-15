import {
  HIDE,
  SHOW,
  coveredMembers,
  emptyRules,
  endIsolation,
  hasRules,
  hide,
  isDrawn,
  isolate,
  nearestRule,
  show,
  showAll,
  switchIsolation,
  switchUserRules,
  undrawnInTree,
} from './visibilityRules'


/**
 * A tree three deep below the model, as the NavTree has one:
 *
 *   site 1 ─ storey 2 ─┬─ wall 3 ─ window 4
 *                      └─ slab 5
 *            storey 6 ─ door 7
 */
const PARENT = new Map([[2, 1], [3, 2], [4, 3], [5, 2], [6, 1], [7, 6]])
const ORDER = [1, 2, 3, 4, 5, 6, 7].map((id) => ({id, parent: PARENT.get(id)}))


/**
 * @param {number} id
 * @return {Array<number>} its ancestors, nearest first
 */
function ancestorsOf(id) {
  const out = []
  for (let p = PARENT.get(id); p !== undefined; p = PARENT.get(p)) {
    out.push(p)
  }
  return out
}


/**
 * @param {object} state
 * @return {Array<number>} the nodes drawn
 */
function drawn(state) {
  const undrawn = undrawnInTree(state, ORDER)
  return ORDER.map(({id}) => id).filter((id) => !undrawn.has(id))
}


describe('model/visibilityRules: the nearest rule wins', () => {
  it('draws everything with no rule', () => {
    expect(drawn(emptyRules())).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(nearestRule(emptyRules(), [4, 3, 2, 1])).toBeNull()
  })

  // Break-it: let undrawnInTree ignore the parent's rule, and the window
  // stays drawn.
  it('Hide Y adds Y: hide, and its subtree follows it', () => {
    const state = hide(emptyRules(), [3])
    expect(state.rules).toEqual(new Map([[3, HIDE]]))
    expect(drawn(state)).toEqual([1, 2, 5, 6, 7])
  })

  // Break-it: have show() skip the ancestor test, and the window stays hidden.
  it('Show Y removes Y: hide, and adds Y: show only under a hidden ancestor', () => {
    const hidden = hide(emptyRules(), [3])
    expect(show(hidden, [3], ancestorsOf).rules).toEqual(new Map())
    const under = show(hidden, [4], ancestorsOf)
    expect(under.rules).toEqual(new Map([[3, HIDE], [4, SHOW]]))
    expect(drawn(under)).toEqual([1, 2, 4, 5, 6, 7])
  })

  it('Isolate X adds root: hide and X: show', () => {
    const state = isolate(emptyRules(), [3])
    expect(nearestRule(state, [])).toBe(HIDE)
    expect(nearestRule(state, [3])).toBe(SHOW)
    expect(drawn(state)).toEqual([3, 4])
  })

  // Break-it: have endIsolation() clear `rules` too, and the window comes back.
  it('End the isolation removes only those two rules', () => {
    const inside = hide(isolate(emptyRules(), [3]), [4])
    expect(drawn(inside)).toEqual([3])
    const ended = endIsolation(inside)
    expect(ended.rules).toEqual(new Map([[4, HIDE]]))
    expect(drawn(ended)).toEqual([1, 2, 3, 5, 6, 7])
  })

  it('Show all removes every rule', () => {
    const state = hide(isolate(hide(emptyRules(), [5]), [2]), [4])
    expect(showAll()).toEqual(emptyRules())
    expect(drawn(showAll(state))).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('a hide made before an isolation still counts inside it', () => {
    const state = isolate(hide(emptyRules(), [4]), [2])
    expect(drawn(state)).toEqual([2, 3, 5])
  })

  it('an element hidden by an ancestor is drawn when isolated: its own show is nearer', () => {
    const state = isolate(hide(emptyRules(), [2]), [3])
    expect(drawn(state)).toEqual([3, 4])
    // And hidden again once the isolation ends.
    expect(drawn(endIsolation(state))).toEqual([1, 6, 7])
  })

  // Break-it: let the isolation's show win over the user's own hide on one
  // node, and hiding the isolated element itself does nothing.
  it('on one node the user\'s rule wins over the isolation\'s', () => {
    const state = hide(isolate(emptyRules(), [3]), [3])
    expect(drawn(state)).toEqual([])
  })

  it('a show under a hide under an isolation, three deep', () => {
    // Isolate the site, hide the storey, show the wall in it.
    let state = isolate(emptyRules(), [1])
    state = hide(state, [2])
    state = show(state, [3], ancestorsOf)
    expect(state.rules).toEqual(new Map([[2, HIDE], [3, SHOW]]))
    expect(drawn(state)).toEqual([1, 3, 4, 6, 7])
    // Hide the window inside the shown wall.
    state = hide(state, [4])
    expect(drawn(state)).toEqual([1, 3, 6, 7])
    // Ending the isolation keeps all three.
    expect(drawn(endIsolation(state))).toEqual([1, 3, 6, 7])
    // Showing the storey keeps the window's own hide.
    expect(drawn(show(endIsolation(state), [2], ancestorsOf))).toEqual([1, 2, 3, 5, 6, 7])
  })

  it('showing an element outside the isolation draws it in the isolation', () => {
    const state = show(isolate(emptyRules(), [3]), [7], ancestorsOf)
    expect(state.rules).toEqual(new Map([[7, SHOW]]))
    expect(drawn(state)).toEqual([3, 4, 7])
    expect(isDrawn(state, [7, 6, 1])).toBe(true)
  })

  it('hide replaces a show on the same node', () => {
    const state = hide(show(hide(emptyRules(), [3]), [4], ancestorsOf), [4])
    expect(state.rules.get(4)).toBe(HIDE)
  })

  // STEP occurrences are nodes by the instances they cover; depth tells a
  // nearer one from a farther.
  describe('nodes by the members they cover', () => {
    const assembly = {key: 'a', depth: 2, members: [1, 2, 3]}
    const part = {key: 'a/p', depth: 4, members: [2, 3]}
    const body = {key: 'a/p#9', depth: 5, members: [3]}

    // Break-it: take the first rule seen rather than the deepest.
    it('the deepest ruled node covering a member decides it', () => {
      let state = hide(emptyRules(), ['a'])
      state = show(state, ['a/p'], () => ['a'])
      state = hide(state, ['a/p#9'])
      const covered = coveredMembers(state, [body, assembly, part])
      expect(covered).toEqual(new Map([[1, HIDE], [2, SHOW], [3, HIDE]]))
    })

    it('a member no ruled node covers is left to the root', () => {
      const state = isolate(emptyRules(), ['a/p'])
      const covered = coveredMembers(state, [{...part}])
      expect(covered).toEqual(new Map([[2, SHOW], [3, SHOW]]))
      expect(covered.has(1)).toBe(false)
      expect(nearestRule(state, [])).toBe(HIDE)
    })
  })
})


/**
 * #2609: each layer, the isolation and the user's rules, can be switched off
 * without being forgotten (model-display-controls.md §6.3d).
 */
describe('model/visibilityRules: a layer switched off', () => {
  // Isolate storey 2, then hide wall 3 inside it.
  const both = () => hide(isolate(emptyRules(), [2]), [3])

  // Break-it: let ruleAt or rootRule ignore `isolationOff`, and the off
  // isolation still hides storey 6.
  it('with the isolation off, a hide made inside it still hides, and the rest is drawn', () => {
    const state = switchIsolation(both(), false)
    expect(drawn(state)).toEqual([1, 2, 5, 6, 7])
    expect(state.isolation).toEqual(new Set([2]))
  })

  // Break-it: let ruleAt ignore `rulesOff`, and the wall stays hidden.
  it('with the user\'s rules off, the isolation still isolates', () => {
    const state = switchUserRules(both(), false)
    expect(drawn(state)).toEqual([2, 3, 4, 5])
    expect(state.rules.get(3)).toBe(HIDE)
  })

  it('with both off everything is drawn, and nothing is in force', () => {
    const state = switchUserRules(switchIsolation(both(), false), false)
    expect(drawn(state)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(hasRules(state)).toBe(false)
    expect(hasRules(both())).toBe(true)
  })

  it('switched back on, each layer is as it was', () => {
    const off = switchUserRules(switchIsolation(both(), false), false)
    expect(drawn(switchIsolation(switchUserRules(off, true), true))).toEqual(drawn(both()))
    expect(drawn(switchUserRules(off, true))).toEqual(drawn(switchIsolation(both(), false)))
  })

  // Break-it: drop `rulesOff: false` from hide (or show), and the new hide
  // is held but not drawn.
  it('a Hide or a Show on the user\'s rules switches them on first', () => {
    const off = switchUserRules(both(), false)
    const hidden = hide(off, [5])
    expect(hidden.rulesOff).toBe(false)
    expect(drawn(hidden)).toEqual([2])
    const shown = show(off, [3], ancestorsOf)
    expect(shown.rulesOff).toBe(false)
    expect(drawn(shown)).toEqual([2, 3, 4, 5])
  })

  it('Isolate replaces an isolation that is off, on', () => {
    const state = isolate(switchIsolation(both(), false), [6])
    expect(state.isolationOff).toBe(false)
    expect(drawn(state)).toEqual([6, 7])
  })

  it('ending an isolation that is off removes it and leaves the user\'s rules', () => {
    const state = endIsolation(switchIsolation(both(), false))
    expect(state.isolation).toBeNull()
    expect(state.isolationOff).toBe(false)
    expect(drawn(state)).toEqual([1, 2, 5, 6, 7])
  })

  it('Show all removes both layers, on or off', () => {
    expect(showAll()).toEqual(emptyRules())
    expect(drawn(showAll())).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('nodes by the members they cover follow the same switches (STEP occurrences)', () => {
    const assembly = {key: 'a', depth: 2, members: [1, 2, 3]}
    const part = {key: 'a/p', depth: 4, members: [2, 3]}
    const state = hide(isolate(emptyRules(), ['a']), ['a/p'])
    expect(coveredMembers(switchUserRules(state, false), [assembly, part])).toEqual(new Map([[1, SHOW], [2, SHOW], [3, SHOW]]))
    const isolationOff = switchIsolation(state, false)
    expect(coveredMembers(isolationOff, [assembly, part])).toEqual(new Map([[2, HIDE], [3, HIDE]]))
    expect(nearestRule(isolationOff, [])).toBeNull()
  })
})
