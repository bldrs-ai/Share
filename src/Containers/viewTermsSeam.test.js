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
 *   differs only by its inputs (`viewState`, `isSelectionUnpainted`).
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

  it('has no workspace or kept-session branch', () => {
    const body = bodyOf('applyViewTerms')
    expect(body.match(/workspace|backgroundSessions|sessionHost|isResume|isReturn|\.session\b/gi)).toBeNull()
  })
})
