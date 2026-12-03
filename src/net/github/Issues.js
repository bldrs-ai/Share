import {assertDefined} from '../../utils/assert'
import {getGitHub, postGitHub, patchGitHub} from './Http'
import {keptRead, keptReadKey} from './keptReads'


/**
 * @param {object} repository
 * @param {object} payload issue payload shall contain title and body
 * @param {string} accessToken Github API OAuth access token
 * @return {object} response from GH
 */
export async function createIssue(repository, payload, accessToken = '') {
  assertDefined(...arguments)
  return await postGitHub(repository, 'issues', payload, accessToken)
}


/**
 * @param {object} repository
 * @param {number} issueNumber
 * @param {string} [accessToken]
 * @return {object} responce from GH with the closed issue object
 */
export async function closeIssue(repository, issueNumber, accessToken = '') {
  assertDefined(...arguments)
  const args = {
    issueNumber,
    state: 'closed',
  }
  return await patchGitHub(repository, `issues/{issueNumber}`, args, accessToken)
}


/**
 * @param {object} repository
 * @param {number} issueNumber
 * @param {string} [accessToken]
 * @return {object} response from GH sinle issue
 */
export async function getIssue(repository, issueNumber, accessToken = '') {
  assertDefined(...arguments)
  return await getGitHub(repository, 'issues/{issueNumber}', {issueNumber}, accessToken)
}


/**
 * @param {object} repository
 * @param {string} [accessToken]
 * @return {Array} Array of issues response from GH
 */
export function getIssues(repository, accessToken = '') {
  assertDefined(...arguments)
  // Kept for the page (keptReads.js): NotesControl re-asks on every model,
  // drawer toggle and note selection. A note written through Http.js forgets it.
  const q = keptReadKey({owner: repository.orgName, repo: repository.name, route: 'issues', accessToken})
  return keptRead(q, async () => (await getGitHub(repository, 'issues', {}, accessToken)).data)
}


/**
 * The comments should have the following structure:
 *
 * @param {object} repository
 * @param {number} issueNumber
 * @param {string} [accessToken]
 * @return {Array}
 */
export function getIssueComments(repository, issueNumber, accessToken = '') {
  assertDefined(...arguments)
  // Kept for the page, like getIssues: Notes re-asks each time a note is
  // selected again. A comment written through Http.js forgets it.
  const route = 'issues/{issueNumber}/comments'
  const q = keptReadKey({owner: repository.orgName, repo: repository.name, route, args: {issueNumber}, accessToken})
  return keptRead(q, async () => (await getGitHub(repository, route, {issueNumber}, accessToken)).data)
}


/**
 * @param {object} repository
 * @param {number} issueNumber
 * @param {string} title Issue/Note title
 * @param {string} body Issue/Note body
 * @param {string} accessToken
 * @return {object} response from GH
 */
export async function updateIssue(repository, issueNumber, title, body, accessToken) {
  assertDefined(...arguments)
  const args = {
    issue_number: issueNumber,
    body,
    title,
  }
  return await patchGitHub(repository, `issues/${issueNumber}`, args, accessToken)
}
