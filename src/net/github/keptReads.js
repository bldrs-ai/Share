/**
 * The GitHub answers this page keeps: one per question, for the life of the
 * page. The owner's rule: once a model has been downloaded and its Notes and
 * Versions checked the first time, the page makes no further GitHub requests
 * for that model.
 *
 * A model's opens ask GitHub the same few things from several places: the
 * loader (Contents for the blob sha and download location; Commits for the
 * commit the OPFS entry is named by), useGithubLastModified (the same Commits
 * question), Versions (the file's history), Notes (the repository's issues,
 * and each issue's comments). Before this module each asked on its own, on
 * every open and on every re-render that changed an effect's dependency, so a
 * signed-out user switching between two models spent GitHub's 60-an-hour
 * anonymous budget in a few minutes. Conditional requests don't save it:
 * GitHub counts a 304 against the limit unless the request carries an
 * Authorization header.
 *
 * So the first ask of a question goes to GitHub, any ask while it is in
 * flight joins it, and every later ask is answered from here. A failure is
 * not an answer: it is dropped, so the next ask tries again (the rate-limit
 * gate in rateLimit.js is what keeps a retry from going into the limit).
 *
 * There is deliberately no freshness window and no polling. A branch can
 * move while the page is open, and a later version may re-check on a timer,
 * but the owner chose to keep every answer until reload for now. The only
 * things that refresh what is kept are the user's own writes, which forget
 * the family of answers they change ({@link forgetKeptReads}): a note or
 * comment written forgets the repository's issue reads, a commit forgets its
 * contents and commits reads. The Open dialog's repository browser is not
 * routed through here and always asks GitHub.
 *
 * Callers must not mutate what they get back: the same object is handed to
 * every asker.
 */


/** @type {Map<string, {repo: string, family: string, answer: Promise<any>}>} */
const kept = new Map()


/**
 * The key of one question. The access token is part of it because what
 * GitHub answers depends on who asks (a private repository is a 404 to a
 * signed-out caller), so an anonymous answer never serves a signed-in ask.
 * The token stays in this page's memory, as it already does in the store.
 *
 * @param {object} q
 * @param {string} q.owner
 * @param {string} q.repo
 * @param {string} q.route the REST route under the repository, e.g. 'commits'
 * @param {object} [q.args] the query or path args, without headers
 * @param {string} [q.accessToken]
 * @return {{key: string, repo: string, family: string}}
 */
export function keptReadKey({owner, repo, route, args = {}, accessToken = ''}) {
  // GitHub's owner and repository names are case-insensitive.
  const repoKey = `${String(owner).toLowerCase()}/${String(repo).toLowerCase()}`
  const argsKey = Object.keys(args).sort()
    .filter((name) => args[name] !== undefined && args[name] !== '')
    .map((name) => `${name}=${args[name]}`)
    .join('&')
  return {
    key: [accessToken, repoKey, route, argsKey].join('\u0000'),
    repo: repoKey,
    family: familyOf(route),
  }
}


/**
 * Answer a question from what this page keeps, or ask GitHub once.
 *
 * @param {{key: string, repo: string, family: string}} q from {@link keptReadKey}
 * @param {function(): Promise<any>} ask the request, run only on a miss
 * @return {Promise<any>}
 */
export function keptRead(q, ask) {
  const entry = kept.get(q.key)
  if (entry) {
    return entry.answer
  }
  const answer = ask().catch((error) => {
    // Only this attempt's own entry: a write may already have forgotten it,
    // and a later ask may have replaced it.
    if (kept.get(q.key)?.answer === answer) {
      kept.delete(q.key)
    }
    throw error
  })
  kept.set(q.key, {repo: q.repo, family: q.family, answer})
  return answer
}


/**
 * Keep an answer got outside {@link keptRead}: a re-ask that deliberately
 * bypassed what was kept (the loader's re-dereference when OPFS lost the
 * file) refreshes it.
 *
 * @param {{key: string, repo: string, family: string}} q from {@link keptReadKey}
 * @param {*} value
 */
export function keepAnswer(q, value) {
  kept.set(q.key, {repo: q.repo, family: q.family, answer: Promise.resolve(value)})
}


/**
 * Forget the kept answers a write to the repository may have changed, so the
 * next ask goes to GitHub. Every asker's (every token's) answers go.
 *
 * @param {string} owner
 * @param {string} repo
 * @param {Array<string>} routes routes whose family the write touches, e.g.
 *   ['issues/{issueNumber}/comments'] or ['contents', 'commits']
 */
export function forgetKeptReads(owner, repo, routes) {
  const repoKey = `${String(owner).toLowerCase()}/${String(repo).toLowerCase()}`
  const families = new Set(routes.map(familyOf))
  for (const [key, entry] of kept) {
    if (entry.repo === repoKey && families.has(entry.family)) {
      kept.delete(key)
    }
  }
}


/** Forget everything. For tests. */
export function forgetAllKeptReads() {
  kept.clear()
}


/**
 * @param {string} route
 * @return {string} the route's first segment: 'issues' for every issue and
 *   comment route, 'contents', 'commits'
 */
function familyOf(route) {
  return String(route).replace(/^\//, '').split(/[/?]/)[0]
}
