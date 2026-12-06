import React, {ReactElement} from 'react'
import AboutDialog from '../../Components/About/AboutDialog'
import CameraControl from '../../Components/Camera/CameraControl'
import DebugDock from '../../Components/DebugDock/DebugDock'
import LoadingBackdrop from '../../Components/LoadingBackdrop'
import MarkerControl from '../../Components/Markers/MarkerControl'
import {HASH_PREFIX_NOTES} from '../../Components/Notes/hashState'
import useNotesSync from '../../Components/Notes/useNotesSync'
import useRefreshAuthListener from '../../Components/Profile/useRefreshAuthListener'
import WalkSession from '../../Components/Walk/WalkSession'
import useRecordOpenedModel from '../../Components/Workspace/useRecordOpenedModel'
import useHashState from '../../hooks/useHashState'
import {isFirst, setVisited} from '../../privacy/firstTime'
import useStore from '../../store/useStore'
import AlertDialogAndSnackbar from '../AlertDialogAndSnackbar'
import {PANEL_NOTES} from './panels'
import usePanelSync from './usePanelSync'


/**
 * What the old shell mounted that features depend on, and which the new
 * shell has no visible home for yet (design/new/interface-shell.md Slice 1,
 * "Must mount in ShellRoot"). Each entry says why; each moves to its own
 * place as the slice that owns it lands. None of it depends on
 * RootLandscape's DOM: the dock, walk controls, snackbar and backdrop are
 * fixed or portalled, and the rest draws nothing.
 *
 * @return {ReactElement}
 */
export default function ShellMounts() {
  const isNotesEnabled = useStore((state) => state.isNotesEnabled)
  return (
    <>
      {/* Perf + Render panels (backtick, Display > Render...), fixed at the
          window's bottom centre. From RootLandscape. */}
      <DebugDock/>
      {/* Street View mode's controller, hint and touch controls; a `#w:`
          link enters walking through it. From RootLandscape. */}
      <WalkSession/>
      {/* Load alerts, the snackbar and the load report's "i". From
          RootLandscape. */}
      <AlertDialogAndSnackbar/>
      <LoadingBackdrop/>
      <ViewerLinks/>
      {/* OperationsGroup mounts NotesControl only while Notes is enabled. */}
      {isNotesEnabled && <NotesSync/>}
      <FirstVisitAbout/>
      <AuthRefresh/>
      <ModelRecorder/>
    </>
  )
}


/**
 * CameraControl applies a `#c:` link's camera and keeps the live camera
 * link running; MarkerControl gives the viewer its PlaceMark and puts the
 * store's markers down in the scene. Both draw nothing. Mounted here as
 * OperationsGroup mounts them, MarkerControl only once the model is ready
 * and with the same props.
 *
 * @return {ReactElement}
 */
function ViewerLinks() {
  const viewer = useStore((state) => state.viewer)
  const isModelReady = useStore((state) => state.isModelReady)
  const model = useStore((state) => state.model)
  return (
    <>
      {(viewer && isModelReady) && (
        <MarkerControl
          context={viewer.context ? viewer.context : null}
          oppositeObjects={[model ? model : null]}
          postProcessor={viewer ? viewer.postProcessor : null}
          data-testid='markerControl'
        />
      )}
      <CameraControl/>
    </>
  )
}


/**
 * NotesControl's work without its button: the notes fetch that turns a
 * placemark link (`#m:`, with Notes open by `#i:`) into a marker, whether
 * or not the panel is open; the `i` hash kept in step with whether Notes
 * is open, which NotesControl's ControlButtonWithHashState did; and the
 * Notes panel kept in step with the same flag (usePanelSync). The top
 * bar's Notes button (NotesButton) only flips the flag, so this is the one
 * writer of the `i` hash in the new shell (NotesButton says why it isn't
 * the button).
 *
 * @return {null}
 */
function NotesSync() {
  const {isNotesVisible, setIsNotesVisible} = useNotesSync()
  useHashState(HASH_PREFIX_NOTES, isNotesVisible)
  usePanelSync(PANEL_NOTES, isNotesVisible, setIsNotesVisible)
  return null
}


/**
 * The first-visit About. The store opens About on a first visit (and on an
 * `#about:` link; About/hashState.js#isVisibleInitially), so it only needs
 * a dialog to show in. Under `workspace`, which `shell2` implies,
 * LogoMenu owns it; this mirrors LogoMenu's dialog and close until slice 6
 * (#2466) brings the Bldrs menu, which takes it over.
 *
 * @return {ReactElement}
 */
function FirstVisitAbout() {
  const isAboutVisible = useStore((state) => state.isAboutVisible)
  const setIsAboutVisible = useStore((state) => state.setIsAboutVisible)
  const setIsNotesVisible = useStore((state) => state.setIsNotesVisible)
  // As LogoMenu#onAboutClose: a first-timer is marked visited so the dialog
  // doesn't force itself open again, and Notes opens (#1320).
  const onAboutClose = () => {
    if (isFirst()) {
      setVisited()
      setIsNotesVisible(true)
    }
    setIsAboutVisible(false)
  }
  return (
    <AboutDialog
      isDialogDisplayed={isAboutVisible}
      setIsDialogDisplayed={setIsAboutVisible}
      onClose={onAboutClose}
    />
  )
}


/**
 * Takes the token a popup sign-in mints (the anonymous-limit dialog's, the
 * reauth modal's): the popup sets `refreshAuth` in localStorage and closes,
 * and only this listener, ProfileControl's in the old shell, reads it and
 * puts the token in the store. Without it the page never signs in.
 *
 * Slice 3 (#2463) mounts ProfileControl in the top bar, which calls the same
 * hook; it must remove this mount then, or the token is fetched and the
 * subscription tracked twice per sign-in.
 *
 * @return {null}
 */
function AuthRefresh() {
  useRefreshAuthListener()
  return null
}


/**
 * Records the opened model in the workspace (Ungrouped, or the project an
 * armed "Add model" capture names), as ProjectsDrawer does. Without it
 * nothing lists the model and an armed capture is never consumed. Slice 6
 * (#2466, the Sessions drawer) takes this over.
 *
 * @return {null}
 */
function ModelRecorder() {
  useRecordOpenedModel()
  return null
}
