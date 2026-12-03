import {assertDefined} from '../../utils/assert'
import {getGitHub} from './Http'
import {keptRead, keptReadKey} from './keptReads'


/**
 * A file's commits, newest first: Versions' timeline, and with a `ref` the
 * commit the loader names the OPFS entry by and the last-modified date of the
 * recents list. Asked once per page per (file, ref, token) and kept
 * (keptReads.js); a commit through Files.js#commitFile forgets it.
 *
 * @param {object} repository
 * @param {string} filepath
 * @param {string} [accessToken]
 * @param {string} [ref] the branch, tag or commit to list from; the
 *   repository's default branch when omitted
 * @return {Promise<Array>}
 */
export function getCommitsForFile(repository, filepath, accessToken = '', ref = '') {
  assertDefined(repository, filepath, accessToken)
  // Callers spell the path with and without a leading slash; GitHub reads
  // them alike, and one spelling makes them one question.
  const path = filepath.replace(/^\/+/, '')
  const args = ref ? {path, sha: ref} : {path}
  const q = keptReadKey({owner: repository.orgName, repo: repository.name, route: 'commits', args, accessToken})
  return keptRead(q, async () => (await getGitHub(repository, 'commits', {...args}, accessToken)).data)
}


/**
 * The latest commit that touched a file on a ref: the one question the loader
 * (OPFS entry name) and useGithubLastModified (the recents list) both ask, so
 * it is one request.
 *
 * @param {object} repository
 * @param {string} filepath
 * @param {string} ref
 * @param {string} [accessToken]
 * @return {Promise<{hash: string, date: number}|null>} null when the file has
 *   no commits on the ref
 */
export async function getLatestCommitForFile(repository, filepath, ref, accessToken = '') {
  assertDefined(repository, filepath, ref, accessToken)
  const commits = await getCommitsForFile(repository, filepath, accessToken, ref)
  if (!Array.isArray(commits) || commits.length === 0) {
    return null
  }
  const [latest] = commits
  return {hash: latest.sha, date: new Date(latest.commit.author.date).getTime()}
}
