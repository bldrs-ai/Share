import {
  HIDE,
  SHOW,
  coveredMembers,
  dropStaleShows,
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


describe('model/visibilityRules: the nearest rule wins, the isolation a mask over it', () => {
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

  it('Isolate X draws X and its subtree only, and adds no rule', () => {
    const state = isolate(emptyRules(), [3])
    expect(state.rules).toEqual(new Map())
    expect(drawn(state)).toEqual([3, 4])
    expect(isDrawn(state, [7, 6, 1])).toBe(false)
    expect(isDrawn(state, [4, 3, 2, 1])).toBe(true)
  })

  // Break-it: have endIsolation() clear `rules` too, and the window comes back.
  it('End the isolation keeps the user\'s rules', () => {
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

  it('an element hidden by an ancestor is drawn when isolated: a rule above the isolation does not reach in', () => {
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

  // Break-it: have show() add `7: show` instead of joining the isolation,
  // and the rules are no longer empty.
  it('showing an element outside the isolation adds it to the isolation, not a rule', () => {
    const state = show(isolate(emptyRules(), [3]), [7], ancestorsOf)
    expect(state.rules).toEqual(new Map())
    expect(state.isolation).toEqual(new Set([3, 7]))
    expect(drawn(state)).toEqual([3, 4, 7])
    expect(isDrawn(state, [7, 6, 1])).toBe(true)
    // It ends with the isolation.
    expect(drawn(endIsolation(state))).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('showing a hidden element outside the isolation drops its own hide as it joins', () => {
    const state = show(isolate(hide(emptyRules(), [7]), [3]), [7], ancestorsOf)
    expect(state.rules).toEqual(new Map())
    expect(state.isolation).toEqual(new Set([3, 7]))
  })

  // Review of #2604, round 4, P1: the isolation as `root: hide` lost to any
  // user show, which was nearer. As a mask, a show outside it draws nothing.
  describe('the user\'s rules and the isolation do not compete', () => {
    // Break-it: in isDrawn / undrawnInTree, take a user `show` outside every
    // isolated node as drawing it, and the window is drawn here.
    it('L: a show under a hidden element is not drawn in an isolation elsewhere', () => {
      let state = hide(emptyRules(), [3])
      state = show(state, [4], ancestorsOf)
      expect(drawn(state)).toEqual([1, 2, 4, 5, 6, 7])
      state = isolate(state, [7])
      expect(drawn(state)).toEqual([7])
      // Ended: the wall hidden, its window shown, as before.
      expect(drawn(endIsolation(state))).toEqual([1, 2, 4, 5, 6, 7])
    })

    it('K: an element shown during one isolation is not drawn in the next', () => {
      let state = show(isolate(emptyRules(), [7]), [4], ancestorsOf)
      expect(drawn(state)).toEqual([4, 7])
      state = endIsolation(state)
      expect(state.rules).toEqual(new Map())
      expect(drawn(isolate(state, [5]))).toEqual([5])
    })

    // Break-it: drop the dropStaleShows call's filter on the hide above, and
    // the window's show stays.
    it('I: a show left with no hide above it is dropped, and leaks into nothing', () => {
      let state = hide(emptyRules(), [3])
      state = show(state, [4], ancestorsOf)
      state = show(state, [3], ancestorsOf)
      expect(state.rules).toEqual(new Map([[4, SHOW]]))
      state = dropStaleShows(state, ancestorsOf)
      expect(state.rules).toEqual(new Map())
      expect(drawn(isolate(state, [7]))).toEqual([7])
    })

    it('keeps a show a hide above it still needs, and drops one under another show', () => {
      let state = hide(emptyRules(), [2])
      state.rules.set(3, SHOW)
      state.rules.set(4, SHOW)
      state = dropStaleShows(state, ancestorsOf)
      expect(state.rules).toEqual(new Map([[2, HIDE], [3, SHOW]]))
    })

    // Break-it: let a rule above the top-most isolated node reach in, and
    // the window under the isolated wall is hidden.
    it('rules above the top-most isolated node do not reach in', () => {
      const state = isolate(hide(emptyRules(), [1]), [3])
      expect(drawn(state)).toEqual([3, 4])
    })

    // The first review round's bug, now by construction: isolating a storey
    // with its window listed, then hiding the wall between them.
    // Break-it: read the user's rules only up to the NEAREST isolated node,
    // and the window, isolated itself, stays drawn.
    it('a hide between two isolated nodes wins', () => {
      const state = hide(isolate(emptyRules(), [2, 4]), [3])
      expect(drawn(state)).toEqual([2, 5])
      expect(isDrawn(state, [4, 3, 2, 1])).toBe(false)
    })

    it('a hide on the isolated node itself still counts', () => {
      expect(drawn(hide(isolate(emptyRules(), [3]), [3]))).toEqual([])
      expect(isDrawn(hide(isolate(emptyRules(), [3]), [3]), [4, 3])).toBe(false)
    })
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

    it('a member no isolated node covers is not drawn while isolating', () => {
      const state = isolate(emptyRules(), ['a/p'])
      const covered = coveredMembers(state, [{...part}])
      expect(covered).toEqual(new Map([[2, SHOW], [3, SHOW]]))
      expect(covered.has(1)).toBe(false)
    })

    // P2 of the review's round 4, in occurrence form: an assembly and a body
    // under its part isolated, then the part between them hidden.
    // Break-it: read rules no shallower than the DEEPEST isolated node, and
    // the body stays drawn.
    it('a hide between two isolated nodes wins, by depth', () => {
      const state = hide(isolate(emptyRules(), ['a', 'a/p#9']), ['a/p'])
      const covered = coveredMembers(state, [
        {key: 'a', depth: 2, members: [1, 2, 3]},
        {key: 'a/p#9', depth: 5, members: [3]},
        {key: 'a/p', depth: 4, members: [2, 3]},
      ])
      expect(covered).toEqual(new Map([[1, SHOW], [2, HIDE], [3, HIDE]]))
    })

    it('a rule shallower than the top-most isolated node does not reach in', () => {
      const state = isolate(hide(emptyRules(), ['a']), ['a/p'])
      const covered = coveredMembers(state, [assembly, {...part}])
      expect(covered).toEqual(new Map([[2, SHOW], [3, SHOW]]))
    })

    it('a show outside every isolated node draws nothing (J)', () => {
      let state = hide(emptyRules(), ['a'])
      state.rules.set('a/p', SHOW)
      state = isolate(state, ['b'])
      const covered = coveredMembers(state, [assembly, part, {key: 'b', depth: 2, members: [7]}])
      expect(covered).toEqual(new Map([[7, SHOW]]))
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

  // Break-it: let asDrawn keep the isolation when `isolationOff`, and the
  // off isolation still hides storey 6.
  it('with the isolation off, a hide made inside it still hides, and the rest is drawn', () => {
    const state = switchIsolation(both(), false)
    expect(drawn(state)).toEqual([1, 2, 5, 6, 7])
    expect(state.isolation).toEqual(new Set([2]))
  })

  // Break-it: let asDrawn keep the rules when `rulesOff`, and the wall
  // stays hidden.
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

  // Break-it: let asDrawn keep the rules when `rulesOff`, and the window
  // under the hidden wall stays hidden with the hides off.
  it('a hide between two isolated nodes hides with the hides on, and nothing with them off', () => {
    const state = hide(isolate(emptyRules(), [2, 4]), [3])
    expect(drawn(state)).toEqual([2, 5])
    expect(isDrawn(state, [4, 3, 2, 1])).toBe(false)
    const off = switchUserRules(state, false)
    expect(drawn(off)).toEqual([2, 3, 4, 5])
    expect(isDrawn(off, [4, 3, 2, 1])).toBe(true)
    expect(drawn(switchUserRules(off, true))).toEqual([2, 5])
  })

  // Break-it: let asDrawn keep the isolation when `isolationOff`, and only
  // the door is drawn.
  it('an isolation off draws a part shown under its hidden container, and back on leaves it out', () => {
    const state = isolate(show(hide(emptyRules(), [3]), [4], ancestorsOf), [6])
    expect(drawn(state)).toEqual([6, 7])
    const off = switchIsolation(state, false)
    expect(drawn(off)).toEqual([1, 2, 4, 5, 6, 7])
    expect(off.rules).toEqual(new Map([[3, HIDE], [4, SHOW]]))
    expect(drawn(switchIsolation(off, true))).toEqual([6, 7])
  })

  // Break-it: drop `!next.isolationOff` from show, and the door joins the
  // kept isolation, drawn once it is back on.
  it('Show on a row outside an isolation that is off shows it by the rules alone, the isolation left as it is', () => {
    const state = switchIsolation(isolate(hide(emptyRules(), [6]), [2]), false)
    const shown = show(state, [7], ancestorsOf)
    expect(shown.isolation).toEqual(new Set([2]))
    expect(shown.isolationOff).toBe(true)
    expect(shown.rules).toEqual(new Map([[6, HIDE], [7, SHOW]]))
    expect(drawn(shown)).toEqual([1, 2, 3, 4, 5, 7])
    expect(drawn(switchIsolation(shown, true))).toEqual([2, 3, 4, 5])
    // With the isolation on, the same Show joins it instead.
    expect(show(switchIsolation(state, true), [7], ancestorsOf).isolation).toEqual(new Set([2, 7]))
  })

  // Break-it: have dropStaleShows read the rules as drawn (asDrawn), and the
  // window's show goes while the hides are off.
  it('a switch off never makes a show stale', () => {
    const state = show(hide(emptyRules(), [3]), [4], ancestorsOf)
    for (const off of [switchUserRules(state, false), switchIsolation(isolate(state, [6]), false)]) {
      expect(dropStaleShows(off, ancestorsOf).rules).toEqual(new Map([[3, HIDE], [4, SHOW]]))
    }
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
