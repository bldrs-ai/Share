import {useEffect} from 'react'
import {useLocation} from 'react-router-dom'
import {labelForModelPath} from '../../app/modelDisplayName'
import useStore from '../../store/useStore'
import {modelPathFromPathname} from '../../workspace/modelPath'
import {CAPTURE_TTL_MS} from '../../workspace/persistence'


// Model routes all live under the viewer path segment, e.g.
// /share/v/local-only/file.ifc, /share/v/gh/org/repo/branch/file.ifc.
const MODEL_ROUTE_RE = /\/v\//


/**
 * The model's own route for a pathname: element selections append numeric
 * segments to the pathname, and treating those as identity minted a phantom
 * "model" per selected element (named by its expressID) in Ungrouped.
 * Exported for the lists that mark the model on screen (the new shell's
 * Sessions drawer), which the recorder below outlives.
 *
 * @param {string} pathname
 * @return {string|null} the model path, or null off a model route
 */
export function currentModelPathOf(pathname) {
  return MODEL_ROUTE_RE.test(pathname) ? modelPathFromPathname(pathname) : null
}


/**
 * Records the model on screen in the workspace: under Ungrouped, or into
 * the project an armed "Add model" capture names. Returns the model's own
 * path (null off a model route).
 *
 * A hook so a shell without the ProjectsDrawer keeps it: the new shell
 * (`?feature=shell2`, design/new/interface-shell.md Slice 1) mounts it
 * through ShellMounts, so an opened model is still listed and an armed
 * capture is still consumed. Moved here unchanged from ProjectsDrawer.
 *
 * @return {string|null} currentModelPath
 */
export default function useRecordOpenedModel() {
  const addWorkspaceModel = useStore((state) => state.addWorkspaceModel)
  const workspaceCapture = useStore((state) => state.workspaceCapture)
  const disarmWorkspaceCapture = useStore((state) => state.disarmWorkspaceCapture)
  const addUngroupedModel = useStore((state) => state.addUngroupedModel)
  const location = useLocation()

  const currentModelPath = currentModelPathOf(location.pathname)

  // An armed capture + a navigation onto a model route records the opened
  // model into the arming project. Opening a model is a full page load,
  // so this usually fires on mount of the *next* page — the capture is
  // persisted for exactly that reason.
  useEffect(() => {
    if (currentModelPath === null) {
      return
    }
    const model = {
      label: labelForModelPath(currentModelPath),
      path: currentModelPath,
    }
    // The TTL applied at page load (loadWorkspaceCapture) never runs for a
    // capture armed in this page, since an in-app open doesn't reload. So it
    // is applied here too: an "Add model" abandoned (its Open dialog
    // cancelled, which deliberately doesn't disarm; ProjectsDrawer.jsx says
    // why) must not file whatever model is opened next, many minutes later.
    // Within the TTL it still does; that remainder is documented in
    // design/new/interface-shell.md Slice 6.
    const isExpired = workspaceCapture !== null &&
      Date.now() - workspaceCapture.armedAtMs > CAPTURE_TTL_MS
    if (isExpired) {
      disarmWorkspaceCapture()
    }
    if (workspaceCapture === null || isExpired) {
      // No pending "Add model": the user got here some other way — a
      // shared permalink, a recent, the home model — so the model is
      // listed under Ungrouped rather than dropped, and can be filed
      // into a project from there.
      addUngroupedModel(model)
      return
    }
    // Both sides normalized: arming while an element was selected must
    // still recognize "same model" on the other side of the reload.
    if (currentModelPath !== modelPathFromPathname(workspaceCapture.armedPathname)) {
      addWorkspaceModel(workspaceCapture.projectId, model)
      disarmWorkspaceCapture()
    }
  }, [
    currentModelPath,
    workspaceCapture,
    addWorkspaceModel,
    addUngroupedModel,
    disarmWorkspaceCapture,
  ])

  return currentModelPath
}
