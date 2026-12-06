import React, {ReactElement, useEffect} from 'react'
import {useNavigate} from 'react-router-dom'
import AboutDialog from '../../Components/About/AboutDialog'
import {HASH_PREFIX_ABOUT} from '../../Components/About/hashState'
import CameraControl from '../../Components/Camera/CameraControl'
import DebugDock from '../../Components/DebugDock/DebugDock'
import {HelpDialog} from '../../Components/Help/HelpControl'
import {HASH_PREFIX_HELP} from '../../Components/Help/hashState'
import {useIsMobile} from '../../Components/Hooks'
import LoadingBackdrop from '../../Components/LoadingBackdrop'
import MarkerControl from '../../Components/Markers/MarkerControl'
import {HASH_PREFIX_NAV_TREE} from '../../Components/NavTree/hashState'
import {HASH_PREFIX_NOTES} from '../../Components/Notes/hashState'
import OpenModelDialog from '../../Components/Open/OpenModelDialog'
import {HASH_PREFIX_OPEN_MODEL} from '../../Components/Open/hashState'
import {HASH_PREFIX_PROPERTIES} from '../../Components/Properties/hashState'
import {HASH_PREFIX_SEARCH} from '../../Components/Search/hashState'
import {HASH_PREFIX_VERSIONS} from '../../Components/Versions/hashState'
import {ShortcutsDialog} from '../../Components/ShortcutsControl'
import useNotesSync from '../../Components/Notes/useNotesSync'
import WalkSession from '../../Components/Walk/WalkSession'
import useRecordOpenedModel from '../../Components/Workspace/useRecordOpenedModel'
import useHashState from '../../hooks/useHashState'
import {isFirst, setVisited} from '../../privacy/firstTime'
import useStore from '../../store/useStore'
import AlertDialogAndSnackbar from '../AlertDialogAndSnackbar'
import {PANEL_NOTES, PANEL_PROPERTIES, PANEL_VERSIONS, isVersionsPanelEnabled} from './panels'
import ViewTools from './ViewTools'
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
  const isPropertiesEnabled = useStore((state) => state.isPropertiesEnabled)
  const isVersionsEnabled = useStore((state) => state.isVersionsEnabled)
  const isOpenEnabled = useStore((state) => state.isOpenEnabled)
  const isSearchEnabled = useStore((state) => state.isSearchEnabled)
  const isNavTreeEnabled = useStore((state) => state.isNavTreeEnabled)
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
      {/* The top bar's Properties button and panel (slice 3). Mounted for
          as long as Properties is enabled, so the `p` hash is kept whether
          or not an element is selected; OperationsGroup mounts
          PropertiesControl only while one is. */}
      {isPropertiesEnabled && <PropertiesSync/>}
      {/* ControlsGroup mounts VersionsControl while Versions is enabled. */}
      {isVersionsEnabled && <VersionsSync/>}
      {isOpenEnabled && <OpenDialogMount/>}
      {/* The path dropdown's two hashes (slice 5, #2465). The dropdown is
          drawn only while open, so they live here, under the old shell's
          mount conditions: ControlsGroup mounts SearchControl while search
          is enabled and NavTreeControl while the nav tree is. */}
      {isSearchEnabled && <SearchHashSync/>}
      {isNavTreeEnabled && <NavTreeHashSync/>}
      {/* The bottom bar's Cut and Display content and its effects:
          ElementsControl's CutPlaneMenu and ResidencyControl, hosted
          without their buttons (slice 4). */}
      <ViewTools/>
      {/* The Bldrs menu's dialogs (slice 6, #2466). The menu is drawn only
          while the Sessions drawer is open, and a phone's drawer closes on a
          pick, but a first visit and a cold `#about:` or `#help:` link open
          them with the drawer closed, so the dialogs and their hashes are
          here and the menu only flips their flags. */}
      <AboutMount/>
      <HelpMount/>
      <ShortcutsMount/>
      {/* No refreshAuth listener here since slice 3 (#2463): TopBar2 mounts
          ProfileControl on both form factors while login is enabled, and it
          runs useRefreshAuthListener itself, as in the old shell. A second
          one would take the token and track the subscription twice. */}
      {/* Stays here under slice 6: the Sessions drawer lists what it records,
          but the drawer is unmounted while closed, and a model opened with
          it closed (a link, a drop, the Open dialog) must still be listed,
          and an armed "Add model" capture consumed. */}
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
 * PropertiesControl's work without its button: the `p` hash kept in step
 * with whether Properties is open (its ControlButtonWithHashState did that),
 * and Properties kept where the shell shows it. The top bar's Properties
 * button only flips `isPropertiesVisible`; this is the `p` hash's one
 * writer in the new shell.
 *
 * Where Properties shows depends on the form factor (§2.1, §2.4):
 * - Phone: a sheet in the panel host, kept in step both ways like Notes
 *   (usePanelSync).
 * - Desktop: a dropdown from its top-bar button (PropertiesButton), and in
 *   the host only once pinned from there. The host follows the flag one
 *   way: closed with it, and back to the dropdown when unpinned.
 * Split in two so a resize across the breakpoint starts the other's sync
 * from scratch (usePanelSync's first run lets the flag win).
 *
 * @return {ReactElement}
 */
function PropertiesSync() {
  const isMobile = useIsMobile()
  const isPropertiesVisible = useStore((state) => state.isPropertiesVisible)
  useHashState(HASH_PREFIX_PROPERTIES, isPropertiesVisible)
  return isMobile ? <PhonePropertiesSync/> : <DesktopPropertiesSync/>
}


/** @return {null} */
function PhonePropertiesSync() {
  const isPropertiesVisible = useStore((state) => state.isPropertiesVisible)
  const setIsPropertiesVisible = useStore((state) => state.setIsPropertiesVisible)
  usePanelSync(PANEL_PROPERTIES, isPropertiesVisible, setIsPropertiesVisible)
  return null
}


/**
 * The desktop host holds Properties only while it is open and pinned.
 * Pin (PropertiesButton) opens and pins it in one step; anything else that
 * leaves it in the host unpinned (Unpin, or a phone sheet carried over a
 * resize) or with Properties closed takes it out of the host, and an
 * unpinned, open Properties is the dropdown again.
 *
 * @return {null}
 */
function DesktopPropertiesSync() {
  const isPropertiesVisible = useStore((state) => state.isPropertiesVisible)
  const isOpen = useStore((state) => state.openPanels.includes(PANEL_PROPERTIES))
  const isPinned = useStore((state) => state.pinnedPanels.includes(PANEL_PROPERTIES))
  const closePanel = useStore((state) => state.closePanel)
  useEffect(() => {
    if (isOpen && (!isPropertiesVisible || !isPinned)) {
      closePanel(PANEL_PROPERTIES)
    }
  }, [isOpen, isPinned, isPropertiesVisible, closePanel])
  return null
}


/**
 * VersionsControl's work without its button: the `v` hash kept in step with
 * whether Versions is open, and, where the panel is enabled, the Versions
 * panel kept in step with the same flag. The GitHub source chip
 * (PathCapsule) only flips `isVersionsVisible`.
 *
 * @return {ReactElement}
 */
function VersionsSync() {
  const isVersionsVisible = useStore((state) => state.isVersionsVisible)
  const isPanelEnabled = useStore(isVersionsPanelEnabled)
  useHashState(HASH_PREFIX_VERSIONS, isVersionsVisible)
  // Split so the panel sync's hooks only run where the host would draw the
  // panel. Without a repo (`#v:` on a local or Drive model) a synced panel
  // is in `openPanels` but not drawn, and on a phone it would replace a
  // visible Notes sheet with nothing.
  return isPanelEnabled ? <VersionsPanelSync/> : null
}


/** @return {null} */
function VersionsPanelSync() {
  const isVersionsVisible = useStore((state) => state.isVersionsVisible)
  const setIsVersionsVisible = useStore((state) => state.setIsVersionsVisible)
  usePanelSync(PANEL_VERSIONS, isVersionsVisible, setIsVersionsVisible)
  return null
}


/**
 * SearchControl's work without its button: the `s` hash kept in step with
 * `isSearchBarVisible`, which its ControlButtonWithHashState did. Under the
 * new shell that flag means the path dropdown is open on its results
 * (Shell/pathDropdownState.js), so a `#s:` link opens it there, and the
 * flag reads `#s:` initially (SearchSlice) whichever shell is mounted.
 *
 * @return {null}
 */
function SearchHashSync() {
  const isSearchBarVisible = useStore((state) => state.isSearchBarVisible)
  useHashState(HASH_PREFIX_SEARCH, isSearchBarVisible)
  return null
}


/**
 * NavTreeControl's work without its button: the `n` hash kept in step with
 * `isNavTreeVisible`, which means the path dropdown is open on the tree.
 *
 * @return {null}
 */
function NavTreeHashSync() {
  const isNavTreeVisible = useStore((state) => state.isNavTreeVisible)
  useHashState(HASH_PREFIX_NAV_TREE, isNavTreeVisible)
  return null
}


/**
 * The Open dialog, and the `open` hash kept in step with it. Two controls
 * the new shell already mounts open it, ShareControl's local-file "Open a
 * file" and the load alert's "Open" action, through `isOpenModelVisible`,
 * but only OpenModelControl (the old shell's button) rendered the dialog.
 * Since slice 6 (#2466) the Sessions drawer's "Add model" opens it too, the
 * same way, and the mount stays here rather than moving into the drawer:
 * the drawer is unmounted while closed and closes on a phone as the dialog
 * opens, and a cold `#open:` link opens the dialog with it closed. Shown
 * only where OpenModelControl would be (`isOpenEnabled`).
 *
 * @return {ReactElement}
 */
function OpenDialogMount() {
  const isOpenModelVisible = useStore((state) => state.isOpenModelVisible)
  const setIsOpenModelVisible = useStore((state) => state.setIsOpenModelVisible)
  const navigate = useNavigate()
  useHashState(HASH_PREFIX_OPEN_MODEL, isOpenModelVisible)
  return (
    <OpenModelDialog
      isDialogDisplayed={isOpenModelVisible}
      setIsDialogDisplayed={setIsOpenModelVisible}
      navigate={navigate}
    />
  )
}


/**
 * The About dialog, and the `about` hash kept in step with it, as
 * AboutControl's ControlButtonWithHashState did. The store opens About on a
 * first visit and on an `#about:` link (About/hashState.js
 * #isVisibleInitially), the Bldrs menu's About opens it later, and this is
 * the one dialog for all three. (Under `workspace` without `shell2`,
 * LogoMenu draws About and writes no hash; the new shell keeps the prefix,
 * §3.5.)
 *
 * The close is LogoMenu's, which is AboutControl's without the onboarding
 * overlay: a first-timer is marked visited so the dialog doesn't force itself
 * open again, and Notes opens (#1320).
 *
 * @return {ReactElement}
 */
function AboutMount() {
  const isAboutVisible = useStore((state) => state.isAboutVisible)
  const setIsAboutVisible = useStore((state) => state.setIsAboutVisible)
  const setIsNotesVisible = useStore((state) => state.setIsNotesVisible)
  useHashState(HASH_PREFIX_ABOUT, isAboutVisible)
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
 * HelpControl's dialog, opened by the Bldrs menu's Help (D7) and by a
 * `#help:` link (the store reads it, Help/hashState.js). The `help` hash is
 * kept in step with it here; HelpControl itself only ever read it, so in the
 * old shell a link's `#help:` stayed in the URL after the dialog closed.
 *
 * Two parts of HelpControl are left out, on purpose:
 * - The onboarding overlay it shows before the dialog points at the old
 *   shell's Open and Share buttons by their test ids, and the new shell has
 *   no Open button, so the Help item opens the dialog itself.
 * - Its `isHelpTooltipsVisible` effect forces every TooltipIconButton's
 *   tooltip open while Help is: the new shell's own buttons are
 *   ShellIconButtons, so it would label only the hosted Profile and Share.
 *
 * @return {ReactElement}
 */
function HelpMount() {
  const isHelpVisible = useStore((state) => state.isHelpVisible)
  const setIsHelpVisible = useStore((state) => state.setIsHelpVisible)
  useHashState(HASH_PREFIX_HELP, isHelpVisible)
  return <HelpDialog isDialogDisplayed={isHelpVisible} setIsDialogDisplayed={setIsHelpVisible}/>
}


/**
 * The keyboard and touch guide (ShortcutsControl's dialog, which the old
 * shell no longer mounts anywhere), opened by the Bldrs menu's Shortcuts
 * (D7). No hash: it never had a prefix.
 *
 * @return {ReactElement}
 */
function ShortcutsMount() {
  const isShortcutsVisible = useStore((state) => state.isShortcutsVisible)
  const setIsShortcutsVisible = useStore((state) => state.setIsShortcutsVisible)
  return <ShortcutsDialog isDialogDisplayed={isShortcutsVisible} setIsDialogDisplayed={setIsShortcutsVisible}/>
}


/**
 * Records the opened model in the workspace (Ungrouped, or the project an
 * armed "Add model" capture names), as ProjectsDrawer does. Without it
 * nothing lists the model and an armed capture is never consumed. The
 * Sessions drawer (slice 6, #2466) lists what this records but doesn't run
 * it, since the drawer is mounted only while open.
 *
 * @return {null}
 */
function ModelRecorder() {
  useRecordOpenedModel()
  return null
}
