import {mkdtempSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {ISSUE_TITLE, LABEL, OWNER, failureText, readRun, remind} from './remindBroken.mjs'


/* eslint-disable no-magic-numbers */
const REPO = 'bldrs-ai/Share'
const RUN = 'https://github.com/bldrs-ai/Share/actions/runs/1'
const NOW = new Date('2026-12-01T10:41:00Z')
const FAILED_RESULTS = JSON.stringify({
  counts: {passed: 19, failed: 2, skipped: 37},
  failures: [
    {project: 'chromium', title: 'Components/Share/exportPro.live.spec.ts › Live smoke: Pro › step 5b'},
    {project: 'mobile-pixel', title: 'Components/Share/exportPro.live.spec.ts › Live smoke: Pro › step 10'},
  ],
})


/**
 * A `gh` stand-in: answers the open-issue search with `openIssues`, records
 * every call.
 *
 * @param {Array<object>} openIssues
 * @return {{gh: Function, calls: Array<{args: Array<string>, body: ?object}>}}
 */
function mockGh(openIssues) {
  const calls = []
  const gh = (args, body = null) => {
    calls.push({args, body})
    if (args.length === 2 && args[1].startsWith(`repos/${REPO}/issues?labels=${LABEL}`)) {
      return Promise.resolve(JSON.stringify(openIssues))
    }
    return Promise.resolve('{}')
  }
  return {gh, calls}
}

const env = (extra) => ({GITHUB_REPOSITORY: REPO, RUN_URL: RUN, SETUP_OUTCOME: 'success', ...extra})
const writes = (calls) => calls.filter(({args}) => args.includes('-X'))
const quiet = () => {}


describe('live-smoke/remindBroken', () => {
  it('opens one assigned, labelled issue on a failing run when none is open', async () => {
    const {gh, calls} = mockGh([])
    expect(await remind(env({SMOKE_OUTCOME: 'failure', RESULTS_JSON: FAILED_RESULTS}), {gh, log: quiet, now: NOW}))
      .toBe('opened')
    const opened = writes(calls).find(({args}) => args.at(-1) === `repos/${REPO}/issues`)
    expect(opened.body).toMatchObject({title: ISSUE_TITLE, labels: [LABEL], assignees: [OWNER]})
    expect(opened.body.body).toContain(RUN)
    expect(opened.body.body).toContain('- **chromium**\n  - Components/Share/exportPro.live.spec.ts › Live smoke: Pro › step 5b')
    expect(opened.body.body).toContain('- **mobile-pixel**')
    expect(opened.body.body).not.toContain('runner infrastructure')
    // The owner is notified by assignment, never by an @ mention.
    expect(opened.body.body).not.toContain('@')
  })

  it('comments on the open issue instead of opening another', async () => {
    const {gh, calls} = mockGh([{number: 42}])
    expect(await remind(env({SMOKE_OUTCOME: 'failure', RESULTS_JSON: FAILED_RESULTS}), {gh, log: quiet, now: NOW}))
      .toBe('commented')
    expect(writes(calls).map(({args}) => args.at(-1))).toEqual([`repos/${REPO}/issues/42/comments`])
    expect(writes(calls)[0].body.body).toContain('2026-12-01')
  })

  it('ignores pull requests the label search returns, and uses the oldest open issue', async () => {
    const {gh, calls} = mockGh([{number: 50}, {number: 7, pull_request: {}}, {number: 43}])
    await remind(env({SMOKE_OUTCOME: 'failure', RESULTS_JSON: FAILED_RESULTS}), {gh, log: quiet, now: NOW})
    expect(writes(calls).map(({args}) => args.at(-1))).toEqual([`repos/${REPO}/issues/43/comments`])
  })

  it('comments green and closes as completed when a run passes', async () => {
    const {gh, calls} = mockGh([{number: 42}])
    expect(await remind(env({SMOKE_OUTCOME: 'success', RESULTS_JSON: '{"counts":{},"failures":[]}'}),
      {gh, log: quiet, now: NOW})).toBe('closed')
    const [comment, close] = writes(calls)
    expect(comment.body.body).toContain(RUN)
    expect(close.args).toEqual(['api', '-X', 'PATCH', `repos/${REPO}/issues/42`])
    expect(close.body).toEqual({state: 'closed', state_reason: 'completed'})
  })

  it('writes nothing when a run passes and nothing is open', async () => {
    const {gh, calls} = mockGh([])
    expect(await remind(env({SMOKE_OUTCOME: 'success'}), {gh, log: quiet, now: NOW})).toBe('none')
    expect(writes(calls)).toEqual([])
  })

  it('reports a run that broke before any test as infrastructure, not the app', async () => {
    const {gh, calls} = mockGh([{number: 42}])
    await remind(env({SETUP_OUTCOME: 'failure', SMOKE_OUTCOME: 'skipped', RESULTS_JSON: ''}), {gh, log: quiet, now: NOW})
    expect(writes(calls)[0].body.body).toContain('runner infrastructure, not the app')
    // A failed setup is not green, even with the smoke step's outcome unset.
    expect(readRun(env({SETUP_OUTCOME: 'failure', SMOKE_OUTCOME: ''})).isGreen).toBe(false)
  })

  it('writes nothing in a dry run, but still reads', async () => {
    const {gh, calls} = mockGh([])
    const logged = []
    expect(await remind(env({SMOKE_OUTCOME: 'failure', RESULTS_JSON: FAILED_RESULTS}),
      {gh, isDryRun: true, log: (line) => logged.push(line), now: NOW})).toBe('opened')
    expect(writes(calls)).toEqual([])
    expect(logged.join('\n')).toContain('[dry run] would open the reminder issue')
  })

  it('lists names only, bounded, from a well-formed results file', () => {
    const results = JSON.stringify({failures: [{project: 'chromium', title: 'x'.repeat(1000)}, {project: 1}, null]})
    const run = readRun(env({SMOKE_OUTCOME: 'failure', RESULTS_JSON: results}))
    expect(run.failures).toEqual([{project: 'chromium', title: 'x'.repeat(300)}])
    expect(failureText(run, '2026-12-01')).not.toContain('x'.repeat(301))
  })

  // The workflow hands the results over as a file: GitHub's masker dropped
  // every job output carrying them (the accounts secret's `}` line is a mask,
  // and so is its base64 form `fQ==`). A payload whose length is 1 mod 3 is
  // the one whose base64 ends in `fQ==`.
  it('reads the results file, so a failing day names its tests instead of blaming the runner', () => {
    const padded = (n) => JSON.stringify({counts: {passed: 1, failed: 1, skipped: 0},
      failures: [{project: 'chromium', title: `t${'x'.repeat(n)}`}]})
    const text = [0, 1, 2].map(padded).find((t) => Buffer.byteLength(t) % 3 === 1)
    // The shape the masker hid: as base64, this payload ends in a masked value.
    expect(Buffer.from(text).toString('base64').endsWith('fQ==')).toBe(true)
    const dir = mkdtempSync(join(tmpdir(), 'remind-'))
    const file = join(dir, 'live-smoke-results.json')
    writeFileSync(file, text)
    const run = readRun(env({SMOKE_OUTCOME: 'failure', RESULTS_FILE: file}))
    expect(run.failures.length).toBeGreaterThan(0)
    expect(run.isInfra).toBe(false)
    expect(failureText(run, '2026-12-01')).not.toContain('runner infrastructure')
    // A missing file (the smoke never wrote one) reads as no results.
    expect(readRun(env({SMOKE_OUTCOME: 'failure', RESULTS_FILE: join(dir, 'absent.json')})).isInfra).toBe(true)
  })

  it('says when the runner\'s own probes of the target failed, and stays quiet when none did', () => {
    const failing = readRun(env({SMOKE_OUTCOME: 'failure', RESULTS_JSON: FAILED_RESULTS, NETWORK_WATCH: '6 468'}))
    expect(failureText(failing, '2026-12-01')).toContain('6 of the runner\'s own 468 probes')
    const clean = readRun(env({SMOKE_OUTCOME: 'failure', RESULTS_JSON: FAILED_RESULTS, NETWORK_WATCH: '0 340'}))
    expect(failureText(clean, '2026-12-01')).not.toContain('dropping connections')
    expect(readRun(env({NETWORK_WATCH: '{"x":1}'})).network).toBeNull()
  })

  it('refuses a malformed repository name before any call', async () => {
    const {gh, calls} = mockGh([])
    await expect(remind({GITHUB_REPOSITORY: 'a/b; rm -rf'}, {gh, log: quiet})).rejects.toThrow('owner/name')
    expect(calls).toEqual([])
  })
})
