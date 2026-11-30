#!/usr/bin/env node
/**
 * The scheduled live smoke's reminder while production is broken
 * (design/new/live-browser-smoke.md §"Scheduled runs").
 *
 * Run by `live-smoke.yml`'s `remind` job after the daily scheduled smoke of
 * https://bldrs.ai:
 *  - the run failed, and no issue labelled `live-smoke-broken` is open →
 *    open one, assigned to the repository owner so GitHub notifies them,
 *    with this run's failures;
 *  - it failed and one is open → comment on it. One run a day, so one
 *    comment per failing day: the reminder IS the daily run;
 *  - it passed and one is open → comment with the green run and close it
 *    as completed;
 *  - it passed and none is open → nothing.
 *
 * A failure before any test ran (the browser install's apt 403 from
 * packages.microsoft.com, say) is still reported, but says plainly that it
 * is the runner's, not the app's.
 *
 * What it writes is names only: the run link, and each failed test as its
 * Playwright project and title (liveReporter.js writes those). Never an
 * error message, which can carry a URL or a private model's name, and never
 * an account. The assignee is set as a field, not as an `@` mention.
 *
 * Every GitHub call goes through `gh api` (the runner's preinstalled CLI,
 * with the job's GITHUB_TOKEN), injected as `gh` so the tests drive it
 * against a mock.
 *
 * Usage: node tools/live-smoke/remindBroken.mjs [--dry-run]
 * Env: GITHUB_REPOSITORY, RUN_URL, SMOKE_OUTCOME (the smoke step's outcome:
 * success | failure | cancelled | skipped | ''), SETUP_OUTCOME (the worst
 * outcome of the steps before it), RESULTS_JSON (liveReporter.js's file
 * contents, or ''; RESULTS_B64, the same base64-encoded, wins when set), TARGET_URL,
 * NETWORK_WATCH (netWatch.sh's "<failed> <total>" for the target, or '').
 */
import {execFile} from 'node:child_process'


export const LABEL = 'live-smoke-broken'
/** From the repository's commit history: the owner, who should hear of it. */
export const OWNER = 'pablo-mayrgundter'
export const ISSUE_TITLE = 'Live smoke failing on production'
const LABEL_COLOR = 'b60205'
const SIGNATURE = '_Posted by the scheduled `live-smoke` workflow._'
// A title is a test's name; it is bounded so a reporter fault can't fill a
// comment with junk.
const TITLE_MAX = 300
const FAILURES_MAX = 60
const MAX_GH_OUTPUT_BYTES = 16777216 // 16 MiB
const DATE_LENGTH = 'YYYY-MM-DD'.length


/**
 * @typedef {object} RunReport
 * @property {boolean} isGreen the setup and the smoke both succeeded
 * @property {boolean} isInfra failed, but no test did: the runner's fault
 * @property {Array<{project: string, title: string}>} failures failed tests, by name
 * @property {?object} counts passed / failed / skipped, when the reporter wrote them
 * @property {?{failed: number, total: number}} network the network watch's probes of the target
 * @property {string} runUrl this run's page
 * @property {string} target the origin smoked
 */


/**
 * What the run says about itself.
 *
 * @param {Record<string, string|undefined>} env
 * @return {RunReport}
 */
