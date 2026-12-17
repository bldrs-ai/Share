import fs from 'fs'
import path from 'path'


/**
 * Static guard for CadView's one view-terms step (`applyViewTerms`; owner on
 * #2445, codex's round 3 there).
 *
 * A load's end and a return to a model kept in the background (open-t200
 * slice 3b, `resumeSession`) put the model's view terms up through the SAME
 * function: the URL's search query, element path, `#sel:`, `#d:` hides and
 * isolation, and `#cp:` planes, over what the state and the kept view state
 * hold. Twice a term reached only one of them: the round-2 link terms, and
 * round 3's cut planes and search query, each fixed on the resume side alone
 * until the owner asked for one step. So this holds:
 *
 * - both callers reach the step, and neither applies a term itself, so a term
 *   added to the step reaches both and one added beside it in either caller
 *   is flagged;
 * - the step applies every term it is named for;
 * - the step has no `workspace` or kept-session branch: a cold open of a
 *   shared link runs it as a return does (owner, on #1657), and a return
 *   differs only by its inputs (`viewState`, `isSelectionUnpainted`,
 *   `hasKeptModelState`).
 *
 * Comments are stripped first, so prose naming a function is not a call.
 */
const SOURCE = fs.readFileSync(path.join(__dirname, 'CadView.jsx'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1')

const SEARCH_DIR = path.join(__dirname, '../Components/Search')
const stripComments = (text) => text
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1')
// The search actions (#2645) and the connector that follows the URL's query.
const SEARCH_ACTIONS = stripComments(fs.readFileSync(path.join(SEARCH_DIR, 'searchActions.js'), 'utf8'))
const FOLLOW = stripComments(fs.readFileSync(path.join(SEARCH_DIR, 'useSearchQueryFollow.js'), 'utf8'))

// What the step applies, each called by name.
const TERM_APPLIERS = [
  'applySearchQuery',
  'selectElementBasedOnFilepath',
  'reapplySelectionToGeometry',
  'reapplyHiddenElements',
  'selectFromSelectionHash',
  'applyVisibilityHash',
  'applyCutPlaneTerms',
  'applyDisplayTerms',
]


/**
 * @param {string} name an inner function of CadView (two-space indent)
 * @return {string} its body, up to its closing brace at that indent
 */
function bodyOf(name) {
  const start = SOURCE.search(new RegExp(`\\n  (?:async )?function ${name}\\(`))
  expect([name, start]).not.toEqual([name, -1])
  const end = SOURCE.indexOf('\n  }\n', start)
  return SOURCE.slice(start, end)
}


/**
 * @param {string} name an exported function of searchActions.js
 * @return {string} its body, up to its closing brace at column 0
 */
function actionBody(name) {
  const start = SEARCH_ACTIONS.search(new RegExp(`\\nexport function ${name}\\(`))
  expect([name, start]).not.toEqual([name, -1])
  return SEARCH_ACTIONS.slice(start, SEARCH_ACTIONS.indexOf('\n}\n', start))
}


/**
 * @param {string} body
 * @param {string} name
 * @return {boolean} whether `body` calls `name`
 */
function calls(body, name) {
  return new RegExp(`\\b${name}\\(`).test(body)
}


describe('CadView: one view-terms step for a load and a return', () => {
  // Break-it: drop `applyViewTerms(...)` from either caller.
  it.each(['onViewerInternal', 'resumeSession'])('%s reaches applyViewTerms', (caller) => {
    expect(calls(bodyOf(caller), 'applyViewTerms')).toBe(true)
  })

  // Break-it: a per-feature patch on either side (round 3's search query
  // or cut planes applied in resumeSession).
  it.each(['onViewerInternal', 'resumeSession'])('%s applies no term itself', (caller) => {
    const body = bodyOf(caller)
    expect(TERM_APPLIERS.filter((name) => calls(body, name))).toEqual([])
  })

  it('applies every term', () => {
    const body = bodyOf('applyViewTerms')
    expect(TERM_APPLIERS.filter((name) => !calls(body, name))).toEqual([])
  })

  it('has no workspace or kept-session branch', () => {
    const body = bodyOf('applyViewTerms')
    expect(body.match(/workspace|backgroundSessions|sessionHost|isResume|isReturn|\.session\b/gi)).toBeNull()
  })
})


/**
 * A search's scope (`&in=`, #2519) is a term of the step's first one, the
 * query's: read where the query is read, in applySearchQuery, which a load
 * and a return reach through applyViewTerms (above) and a search within the
 * model through followSearchParams. Read anywhere else, a cold link, a load and
 * a return could select different things for the same URL.
 */
describe('CadView: a search\'s scope is read with its query', () => {
  // Break-it: drop readSearchTerms from applySearchQuery (the scope then
  // never applies; a link's recipient sees the whole model's matches).
  it('applySearchQuery reads it and selects through the one rule', () => {
    const body = actionBody('applySearchQuery')
    expect(calls(body, 'readSearchTerms')).toBe(true)
    // The rule's ids and, in an element's scope on a STEP tree, its hits'
    // occurrences (#2531: searchSelection, which searchSelectionIds wraps).
    expect(calls(body, 'searchSelection')).toBe(true)
  })

  // #2531, break-it: select the rule's ids alone, and a scoped search on a
  // STEP tree selects a reused part's twin outside the scope, which a cold
  // link, a load and a return then all show.
  it('hands the rule\'s occurrences to the funnel with its ids', () => {
    expect(actionBody('applySearchQuery')).toMatch(/selectItemsInScene\(resultIDs,[^)]*\{occurrenceRows\}\)/)
  })

  // Break-it: read the scope in resumeSession or onViewerInternal too.
  it('is read nowhere else in CadView', () => {
    expect(SEARCH_ACTIONS.match(/\breadSearchTerms\(/g)).toHaveLength(1)
    expect(SOURCE).not.toMatch(/\breadSearchTerms\b/)
    expect(SOURCE).not.toMatch(/\bSEARCH_SCOPE_PARAM\b/)
  })

  it('a search within the model reaches the same function', () => {
    expect(calls(actionBody('followSearchParams'), 'applySearchQuery')).toBe(true)
    expect(calls(FOLLOW, 'followSearchParams')).toBe(true)
  })

  // Break-it: the hook's call moved after `modelSwitch.record()`, or made a
  // child component (its effect then runs before CadView's: modelSwitch.js).
  it('the follow connector is a hook called inside CadView before the record', () => {
    const hook = SOURCE.indexOf('useSearchQueryFollow(')
    expect(hook).toBeGreaterThan(-1)
    expect(hook).toBeLessThan(SOURCE.lastIndexOf('useEffect(() => modelSwitch.record())'))
    expect(SOURCE).not.toMatch(/<UseSearchQueryFollow|<SearchQueryFollow/)
  })
})


/**
 * How a search matches (#2532: by prefix in the new shell, exact in the
 * old) is a named input of the same rule, decided by one predicate,
 * Shell/pathDropdownState.js#isPrefixSearch, that the path dropdown's list
 * and filtered tree ask too. Asked anywhere else, or not passed, a cold
 * link, a load, a return and the list could match one query differently.
 * The ids themselves (list = Enter = link, with and without a scope) are
 * pathDropdownState.test.js's "prefix match".
 */
describe('CadView: a search matches as the path dropdown lists', () => {
  const DROPDOWN = fs.readFileSync(path.join(__dirname, 'Shell', 'PathDropdown.jsx'), 'utf8')

  // Break-it: drop `isPrefix` from applySearchQuery's searchSelection call.
  it('applySearchQuery passes isPrefixSearch\'s answer to the one rule', () => {
    const body = actionBody('applySearchQuery')
    expect(body).toMatch(/searchSelection\(\{[^}]*\bisPrefix: isPrefixSearch\(/)
  })

  it('is asked nowhere else in CadView', () => {
    expect(SEARCH_ACTIONS.match(/\bisPrefixSearch\(/g)).toHaveLength(1)
    expect(SOURCE).not.toMatch(/\bisPrefixSearch\b/)
  })

  // Break-it: make the list's searchHits call exact again.
  it('the path dropdown\'s list asks the same predicate', () => {
    expect(DROPDOWN).toMatch(/const isPrefix = isPrefixSearch\(\)/)
    expect(DROPDOWN).toMatch(/searchHits\(\{[^}]*\bisPrefix\b[^}]*\}\)/)
  })
})


/**
 * The other half of the step (store/modelSwitch.js, "Effects across a model
 * switch"; codex on #2445, rounds 4 and 5): CadView's effects that react to
 * the URL act only on a change within the model, so on a switch the step
 * alone decides what the incoming model shows. Without the check, the
 * `[searchParams]` effect, running in the commit the URL became the next
 * model's with the left model still shown, cleared the left model's
 * selection as it was left when the next URL had no query.
 */
describe('CadView: URL effects leave a switch to the step', () => {
  /**
   * @param {string} deps an effect's dependency list as written
   * @return {string} the effect's body, from its `useEffect(` to its deps
   */
  function effectOn(deps) {
    const end = SOURCE.indexOf(`}, ${deps})`)
    expect([deps, end]).not.toEqual([deps, -1])
    const start = SOURCE.lastIndexOf('useEffect(', end)
    return SOURCE.slice(start, end)
  }

  // Break-it: the record moved above an effect that checks, which then
  // compares against its own commit and never sees the switch.
  it('records where each commit ends in its last effect', () => {
    const record = SOURCE.lastIndexOf('useEffect(() => modelSwitch.record())')
    expect(record).toBeGreaterThan(-1)
    expect(SOURCE.indexOf('useEffect(', record + 1)).toBe(-1)
  })

  // Break-it: the check dropped from either effect.
  it('the [location, model, rootElement] effect returns first on a switch', () => {
    expect(effectOn('[location, model, rootElement]'))
      .toMatch(/^useEffect\(\(\) => \{\s*if \(modelSwitch\.isSwitch\(\)\) \{/)
  })

  // Break-it: the check dropped from the connector's effect, or from the
  // rule it asks (searchActions.test.js holds the rule's answers).
  it('the search follow asks the switch before anything, and the rule answers it first', () => {
    expect(FOLLOW).toMatch(/useEffect\(\(\) => \{\s*const isSwitch = modelSwitch\.isSwitch\(\)/)
    expect(actionBody('isSearchFollowed')).toMatch(/\)\s*\{\s*if \(isSwitch\) \{\s*return false/)
  })

  // Break-it: the bind's camera apply removed (codex on #2445, round 6).
  // CameraControl applies a `#c:` only within a model, so the step applies a
  // link's as the root is bound, after the left model's leave.
  it('applies a link\'s camera as the root is bound', () => {
    expect(bodyOf('bindRoot')).toMatch(/if \(isCameraPinnedByLink\(\)\) \{\s*onCameraLocation\(window\.location,/)
  })
})


/**
 * The camera's half of the step decides, for the run's end, whether the
 * model's camera is taken (a kept pose put back) or is to be framed: as the
 * root is shown, for every way it is (a load's run, a rejoin, a resume). It
 * was decided on two paths of their own: the rejoin's (the owner's preview
 * test of #2448, bug 1) and a load's return from rest.
 */
describe('CadView: the kept camera is decided where the root is bound', () => {
  // Break-it: the decision dropped from bindRoot.
  it('bindRoot decides it from the view state it shows the root with', () => {
    expect(bodyOf('bindRoot')).toMatch(/isCameraTakenDuringLoadRef\.current = Boolean\(viewState\?\.camera\)/)
  })

  // Break-it: the decision made again on one path.
  it.each(['onViewerInternal', 'rejoinSession', 'resumeSession'])('%s leaves it to bindRoot', (caller) => {
    expect(bodyOf(caller)).not.toMatch(/isCameraTakenDuringLoadRef\.current =/)
  })

  // Break-it: the run's watch starting from false again, over the decision.
  it('the run\'s camera watch only ever marks it taken', () => {
    expect(bodyOf('watchCameraTakenDuringLoad')).not.toMatch(/isCameraTakenDuringLoadRef\.current = (?!true\b)/)
  })
})


/**
 * A return from rest (slice 3b-ii) reloads into a root attached empty, so the
 * step puts back what the attach puts on a filled root, through the attach's
 * own code: the kept hides and isolation, and the kept cut planes (codex on
 * #2448, rounds 1 and 2: each was missed, the model came back whole or
 * uncut).
 */
describe('CadView: a return from rest gets the attach\'s kept view', () => {
  // Break-it: either restore dropped from the step's kept-state term.
  it.each(['restoreKeptVisibility', 'restorePlanes'])('putKeptStateOnModel calls %s', (name) => {
    expect(calls(bodyOf('putKeptStateOnModel'), name)).toBe(true)
  })
})


/**
 * `#d:`'s model axes (colour, shading, residency, while moving, volume, and
 * the grid, whose term flipped to `grid=1` with its default in #2535) are a
 * term of the step like any other (#2613): `applyDisplayTerms`
 * (Residency/displayActions.js), which applyViewTerms calls (the TERM_APPLIERS
 * above hold that it does, for a load and a return alike). Until #2613 they
 * were the step's named exception, read by ResidencyControl's effect as the
 * store's model changed, so a link's display needed the Display menu
 * mounted. Read anywhere else, one path could show a display another
 * doesn't, or a shell without the menu mounted could show none
 * (session/display/modelDisplay.test.js, "a load and a return give the same
 * display", holds the other half: what the session builds from the read).
 */
describe('CadView: #d:\'s model axes are read by the step\'s display term alone', () => {
  const RESIDENCY_DIR = path.join(__dirname, '../Components/Residency')
  const ACTIONS = fs.readFileSync(path.join(RESIDENCY_DIR, 'displayActions.js'), 'utf8')

  // Break-it: call readModelDisplayHash from resumeSession (a resume-only
  // patch), or anywhere else in CadView.
  it('CadView never reads them itself', () => {
    expect(SOURCE).not.toMatch(/\breadModelDisplayHash\(/)
  })

  // Break-it: read them again in ResidencyControl, or in any other module
  // of the Display menu.
  it('one function reads them: displayActions.js#applyDisplayTerms', () => {
    const readers = fs.readdirSync(RESIDENCY_DIR)
      .filter((name) => /\.jsx?$/.test(name) && !/\.test\./.test(name) && name !== 'displayHash.js')
      .filter((name) => /\breadModelDisplayHash\(/.test(
        fs.readFileSync(path.join(RESIDENCY_DIR, name), 'utf8')))
    expect(readers).toEqual(['displayActions.js'])
    const at = ACTIONS.indexOf('readModelDisplayHash(location)')
    expect(ACTIONS.lastIndexOf('export function ', at)).toBe(ACTIONS.indexOf('export function applyDisplayTerms('))
    expect(ACTIONS.match(/\breadModelDisplayHash\(/g)).toHaveLength(1)
  })
})
