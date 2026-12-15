import React, {ReactElement, useEffect} from 'react'
import {useNavigate} from 'react-router-dom'
import AboutDialog from '../../Components/About/AboutDialog'
import {HASH_PREFIX_APPS} from '../../Components/Apps/hashState'
import {HASH_PREFIX_BOT} from '../../Components/Bot/hashState'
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
import {SaveModelDialogHost} from '../../Components/Open/SaveModelControl'
import {HASH_PREFIX_OPEN_MODEL} from '../../Components/Open/hashState'
import {HASH_PREFIX_PROPERTIES} from '../../Components/Properties/hashState'
import {HASH_PREFIX_SEARCH} from '../../Components/Search/hashState'
import {HASH_PREFIX_VERSIONS} from '../../Components/Versions/hashState'
import {ShortcutsDialog} from '../../Components/ShortcutsControl'
import useNotesSync from '../../Components/Notes/useNotesSync'
import WalkSession from '../../Components/Walk/WalkSession'
import useRecordOpenedModel from '../../Components/Workspace/useRecordOpenedModel'
import useExistInFeature from '../../hooks/useExistInFeature'
import useHashState from '../../hooks/useHashState'
import {isFirst, setVisited} from '../../privacy/firstTime'
import useStore from '../../store/useStore'
import AlertDialogAndSnackbar from '../AlertDialogAndSnackbar'
import AppFrames from './AppFrames'
import {ChatSession, openChat} from './ChatPanel'
import {PANEL_LOAD_REPORT, hasLoadReport} from './PathChips'
import {PANEL_APPS, PANEL_CHAT, PANEL_NOTES, PANEL_PROPERTIES, PANEL_VERSIONS, isVersionsPanelEnabled} from './panels'
import {PANEL_TREE, PATH_MODE_TREE, setPathMode} from './pathDropdownState'
import ViewTools from './ViewTools'
import usePanelSync from './usePanelSync'
import useSlashKey from './useSlashKey'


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
  const isAppsEnabled = useStore((state) => state.isAppsEnabled)
  const isAssistOn = useExistInFeature('assist')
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
      {/* The Save dialog (Save to GitHub and Export GLB; Follow-up AJ,
          #2598), the old shell's own, hosted without its button. Under the
          old shell's condition: ControlsGroup mounts SaveModelControl beside
          OpenModelControl while Open is enabled. Here rather than in any of
          its entry points (the local file's source chip, Share's "Save or
          export…", the Sessions drawer's row menu), since each of those is
          drawn only some of the time, and a sign-in started from the Export
          tab's gate must find it mounted to reopen it on return. */}
      {isOpenEnabled && <SaveModelDialogHost/>}
      {/* The path dropdown's two hashes (slice 5, #2465). The dropdown is
          drawn only while open, so they live here, under the old shell's
          mount conditions: ControlsGroup mounts SearchControl while search
          is enabled and NavTreeControl while the nav tree is. */}
      {isSearchEnabled && <SearchHashSync/>}
      {isNavTreeEnabled && <NavTreeHashSync/>}
      <TreePinSync/>
      <LoadReportSheetSync/>
      {/* The bottom bar's Cut and Display content and its effects:
          ElementsControl's CutPlaneMenu, hosted without its button
          (slice 4), and the Display menu while its card is open (#2613). */}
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
      {/* The chat's hash, `/`, its phone sheet sync and its one BotChat
          (slice 7, #2467), only where the assistant is on, as the old
          shell's BottomBar mounts BotControl only then. `?feature=shell2`
          implies `assist` (D10), but this reads `assist` itself. */}
      {isAssistOn && <ChatMounts/>}
      {/* Apps' hash, its phone sheet sync and every running app's frame
          (slice 8, #2468), only where Apps is enabled, as TopBar and
          OperationsGroup mount AppsControl only then. */}
      {isAppsEnabled && <AppsMounts/>}
    </>
  )
}


/**
 * Apps' work outside its drawer (design/new/interface-shell.md §2.7, Slice
 * 8). The drawer is drawn only while open or pinned, and a phone's is a
 * panel sheet another panel can replace, so what must run with it closed is
 * here, mounted once:
 * - the `apps` hash kept in step with `isAppsVisible`, as AppsControl's
 *   ControlButtonWithHashState does in the old shell; the flag reads
 *   `#apps:` initially (AppsSlice) in either shell, so a link made in one
 *   opens Apps in the other;
 * - where Apps shows: a phone's sheet kept in step with the flag both ways
 *   (usePanelSync, like Notes), and on a desktop out of the host, which
 *   draws it as its own drawer (AppsDrawer, in ShellRoot's Apps slot);
 * - AppFrames, every running app's frame, under one parent for the app's
 *   whole life, so closing the drawer, or any change to where it is drawn,
 *   leaves the app running (AppFrames.jsx, appFrameHost.jsx).
 * AppFrames comes after the form factor's sync, whose element type changes
 * at the breakpoint, in a fixed place in this fragment, so React never
 * remounts it.
 *
 * @return {ReactElement}
 */
export function AppsMounts() {
  const isMobile = useIsMobile()
  const isAppsVisible = useStore((state) => state.isAppsVisible)
  useHashState(HASH_PREFIX_APPS, isAppsVisible)
  return (
    <>
      {isMobile ? <PhoneAppsSync/> : <DesktopAppsSync/>}
      <AppFrames/>
    </>
  )
}