export function readRun(env) {
  let results = null
  try {
    // Base64 from the workflow: GitHub drops a job output that contains any
    // masked value, and LIVE_SMOKE_ACCOUNTS is a multi-line JSON secret, which
    // GitHub masks LINE BY LINE — so its lone `{` and `}` lines are masks, and
    // every results JSON was dropped ("Skip output 'results' since it may
    // contain secret", every run through 46503462580). The reminder then saw
    // no failures and called each failing day runner infrastructure.
    const text = env.RESULTS_B64 ? Buffer.from(env.RESULTS_B64, 'base64').toString('utf8') : env.RESULTS_JSON
    results = text ? JSON.parse(text) : null
  } catch {
    results = null
  }
  const failures = Array.isArray(results?.failures) ?
    results.failures.filter((f) => f && typeof f.project === 'string' && typeof f.title === 'string')
      .map((f) => ({project: f.project.slice(0, TITLE_MAX), title: f.title.slice(0, TITLE_MAX)})) :
    []
  const smoke = env.SMOKE_OUTCOME || ''
  const isGreen = smoke === 'success' && (env.SETUP_OUTCOME || 'success') === 'success'
  // Infra: the run never got to the tests, or the tests' step failed with no
  // test failing (a crash of the runner, not of a spec).
  const isInfra = !isGreen && (smoke !== 'failure' || failures.length === 0)
  return {isGreen, isInfra, failures, counts: results?.counts ?? null, network: readNetworkWatch(env.NETWORK_WATCH),
    runUrl: env.RUN_URL || '(run link unavailable)', target: env.TARGET_URL || 'https://bldrs.ai'}
}


/**
 * The network watch's tally for the target (netWatch.sh): how many of the
 * runner's own probes of the target failed to get an answer.
 *
 * @param {string|undefined} value "<failed> <total>", as the workflow writes it
 * @return {?{failed: number, total: number}} null when absent or malformed
 */
export function readNetworkWatch(value) {
  const match = /^(\d+) (\d+)$/.exec((value ?? '').trim())
  return match ? {failed: Number(match[1]), total: Number(match[2])} : null
}


/**
 * The text of a failing day's report.
 *
 * @param {RunReport} run
 * @param {string} date YYYY-MM-DD
 * @return {string}
 */
export function failureText(run, date) {
  const lines = [`**${date}: the scheduled live smoke of ${run.target} failed.** Run: ${run.runUrl}`, '']
  if (run.isInfra) {
    lines.push('This looks like **runner infrastructure, not the app**: no test failed, so the run broke before ' +
      'or around the tests (e.g. the browser install, or the runner itself). See the run\'s log. If tomorrow\'s ' +
      'run is green, nothing needs doing.', '')
  }
  if (run.network !== null && run.network.failed > 0) {
    lines.push(`**The runner's network to ${run.target} was dropping connections during this run:** ` +
      `${run.network.failed} of the runner's own ${run.network.total} probes of it got no answer (netWatch.sh). ` +
      'A failure below whose message lists requests "open … no response headers" is most likely that, ' +
      'not the app; a green run tomorrow from a healthier runner would confirm it.', '')
  }
  if (run.counts) {
    lines.push(`${run.counts.passed ?? 0} passed, ${run.counts.failed ?? 0} failed, ${run.counts.skipped ?? 0} skipped.`, '')
  }
  if (run.failures.length > 0) {
    lines.push('Failed, by project:', '')
    const byProject = new Map()
    for (const {project, title} of run.failures) {
      byProject.set(project, [...(byProject.get(project) ?? []), title])
    }
    let listed = 0
    for (const [project, titles] of byProject) {
      lines.push(`- **${project}**`)
      for (const title of titles) {
        if (listed++ < FAILURES_MAX) {
          lines.push(`  - ${title}`)
        }
      }
    }
    if (listed > FAILURES_MAX) {
      lines.push(`- … and ${listed - FAILURES_MAX} more; see the run.`)
    }
    lines.push('')
  }
  lines.push(SIGNATURE)
  return lines.join('\n')
}


/**
 * The issue's opening text: what this issue is and how to silence it, then
 * the first day's report.
 *
 * @param {RunReport} run
 * @param {string} date
 * @return {string}
 */
export function issueBody(run, date) {
  return [
    'The daily scheduled live smoke (`.github/workflows/live-smoke.yml`) is failing against production. ' +
      'Each failing day adds a comment here; the first green run comments and closes this issue.',
    '',
    'To silence it: fix what failed, or close this issue (a later failing run opens a new one), or disable the ' +
      'schedule (Actions → live-smoke → Disable workflow). Details: `design/new/live-browser-smoke.md` ' +
      '§"Scheduled runs".',
    '',
    '---',
    '',
    failureText(run, date),
  ].join('\n')
}


