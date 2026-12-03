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
 *   differs only by its inputs (`viewState`, `isModelNew`,
 *   `isSelectionUnpainted`).
 *
 * A return to a model at rest (slice 3b-ii, `ReturnKind.RELOAD`) is a load,
 * a run of `onViewerInternal`, so it reaches the step as a load does, with
 * its kept view state: its kept selection, hides, display overrides and
 * planes go back through the step, under the URL's terms, not beside it.
 *
 * Comments are stripped first, so prose naming a function is not a call.
 */
const SOURCE = fs.readFileSync(path.join(__dirname, 'CadView.jsx'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1')

// What the step applies, each called by name.
const TERM_APPLIERS = [
  'applySearchQuery',
  'selectElementBasedOnFilepath',
  'reapplySelectionToGeometry',
  'reapplyHiddenElements',
  'selectFromSelectionHash',
  'applyVisibilityHash',
  'applyCutPlaneTerms',
  // The state's display overrides, on a model the run built (a return from
  // rest's kept ones; slice 3b-ii first put them back beside the step).
  'applyDisplayOverrides',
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

  // Break-it: the load's end calls the step without the kept view state, so
  // a return from rest loses its planes, and its selection goes back by
  // exact instance ids the cache hit numbered otherwise.
  it('gives a return from rest its kept view state', () => {
    const body = bodyOf('onViewerInternal')
    expect(body).toMatch(/const keptViewState = isReturn \? job\.session\.viewState : null/)
    expect(body).toMatch(/applyViewTerms\(job, \{\s*viewState: keptViewState,/)
  })

  it('has no workspace or kept-session branch', () => {
    const body = bodyOf('applyViewTerms')
    expect(body.match(/workspace|backgroundSessions|sessionHost|isResume|isReturn|\.session\b/gi)).toBeNull()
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
  it.each(['[searchParams]', '[location, model, rootElement]'])('the %s effect returns first on a switch', (deps) => {
    expect(effectOn(deps)).toMatch(/^useEffect\(\(\) => \{\s*if \(modelSwitch\.isSwitch\(\)\) \{/)
  })

  // Break-it: the bind's camera apply removed (codex on #2445, round 6).
  // CameraControl applies a `#c:` only within a model, so the step applies a
  // link's as the root is bound, after the left model's leave.
  it('applies a link\'s camera as the root is bound', () => {
    expect(bodyOf('bindRoot')).toMatch(/if \(isCameraPinnedByLink\(\)\) \{\s*onCameraLocation\(window\.location,/)
  })
})
