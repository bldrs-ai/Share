import {useEffect} from 'react'
import {getLatestCommitForFile} from '../net/github/Commits'
import useStore from '../store/useStore'
import {navigateBaseOnModelPath} from '../utils/location'
import {updateRecentFileLastModified} from './persistence'


/**
 * Back-fills the lastModifiedUtc of a GitHub recent file entry from the
 * latest commit date on the route's branch. The effect re-runs whenever the
 * route's objects change identity, several times an open; the question is
 * the loader's own (loader/urls.js#gitHubFileCommit) and kept for the page
 * (net/github/keptReads.js), so it reaches GitHub once per file and branch.
 *
 * @param {object|null} modelPath
 * @param {string} branch Current branch or ref
 */
export default function useGithubLastModified(modelPath, branch) {
  const accessToken = useStore((state) => state.accessToken)
  const isAuthResolved = useStore((state) => state.isAuthResolved)
  const repository = useStore((state) => state.repository)

  useEffect(() => {
    if (!modelPath?.org || !modelPath?.repo || !modelPath?.filepath || !branch) {
      return
    }
    if (!repository?.orgName || !repository?.name) {
      return
    }
    // Wait for BaseRoutes to settle auth so this backfill runs exactly once,
    // with the right token — not anonymously during page load and then again
    // authed when the token lands. Post-resolution an empty accessToken is
    // legitimate (logged-out or Google-only users); anonymous is correct
    // for public repos then.
    if (!isAuthResolved) {
      return
    }

    const backfill = async () => {
      try {
        const latest = await getLatestCommitForFile(repository, modelPath.filepath, branch, accessToken)
        if (latest) {
          const sharePath = navigateBaseOnModelPath(modelPath.org, modelPath.repo, branch, `/${modelPath.filepath}`)
          updateRecentFileLastModified(sharePath, latest.date)
        }
      } catch {
        // Non-critical — silently ignore network errors
      }
    }
    backfill()
  }, [accessToken, branch, isAuthResolved, modelPath, repository])
}
