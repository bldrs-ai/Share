import React, {ReactElement} from 'react'
import {useNavigate} from 'react-router-dom'
import useStore from '../../store/useStore'
import {assertDefined} from '../../utils/assert'
import {navigateBaseOnModelPath} from '../../utils/location'
import {navigateToModel} from '../../app/navigate'
import {TooltipIconButton} from '../Buttons'
import Panel from '../SideDrawer/Panel'
import VersionsList from './VersionsList'
import VersionsTimeline from './VersionsTimeline'
import {VERSIONS_TITLE} from './component'
import useVersions from './useVersions'
import {RestartAlt as RestartAltIcon} from '@mui/icons-material'


/**
 * VersionsPanel displays a series of versions in a timeline format.
 * Each version corresponds to a commit, and this component fetches
 * commit data for the provided filepath and displays it
 *
 * @property {string} filePath The file for which commits are fetched
 * @property {string} current The current branch or sha, to indicate is active in UI
 * @property {boolean} [isHosted] The new shell's panel host draws it
 *   (Containers/Shell/panels.jsx, design/new/interface-shell.md §2.1,
 *   Follow-up C): no title bar of its own (the host's header is the title,
 *   and its Close), and the list as the mocks draw it (VersionsList), whose
 *   "Back to the latest version" is this title bar's Refresh. The same
 *   commits and the same navigation either way.
 * @return {ReactElement} A timeline panel of versions
 */
export default function VersionsPanel({filePath, currentRef, isHosted = false}) {
  assertDefined(filePath, currentRef)
  const navigate = useNavigate()
  const accessToken = useStore((state) => state.accessToken)
  const repository = useStore((state) => state.repository)
  const modelPath = useStore((state) => state.modelPath)
  const setIsVersionsVisible = useStore((state) => state.setIsVersionsVisible)
  const {commits, loading, error} = useVersions({accessToken, repository, filePath})


  /**
   * Navigate to the indexed commit
   *
   * @param {number} index active commit index
   */
  function navigateToCommit(index) {
    const sha = commits[index].sha
    if (modelPath) {
      const commitPath = navigateBaseOnModelPath(modelPath.org, modelPath.repo, sha, filePathWithSlash(modelPath))
      navigateToModel({pathname: commitPath}, navigate)
    }
  }


  /** Navigate to head of main */
  function navigateToMain() {
    if (modelPath) {
      // TODO(pablo): should not hardcode to 'main'
      const mainPath = navigateBaseOnModelPath(modelPath.org, modelPath.repo, 'main', filePathWithSlash(modelPath))
      navigateToModel({pathname: mainPath}, navigate)
    }
  }


  if (isHosted) {
    return (
      <VersionsList
        commits={commits}
        currentRef={currentRef}
        isLoading={loading}
        hasError={Boolean(error)}
        onSelect={navigateToCommit}
        onLatest={navigateToMain}
      />
    )
  }

  return (
    <Panel
      title={VERSIONS_TITLE}
      actions={
        <TooltipIconButton
          title='Refresh'
          icon={<RestartAltIcon className='icon-share'/>}
          onClick={navigateToMain}
          placement='bottom'
          size='small'
        />
      }
      onClose={() => setIsVersionsVisible(false)}
      data-testid='VersionsPanel'
    >
      <>
        {loading && <>Loading...</>}
        {error && <>Error: error</>}
        <VersionsTimeline
          commits={commits}
          currentRef={currentRef}
          commitNavigateCb={navigateToCommit}
        />
      </>
    </Panel>
  )
}


/**
 * The route's file path with the leading slash navigateBaseOnModelPath
 * expects. A GitHub route result's `filepath` has none (routes/github.ts
 * strips it), so a commit's link came out as `…/<sha>ifc/misc/box.ifc`, a
 * route nothing could open (found by open-205's surface E2E, #2021).
 *
 * @param {object} modelPath the store's route result
 * @return {string}
 */
function filePathWithSlash(modelPath) {
  const filepath = modelPath.filepath ?? ''
  return filepath.startsWith('/') ? filepath : `/${filepath}`
}