/** @return {null} */
function PhoneAppsSync() {
  const isAppsVisible = useStore((state) => state.isAppsVisible)
  const setIsAppsVisible = useStore((state) => state.setIsAppsVisible)
  usePanelSync(PANEL_APPS, isAppsVisible, setIsAppsVisible)
  return null
}


/**
 * A desktop draws Apps as its own drawer, never in the panel host: a phone's
 * Apps sheet carried over a resize leaves the host, and the flag stays as it
 * was, so Apps moves to its drawer still open (DesktopChatSync's rule).
 *
 * @return {null}
 */
function DesktopAppsSync() {
  const isInHost = useStore((state) => state.openPanels.includes(PANEL_APPS))
  const closePanel = useStore((state) => state.closePanel)
  useEffect(() => {
    if (isInHost) {
      closePanel(PANEL_APPS)
    }
  }, [isInHost, closePanel])
  return null
}


/**
 * The chat's work outside its frame (design/new/interface-shell.md §2.6,
 * Slice 7). The frame is drawn only while the chat is open, and a phone's
 * is a panel sheet another panel can replace, so what must run with it
 * closed is here, mounted once:
 * - the `bot` hash kept in step with `isBotVisible`, as BotControl's
 *   ControlButtonWithHashState does in the old shell; the flag reads `#bot:`
 *   initially (BotSlice) in either shell, so a link made in one opens the
 *   chat in the other;
 * - `/` (useSlashKey): opens the chat, restored, with its input focused;
 * - where the chat shows: a phone's sheet kept in step with the flag both
 *   ways (usePanelSync, like Notes), and on a desktop out of the host, which
 *   draws it as its own frame (ChatPanel);
 * - a chat that closes leaves full-scene, so it doesn't reopen over a veil;
 * - ChatSession, the one owner of the chat's BotChat.
 *
 * Exported for ChatPanel.test.jsx, which hosts the real BotChat through it.
 *
 * @return {ReactElement}
 */
export function ChatMounts() {
  const isMobile = useIsMobile()
  const isBotVisible = useStore((state) => state.isBotVisible)
  const setIsChatFullScene = useStore((state) => state.setIsChatFullScene)
  useHashState(HASH_PREFIX_BOT, isBotVisible)
  useSlashKey(openChat)
  useEffect(() => {
    if (!isBotVisible) {
      setIsChatFullScene(false)
    }
  }, [isBotVisible, setIsChatFullScene])
  return (
    <>
      {isMobile ? <PhoneChatSync/> : <DesktopChatSync/>}
      <ChatSession/>
    </>
  )
}


/** @return {null} */
function PhoneChatSync() {
  const isBotVisible = useStore((state) => state.isBotVisible)
  const setIsBotVisible = useStore((state) => state.setIsBotVisible)
  usePanelSync(PANEL_CHAT, isBotVisible, setIsBotVisible)
  return null
}


/**
 * A desktop draws the chat in its own frame, never in the panel host: a
 * phone's chat sheet carried over a resize leaves the host, and the flag
 * stays as it was, so the chat moves to its frame still open.
 *
 * @return {null}
 */
function DesktopChatSync() {
  const isInHost = useStore((state) => state.openPanels.includes(PANEL_CHAT))
  const closePanel = useStore((state) => state.closePanel)
  useEffect(() => {
    if (isInHost) {
      closePanel(PANEL_CHAT)
    }
  }, [isInHost, closePanel])
  return null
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
 * The phone's load report sheet (Follow-up AG, #2595) is for the report on
 * screen when it was opened. A load that starts takes it out, so the next
 * model's report doesn't open by itself when that load ends, and so does a
 * desktop, whose report is the format chip's card: the sheet is a phone's
 * only (`isPhoneOnly`), and left in the lists it would come back on a
 * resize to a phone.
 *
 * @return {null}
 */
function LoadReportSheetSync() {
  const isMobile = useIsMobile()
  const isOpen = useStore((state) => state.openPanels.includes(PANEL_LOAD_REPORT))
  const hasReport = useStore(hasLoadReport)
  useEffect(() => {
    if (isOpen && (!isMobile || !hasReport)) {
      useStore.getState().closePanel(PANEL_LOAD_REPORT)
    }
  }, [isMobile, isOpen, hasReport])
  return null
}


/**
 * The pinned tree (Follow-up X, #2552) is in the panel host's lists only
 * while pinned, as a pinned Properties is (DesktopPropertiesSync). Unpin
 * (the shared header's) leaves it open and floating, which no host draws
 * for it, so this takes it out and hands the tree back to the dropdown,
 * open in tree mode, as an unpinned Properties is its dropdown again.
 * A desktop's only: a phone's sheets never draw it (PanelSheet), and a
 * phone's openPanel drops it from the lists as it replaces the open sheet.
 *
 * @return {null}
 */
function TreePinSync() {
  const isMobile = useIsMobile()
  const isOpen = useStore((state) => state.openPanels.includes(PANEL_TREE))
  const isPinned = useStore((state) => state.pinnedPanels.includes(PANEL_TREE))
  useEffect(() => {
    if (isMobile || !isOpen || isPinned) {
      return
    }
    const state = useStore.getState()
    state.closePanel(PANEL_TREE)
    if (state.isNavTreeEnabled) {
      setPathMode(state, PATH_MODE_TREE)
    }
  }, [isMobile, isOpen, isPinned])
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