/**
 * @param {string} line printed to stdout
 */
function writeLine(line) {
  process.stdout.write(`${line}\n`)
}


/**
 * Run `gh` with arguments and optional JSON stdin; resolve its stdout.
 *
 * @param {Array<string>} args
 * @param {?object} [body] sent as the request body (`--input -`)
 * @return {Promise<string>}
 */
export function ghCli(args, body = null) {
  return new Promise((resolve, reject) => {
    const child = execFile('gh', body === null ? args : [...args, '--input', '-'], {maxBuffer: MAX_GH_OUTPUT_BYTES},
      (err, stdout, stderr) => (err ? reject(new Error(`gh ${args.slice(0, 3).join(' ')} failed: ${stderr || err.message}`)) :
        resolve(stdout)))
    if (body !== null) {
      child.stdin.end(JSON.stringify(body))
    }
  })
}


/**
 * Open, comment on or close the reminder issue for this run.
 *
 * @param {Record<string, string|undefined>} env
 * @param {object} deps
 * @param {Function} deps.gh `(args, body?) => Promise<string>`, as ghCli
 * @param {boolean} [deps.isDryRun] print what would be written, write nothing
 * @param {Function} [deps.log]
 * @param {Date} [deps.now]
 * @return {Promise<string>} what was done: opened | commented | closed | none
 */
export async function remind(env, {gh, isDryRun = false, log = writeLine, now = new Date()}) {
  const repo = env.GITHUB_REPOSITORY
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new Error('GITHUB_REPOSITORY is not owner/name')
  }
  const run = readRun(env)
  const date = now.toISOString().slice(0, DATE_LENGTH)
  const write = (description, args, body) => {
    if (isDryRun) {
      log(`[dry run] would ${description}:\n${JSON.stringify(body, null, 2)}`)
      return Promise.resolve('{}')
    }
    log(description)
    return gh(args, body)
  }

  const open = JSON.parse(await gh(['api', `repos/${repo}/issues?labels=${LABEL}&state=open&per_page=10`]))
    .filter((issue) => !issue.pull_request)
    .sort((a, b) => a.number - b.number)
  const issue = open[0] ?? null

  if (run.isGreen) {
    if (issue === null) {
      log('Green, and no reminder issue is open: nothing to do.')
      return 'none'
    }
    await write(`comment on #${issue.number} that it is green`, ['api', '-X', 'POST',
      `repos/${repo}/issues/${issue.number}/comments`],
    {body: `**${date}: green again.** Run: ${run.runUrl}\n\nClosing.\n\n${SIGNATURE}`})
    await write(`close #${issue.number} as completed`, ['api', '-X', 'PATCH', `repos/${repo}/issues/${issue.number}`],
      {state: 'closed', state_reason: 'completed'})
    return 'closed'
  }

  if (issue !== null) {
    await write(`comment on #${issue.number}`, ['api', '-X', 'POST', `repos/${repo}/issues/${issue.number}/comments`],
      {body: failureText(run, date)})
    return 'commented'
  }
  // The label first, so the issue carries it whatever GitHub does with an
  // unknown label on create. A 422 is "already exists".
  try {
    await write(`ensure the ${LABEL} label`, ['api', '-X', 'POST', `repos/${repo}/labels`],
      {name: LABEL, color: LABEL_COLOR, description: 'The scheduled live smoke of production is failing'})
  } catch (err) {
    if (!/422|already_exists/.test(err.message)) {
      throw err
    }
  }
  await write('open the reminder issue', ['api', '-X', 'POST', `repos/${repo}/issues`],
    {title: ISSUE_TITLE, body: issueBody(run, date), labels: [LABEL], assignees: [OWNER]})
  return 'opened'
}


const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href
if (isMain) {
  remind(process.env, {gh: ghCli, isDryRun: process.argv.includes('--dry-run')})
    .then((done) => writeLine(`remindBroken: ${done}`))
    .catch((err) => {
      process.stderr.write(`remindBroken: ${err.message}\n`)
      process.exit(1)
    })
}
