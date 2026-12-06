import {useLocation, useNavigate} from 'react-router-dom'
import {navigateToModel} from '../../app/navigate'
import useStore from '../../store/useStore'


/**
 * What a workspace drawer's rows do, shared by the old shell's
 * ProjectsDrawer (`?feature=workspace`) and the new shell's Sessions drawer
 * (`?feature=shell2`, design/new/interface-shell.md §2.5, Slice 6). The
 * owner's rule: they are one drawer with a different grouping
 * (groupByProject.js), so a row does the same thing in both.
 *
 * Removal is not here: it closes models through
 * Containers/ProjectsDrawer.jsx#useRemoveWorkspaceEntries, which has to stay
 * in that file (routes/modelOpenWriter.test.js allows its `setModelPath`
 * call by the file's name). What a drawer does around these (a phone's
 * Sessions drawer closing on a pick) stays in the drawer.
 *
 * @return {{
 *   openModel: Function,
 *   addModel: Function,
 *   addToProject: Function,
 * }} the actions
 */
export default function useWorkspaceDrawerActions() {
  const armWorkspaceCapture = useStore((state) => state.armWorkspaceCapture)
  const disarmWorkspaceCapture = useStore((state) => state.disarmWorkspaceCapture)
  const setIsOpenModelVisible = useStore((state) => state.setIsOpenModelVisible)
  const moveUngroupedModelToProject = useStore((state) => state.moveUngroupedModelToProject)
  const location = useLocation()
  const navigate = useNavigate()

  /**
   * Opens a listed model with the in-app open.
   *
   * Disarms an "Add model" capture first, by default: a model that is
   * already listed must not be adopted by a still-armed capture from some
   * other project (useRecordOpenedModel files the next opened model into
   * it).
   *
   * @param {string} path The model's route
   * @param {object} [options]
   * @param {boolean} [options.isCaptureKept] Leave an armed capture armed.
   *   Only ProjectsDrawer's Ungrouped rows pass it, because they always
   *   have: an Ungrouped row opened while an "Add model" is armed is filed
   *   into the arming project. The old shell keeps that until it is
   *   deleted (rollout step 3) rather than change under its users; every
   *   Sessions drawer row disarms.
   */
  const openModel = (path, {isCaptureKept = false} = {}) => {
    if (!isCaptureKept) {
      disarmWorkspaceCapture()
    }
    navigateToModel(path, navigate)
  }

  /**
   * "Add model": arms the capture on this route, so the next model opened
   * is filed into the project, and shows the Open dialog (mounted by the
   * shell, not the drawer). Cancelling the dialog deliberately leaves the
   * capture armed (ProjectsDrawer.jsx says why); its TTL ends it.
   *
   * @param {string} projectId
   */
  const addModel = (projectId) => {
    armWorkspaceCapture(projectId, location.pathname)
    setIsOpenModelVisible(true)
  }

  /**
   * Files an Ungrouped (Recents) model into a project.
   *
   * @param {string} modelId
   * @param {string} projectId
   */
  const addToProject = (modelId, projectId) => {
    moveUngroupedModelToProject(modelId, projectId)
  }

  return {openModel, addModel, addToProject}
}
