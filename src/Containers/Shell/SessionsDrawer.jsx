import React, {ReactElement, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react'
import {useLocation} from 'react-router-dom'
import {
  Box,
  ButtonBase,
  Divider,
  InputBase,
  ListItemIcon,
  ListItemText,
  MenuItem,
  MenuList,
  Stack,
  Typography,
} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  Add as AddIcon,
  ArrowBack as ArrowBackIcon,
  Check as CheckIcon,
  // A group's caret, on the left of its name as the mocks draw it
  // (Follow-up O, #2520): right while collapsed, down while expanded.
  ChevronRight as CaretCollapsedIcon,
  ExpandMore as CaretExpandedIcon,
  MoreVert as MoreVertIcon,
  Search as SearchIcon,
  // A model's icon (Follow-up I, #2506): the box the mocks draw for a model
  // (their view-in-ar hexagon), the glyph the chat's element chips use
  // (Components/Bot/RefChip.jsx), rather than a document.
  ViewInArOutlined as ModelIcon,
  ViewSidebar as ViewSidebarIcon,
} from '@mui/icons-material'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import {hostedSettingsView} from '../../Components/Bot/assistChatView'
import {
  adoptSavedAssistChats,
  archiveAssistSession,
  armAssistSessionJoin,
  assistCurrentSession,
  attachAssistSession,
  assistSessionReopenModel,
  deleteAssistSession,
  disarmAssistSessionJoin,
  listSavedAssistChats,
  moveAssistSession,
  startEmptyAssistSession,
  startNewAssistSession,
  switchAssistSession,
} from '../../Components/Bot/assistForward'
import {assistEmptySessionList} from '../../Components/Bot/assistEmptySessions'
import {assistScope, isEmptyAssistSessionKey} from '../../Components/Bot/assistSessionKey'
import {assistSessionList, noteAssistSessionModelPath} from '../../Components/Bot/assistSessions'
import {assistChat} from '../../Components/Bot/assistState'
import {useIsMobile} from '../../Components/Hooks'
import {SAVE_TAB_EXPORT, SAVE_TAB_GITHUB} from '../../Components/Open/saveModelTabs'
import {MSG_EXPORT_GLB, MSG_SAVE_TO_GITHUB} from '../../Components/Share/ShareSaveRows'
import {RECENTS_NEWEST_FIRST, groupSessionsByProject} from '../../Components/Workspace/groupByProject'
import NewProjectDialog from '../../Components/Workspace/NewProjectDialog'
import {currentModelPathOf} from '../../Components/Workspace/useRecordOpenedModel'
import useWorkspaceDrawerActions from '../../Components/Workspace/useWorkspaceDrawerActions'
import workspaceModelLabel from '../../Components/Workspace/workspaceModelLabel'
import useExistInFeature from '../../hooks/useExistInFeature'
import modelIdentity from '../../routes/modelIdentity'
import modelKeyOfPath from '../../routes/modelKeyOfPath'
import {PANEL_COLUMN_SESSIONS} from '../../store/ShellSlice'
import {isSpaModelNavOn} from '../../utils/spaModelNavMode'
import useStore from '../../store/useStore'
import {useRemoveWorkspaceEntries} from '../ProjectsDrawer'
import BarDropdown from './BarDropdown'
import BldrsMenu from './BldrsMenu'
import ShellIconButton from './ShellIconButton'
import {SESSIONS_DRAWER_ID, focusSessionsToggle} from './SessionsToggle'
import {openChat} from './ChatPanel'
import {ResizeHandle} from './PanelHost'
import {sessionSummary} from './chatState'
import {
  BAR_HEIGHT_PHONE,
  BAR_INSET,
  DRAWER_MENU_WIDTH,
  PANEL_BUTTON_DESKTOP,
  SESSIONS_DRAWER_WIDTH,
  SESSIONS_DRAWER_WIDTH_MAX,
  SESSIONS_DRAWER_WIDTH_MIN,
  TOP_BAR_HEIGHT_DESKTOP,
  TOUCH_TARGET,
  sessionsDrawerMetrics,
  sessionsDrawerWidthOf,
} from './shellLayout'


/**
 * The Sessions drawer (design/new/interface-shell.md §2.5, "Follow-up F",
 * #2497): a column on the left of a desktop (264px until its right edge is
 * dragged, Follow-up I, #2506), the whole screen on a phone. Drawn only
 * while open (the top bar's SessionsToggle, or its own collapse button).
 *
 * Sessions are what it lists (the owner, 2026-12-07: "sessions are primary,
 * can be grouped into projects, and models are indented/owned by a
 * session"). Its body starts with two rows, New (a session with no model,
 * in the group of the session it was started from, shown as the empty view
 * with the landing page's prompt box: EmptySession.jsx, Follow-up Z, #2551)
 * and Search;
 * then the projects and Recents, each listing sessions
 * (Components/Workspace/groupByProject.js#groupSessionsByProject says where
 * each sits). A session is a saved chat (assistSessions.js) holding one or
 * more models:
 *
 * - A session row has no icon (sessions are primary; models carry one): its
 *   label (the bld chip's summary of its chat, chatState.js#sessionSummary,
 *   or, with no messages yet, its first model's name) and its model count
 *   with a small model icon, which is a button that shows or hides its
 *   model list (Follow-up W, #2547). The open one is marked current. Group
 *   headers and session rows start at New's and Search's left edge
 *   (Follow-up I).
 * - Under the open session (or any session whose count opened its list),
 *   its models, indented, each with the model
 *   icon, subdued (light, italic, the secondary text colour: a part of the
 *   session, not a thing to pick); the one on screen is marked and is not a
 *   button, another one is a button that shows it. Then "Add model", which
 *   joins the next model opened to this session
 *   (assistForward.js#armAssistSessionJoin): the chat stays, and the view
 *   moves to it in-app.
 * - A workspace model no listed session holds (opened with no chat, or its
 *   chats deleted) is listed where the workspace keeps it, as a session of
 *   one model named after it, so every model stays reachable.
 * - A row's menu (Follow-up W): on a model's row, New session first (a
 *   session that starts with that model, Follow-up Z); Move to project >, a sub-menu of every
 *   project (its own checked), Remove from <its project> and New project
 *   (made, and the row moved into it); then Archive (Unarchive) and Delete.
 *   A session with no model has no Archive: it has no record to keep it.
 *   A project's menu: New session (a session with no model, listed there),
 *   Show > Archived and Delete project; Recents': Show >
 *   Archived. An archived row is listed only where its group shows them, or
 *   by a search, marked "Archived" (groupByProject.js has the rule). There
 *   is no New project row: a project is made from a session's menu.
 *
 * Opening goes through the hook ProjectsDrawer's rows use
 * (Components/Workspace/useWorkspaceDrawerActions.js): a row opens a model
 * with the in-app open, disarming a workspace capture first. On a phone the
 * drawer closes on any pick that takes the user somewhere.
 * - The Open dialog is ShellMounts', and recording the opened model is
 *   ShellMounts' ModelRecorder (useRecordOpenedModel). Both stay there, not
 *   here: this drawer is unmounted while closed, and the dialog, a cold
 *   `#open:` link and the recording must work with it closed.
 * - Removing a workspace entry closes its model as ProjectsDrawer's
 *   removals do (useRemoveWorkspaceEntries, #2455).
 *
 * Its own effect is focus (§3.4, the keyboard rules in Slice 6's notes): on
 * open, on both form factors, focus moves to its collapse button, its first
 * control (not the search field, whose keyboard would cover a phone's list).
 * On a close by Escape (here or on the toggle), by the toggle or by the
 * collapse button, or a phone's close on a pick, focus goes back to the
 * toggle; after "Add model" the Open dialog takes it and hands it back to
 * the toggle on a phone. A menu or dialog opened from inside takes its own
 * Escape first (BarDropdown and MUI's Dialog stop it), so one press closes
 * one thing.
 *
 * Its search text and Recents' collapse are ShellSlice's and the projects'
 * collapse is WorkspaceSlice's, so closing the drawer or crossing the phone
 * breakpoint keeps them. Both form factors are this one element with other
 * styles, so a resize doesn't remount what's in it.
 *
 * Over the canvas, not beside it: the viewer follows window resizes only
 * (§2.4), so on a desktop the column moves the bars and panels over but
 * covers the canvas's left edge, as ProjectsDrawer does under `workspace`.
 *
 * @return {ReactElement|null}
 */
export default function SessionsDrawer() {
  const isOpen = useStore((state) => state.isSessionsDrawerOpen)
  const isMobile = useIsMobile()
  // A closing drawer stays drawn for the length of the tween, on a desktop
  // only: a phone's is the whole screen and goes at once.
  const isTweening = useTweening(isOpen, isMobile || !canTween() ? 0 : SESSIONS_TWEEN_MS)
  const isLingering = isTweening && !isOpen
  // The drawer's own width, which its right edge resizes (Follow-up I).
  const width = useStore(sessionsDrawerWidthOf)
  const drawer = (isOpen || isLingering) ? <OpenSessionsDrawer/> : null
  // A lingering drawer is on its way out: it gives up focus as the close
  // commits and takes none back (`inert`). The top bar's Sessions button
  // returns in that same commit and takes focus only when nothing else
  // holds it (topBarButtons.js#useFocusOnReturn), so focus left on the
  // drawer's collapse button for the tween would never reach it. A layout
  // effect, so it runs before that hook's effect does.
  const clipRef = useRef(null)
  useLayoutEffect(() => {
    const active = document.activeElement
    if (isLingering && active instanceof HTMLElement && clipRef.current?.contains(active)) {
      active.blur()
    }
  }, [isLingering])
  // On a desktop the column opens and closes by its width (§3.2's bar
  // timing), so main and its bars slide over with it instead of jumping.
  // The drawer inside keeps its full width, so its rows don't reflow while
  // the clip moves. On a phone the same element is there but lays out
  // nothing (`display: contents`): one tree on both form factors, so the
  // drawer and its search field survive a resize across the breakpoint.
  return (
    <Box
      sx={isMobile ? {display: 'contents'} : {
        'height': '100%',
        'width': isOpen ? width : 0,
        // Clipped and eased only for the length of an open or a close. At
        // rest the column must follow a resize drag at once, and must not
        // clip the drawer's resize handle, which straddles its right edge.
        'overflow': isTweening ? 'hidden' : 'visible',
        'transition': isTweening ? `width ${SESSIONS_TWEEN_MS}ms cubic-bezier(0.4, 0, 0.2, 1)` : 'none',
        '@media (prefers-reduced-motion: reduce)': {transition: 'none'},
      }}
      data-testid='SessionsDrawer-Clip'
      ref={clipRef}
      inert={isLingering ? '' : undefined}
    >
      {drawer}
    </Box>
  )
}


/** A session with no model and nothing said, and the menus' item that starts one. */
const NEW_SESSION_LABEL = 'New session'


/**
 * @param {object} row a drawer row: a model row, or a session
 * @return {string|undefined} its model's in-app path (a session's first), if any
 */
function rowModelPath(row) {
  return row.kind === 'model' ? row.model.path : row.models[0]?.path
}


/** The drawer's open and close tween, the bars' own timing (§3.2). */
const SESSIONS_TWEEN_MS = 280


/**
 * @return {boolean} whether a tween may run: not under reduced motion, and
 *   not where the question can't be asked (no `matchMedia`), where a
 *   drawer that lingered would only be a drawer that closes late
 */
function canTween() {
  return typeof window.matchMedia === 'function' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}


/**
 * True for `ms` after `isOn` changes, either way: the length of the tween
 * the change starts. With `ms` 0 it is never true: the change is at once.
 *
 * @param {boolean} isOn
 * @param {number} ms
 * @return {boolean}
 */
function useTweening(isOn, ms) {
  const [wasOn, setWasOn] = useState(isOn)
  const [isTweening, setIsTweening] = useState(false)
  // Derived during render, not in an effect: an effect would leave one
  // commit between a close and the linger, and the drawer would unmount
  // and mount again in it.
  if (isOn !== wasOn) {
    setWasOn(isOn)
    setIsTweening(ms > 0)
  }
  useEffect(() => {
    if (!isTweening) {
      return undefined
    }
    const timer = setTimeout(() => setIsTweening(false), ms)
    return () => clearTimeout(timer)
    // `isOn` too: a change made mid-tween starts the time over.
  }, [isTweening, isOn, ms])
  return isTweening
}


/** @return {ReactElement} */
function OpenSessionsDrawer() {
  const setIsOpen = useStore((state) => state.setIsSessionsDrawerOpen)
  const query = useStore((state) => state.sessionsQuery)
  const setQuery = useStore((state) => state.setSessionsQuery)
  const isRecentsCollapsed = useStore((state) => state.isRecentsCollapsed)
  const setIsRecentsCollapsed = useStore((state) => state.setIsRecentsCollapsed)
  const workspaceProjects = useStore((state) => state.workspaceProjects)
  const ungroupedModels = useStore((state) => state.ungroupedModels)
  const expandedProjectIds = useStore((state) => state.expandedProjectIds)
  const toggleWorkspaceProjectExpanded = useStore((state) => state.toggleWorkspaceProjectExpanded)
  const removeWorkspaceProject = useStore((state) => state.removeWorkspaceProject)
  const removeWorkspaceModel = useStore((state) => state.removeWorkspaceModel)
  const addWorkspaceModel = useStore((state) => state.addWorkspaceModel)
  const addUngroupedModel = useStore((state) => state.addUngroupedModel)
  const removeUngroupedModel = useStore((state) => state.removeUngroupedModel)
  const disarmWorkspaceCapture = useStore((state) => state.disarmWorkspaceCapture)
  const setIsOpenModelVisible = useStore((state) => state.setIsOpenModelVisible)
  const isOpenEnabled = useStore((state) => state.isOpenEnabled)
  const openSaveModel = useStore((state) => state.openSaveModel)
  const isLocalOnScreen = useStore((state) => state.modelPath?.isUploadedFile === true)
  const setSnackMessage = useStore((state) => state.setSnackMessage)
  const sessionModelListOpen = useStore((state) => state.sessionModelListOpen)
  const setSessionModelListOpen = useStore((state) => state.setSessionModelListOpen)
  const archivedShownIn = useStore((state) => state.sessionsArchivedShownIn)
  const toggleArchivedShown = useStore((state) => state.toggleSessionsArchivedShown)
  const setWorkspaceModelArchived = useStore((state) => state.setWorkspaceModelArchived)
  // The New project dialog, opened from a session's Move to project: the
  // row it moves into the project made, or null while closed.
  const [newProjectFor, setNewProjectFor] = useState(null)
  const isMobile = useIsMobile()
  const width = useStore(sessionsDrawerWidthOf)
  const theme = useTheme()
  const location = useLocation()
  const removeEntries = useRemoveWorkspaceEntries()
  const actions = useWorkspaceDrawerActions()
  const currentModelPath = currentModelPathOf(location.pathname)
  const collapseRef = useRef(null)
  const isAssistOn = useExistInFeature('assist')
  const saved = useSavedChats(isAssistOn, currentModelPath)

  // Focus moves into the drawer when it opens, on both form factors: the
  // toggle comes after the drawer in the DOM, so with focus left on it Tab
  // would walk away from the drawer. To the collapse button, its first
  // control, not the search field, whose keyboard would cover a phone's
  // list. This mounts on open (SessionsDrawer draws it only while open), so
  // a resize while open leaves focus where it is.
  useEffect(() => {
    collapseRef.current?.focus()
  }, [])

  // A model's name: the workspace's label for its path when it lists it
  // (the name a model row had), else what sessionModelName finds.
  const workspaceEntries = [...workspaceProjects.flatMap((project) => project.models), ...ungroupedModels]
  const modelNameOf = (model) => {
    const entry = model.path ? workspaceEntries.find((m) => m.path === model.path) : undefined
    return entry ? workspaceModelLabel(entry) : sessionModelName(model)
  }
  // A session's model with no recorded path (a chat adopted from before
  // sessions recorded one, never shown since) is matched to the workspace's
  // entries by its identity, the key a route's model is opened under
  // (routes/modelKeyOfPath.ts), so it opens, is placed and hides its model
  // row like any other; the path is stored on the session when it is opened.
  const sessions = saved.sessions.map((session) => (session.models.every((m) => m.path) ? session : {
    ...session,
    models: session.models.map((m) => (m.path ? m : {...m, path: workspacePathOf(workspaceEntries, m.modelRoute)})),
  }))
  const grouping = {
    sessions,
    projects: workspaceProjects,
    ungrouped: ungroupedModels,
    expandedProjectIds,
    // The mocks' Recents: what was opened last is what is looked for.
    recentsOrder: RECENTS_NEWEST_FIRST,
    // A session with no model and nothing said is "New session".
    sessionLabelOf: (session) => session.summary ?? (session.models[0] ? modelNameOf(session.models[0]) : NEW_SESSION_LABEL),
    modelNameOf,
    workspaceLabelOf: workspaceModelLabel,
    isRecentsCollapsed,
  }
  const groups = groupSessionsByProject({...grouping, query, showArchivedIn: archivedShownIn})
  // Where each session sits whatever the search and the Show > Archived
  // toggles show: New places its session by the open one's, which a search
  // may have filtered out, or which may be archived and hidden.
  const placed = groupSessionsByProject({...grouping, showArchivedIn: true})
  // Every size and space in the drawer (Follow-up O, #2520).
  const metrics = sessionsDrawerMetrics(isMobile)
  const buttonSize = isMobile ? TOUCH_TARGET : PANEL_BUTTON_DESKTOP
  const menuItemSx = isMobile ? {minHeight: TOUCH_TARGET} : {}

  const close = () => {
    setIsOpen(false)
    focusSessionsToggle()
  }
  // A phone's drawer is the whole screen, so a pick that takes the user
  // somewhere (a model, a chat, the Open dialog) closes it (§2.5). Focus
  // goes to the toggle rather than to the body with the removed row.
  const closeOnPhone = () => {
    if (isMobile) {
      close()
    }
  }
  // Every drawer action but Add model forgets an armed one: the dialog
  // closes before a file is picked, so its close can't tell a cancel from a
  // pick (ProjectsDrawer.jsx says the same of the workspace capture), and a
  // join left armed would pull an unrelated model into the session.
  const openModel = (path) => {
    disarmAssistSessionJoin()
    // The model behind a session with no model, picked, joins it too, though
    // no route changes: the open is noted by navigateToModel
    // (app/modelOpenSignal.js; Follow-up Z).
    actions.openModel(path)
    closeOnPhone()
  }
  // Where the session on screen sits ('' for Recents), for New: read from
  // the unsearched grouping, so a search that hides it changes nothing.
  const currentPlace = (() => {
    const isCurrent = (row) => row.kind === 'session' && row.session.key === saved.currentKey
    const group = placed.projects.find((g) => g.rows.some(isCurrent))
    if (group) {
      return group.project.id
    }
    return placed.recents.rows.some(isCurrent) ? '' : undefined
  })()
  // New (Follow-up Z, #2551; the owner, 2026-12-08): a session with no
  // model, shown as the empty view over the canvas (EmptySession.jsx: the
  // landing page's prompt box and its ways to open a model), not a chat on
  // the model on screen. The first model opened joins it
  // (assistForward.js). It lands in the group of the session it was started
  // from; with no model to be placed by, that place is held on it. The chat
  // isn't opened: the empty view's prompt box is where to type, and on a
  // phone nothing takes focus, so no keyboard comes up on its own. One
  // already open is closed, since it would cover the view (a sheet on a
  // phone); it opens again when a held message is sent (EmptySession.jsx).
  // A start with a model (`modelRoute`) shows no empty view, and its caller
  // opens the chat.
  const startEmpty = (projectId, {modelRoute = null} = {}) => {
    disarmAssistSessionJoin()
    if (!startEmptyAssistSession({scope: saved.scope, projectId, modelRoute})) {
      return false
    }
    if (modelRoute === null) {
      useStore.getState().setIsBotVisible(false)
    }
    hostedSettingsView.set(false)
    closeOnPhone()
    return true
  }
  // With in-app model navigation off (the `disableSpaModelNav` rollback or
  // its per-session kill switch, utils/spaModelNavMode.js), every open is a
  // page load, and a session with no model lives only in this page's memory
  // (assistEmptySessions.js): typed into, then given a model, it would be
  // gone with the page, the typed text with it, and nothing would say so.
  // So there no session with no model is ever started: New, and a project's
  // New session, are what New was before Follow-up Z, a new chat on the
  // model on screen, and a model row's New session is offered only for the
  // model on screen, which needs no open.
  const isInAppNav = isSpaModelNavOn()
  // The pre-Follow-up Z New: an empty chat on the model on screen, opened
  // with its input focused, listed in `place` ('' for Recents; undefined
  // for wherever its model puts it). Stored on it only when its model alone
  // wouldn't place it there (groupByProject.js).
  const startOnScreen = (place) => {
    disarmAssistSessionJoin()
    const naturalPlace = workspaceProjects.find((project) =>
      project.models.some((m) => m.path === currentModelPath))?.id ?? ''
    const placement = place === undefined || place === naturalPlace ?
      {} : {projectId: place === '' ? null : place}
    if (!startNewAssistSession({modelRoute: saved.modelRoute, scope: saved.scope, ...placement})) {
      return false
    }
    hostedSettingsView.set(false)
    closeOnPhone()
    openChat({focus: true})
    return true
  }
  const newSession = () => {
    if (!isInAppNav) {
      startOnScreen(currentPlace)
      return
    }
    startEmpty(currentPlace === undefined || currentPlace === '' ? null : currentPlace)
  }
  // A project's New session (Follow-up Z): a session with no model, listed
  // in that project, which is expanded so its row shows.
  const newSessionIn = (project) => {
    const isStarted = isInAppNav ? startEmpty(project.id) : startOnScreen(project.id)
    if (isStarted && !expandedProjectIds.includes(project.id)) {
      toggleWorkspaceProjectExpanded(project.id)
    }
  }
  // A model row's New session (Follow-up Z): a session that starts with
  // that model, listed where the row is (its project, or Recents). The
  // model on screen joins at once; another one is opened in the app, through
  // the in-app model switch, and joins when it is ready.
  const newSessionWith = (row, place) => {
    const path = rowModelPath(row)
    if (!path) {
      return
    }
    // The model on screen by its route, as the other rows tell it; its key
    // is then the one the session is attached under.
    const isOnScreen = path === currentModelPath && saved.modelRoute !== null
    if (!isInAppNav) {
      // Offered only on the model on screen here (see `isInAppNav`).
      if (isOnScreen) {
        startOnScreen(place)
      }
      return
    }
    const modelRoute = isOnScreen ? saved.modelRoute : keyOfPath(path)
    if (!modelRoute || !startEmpty(place === '' ? null : place, {modelRoute})) {
      return
    }
    if (!isOnScreen) {
      actions.openModel(path)
    }
    openChat({focus: !isMobile})
  }
  // A session: shown in the bld chat, which opens. When none of its models
  // is on screen, the one it last showed (else its first) opens in the app,
  // and the chat shows it once that model's chat attaches (assistForward.js
  // keeps the intent). A chat saved before its model's route was known (one
  // from before sessions, not shown since) can't be reopened: say so.
  const openSession = (session) => {
    const result = switchAssistSession(session.key)
    if (result === 'refused') {
      return
    }
    if (result === 'otherModel') {
      const target = assistSessionReopenModel(session)
      if (!target?.path) {
        // In no project and not in Recents either: nothing to open it from.
        setSnackMessage({text: `Open ${modelNameOf(target ?? session)} to see this chat`, autoDismiss: true})
        return
      }
      noteAssistSessionModelPath(session.key, target.modelRoute, target.path)
      actions.openModel(target.path)
    }
    hostedSettingsView.set(false)
    closeOnPhone()
    if (isEmptyAssistSessionKey(session.key)) {
      // A session with no model shows the empty view, which the chat covers.
      useStore.getState().setIsBotVisible(false)
      return
    }
    openChat({focus: !isMobile})
  }
  // One of the open session's models: shown, and the chat stays this
  // session's on it (it holds that model: assistForward.js's attach rule).
  const showSessionModel = (model) => {
    if (model.modelRoute === saved.modelRoute) {
      return
    }
    if (!model.path) {
      setSnackMessage({text: `Open ${modelNameOf(model)} to see it here`, autoDismiss: true})
      return
    }
    noteAssistSessionModelPath(saved.currentKey, model.modelRoute, model.path)
    actions.openModel(model.path)
    closeOnPhone()
  }
  // Add model: the next model opened joins the session on screen. The
  // workspace capture is disarmed, so the model isn't also filed into a
  // project; ModelRecorder records it in Recents as any opened model, where
  // the session holding it hides its row. On a phone the toggle takes focus
  // BEFORE the dialog opens: MUI's dialog hands focus back on close to
  // whatever had it as it opened, and the row is gone with the drawer by
  // then. On a desktop the drawer stays and the row gets it back.
  const addModel = () => {
    // Under a session with no model, any model opened joins it: no arming.
    if (!saved.isEmptyCurrent && !armAssistSessionJoin()) {
      return
    }
    disarmWorkspaceCapture()
    closeOnPhone()
    setIsOpenModelVisible(true)
  }
  // A workspace model, moved where the workspace keeps it. An archived one
  // stays archived (Follow-up W): Recents → project moves the entry itself,
  // and the other moves carry the flag to the new entry.
  const moveModelRow = (row, projectId) => {
    const {model} = row
    if (row.projectId === projectId) {
      return
    }
    if (row.projectId === null) {
      actions.addToProject(model.id, projectId)
      return
    }
    removeWorkspaceModel(row.projectId, model.id)
    const entry = {label: model.label, path: model.path, archived: model.archived === true}
    if (projectId === null) {
      addUngroupedModel(entry)
    } else {
      addWorkspaceModel(projectId, entry)
    }
  }
  // Removes every workspace entry of these paths, closing a model no entry
  // holds then.
  const removeModels = (paths) => {
    const {workspaceProjects: projectsNow, ungroupedModels: ungroupedNow} = useStore.getState()
    for (const project of projectsNow) {
      for (const model of project.models) {
        if (paths.includes(model.path)) {
          removeWorkspaceModel(project.id, model.id)
        }
      }
    }
    for (const model of ungroupedNow) {
      if (paths.includes(model.path)) {
        removeUngroupedModel(model.id)
      }
    }
    removeEntries(paths, currentModelPath)
  }
  const deleteRow = (row) => {
    disarmAssistSessionJoin()
    if (row.kind === 'model') {
      removeModels([row.model.path])
      return
    }
    deleteAssistSession(row.session.key)
    // A session with no messages looks like its model: deleting only the
    // chat would bring the same row back (the open one restarts empty), so
    // its models go from the workspace too, as a model row's would. (A
    // session with no model has none to remove.)
    if (row.session.summary === null && row.models.length > 0) {
      removeModels(row.models.map((model) => model.path).filter(Boolean))
    }
  }
  const moveRow = (row, projectId) => {
    disarmAssistSessionJoin()
    if (row.kind === 'model') {
      moveModelRow(row, projectId)
    } else {
      moveAssistSession(row.session.key, projectId)
    }
  }
  // Archive (Follow-up W, #2547): hides the row, nothing more; it doesn't
  // move it, and the session on screen stays on screen (no switch, no
  // navigation, its model not closed). Written to the record the row's
  // flag is read from (groupByProject.js): a model row's workspace
  // entries; a never-stored session's too, as it stands in its model's
  // row's place with no record of its own (one listed with no entry, a
  // model the workspace doesn't keep, is stored with the flag instead); a
  // stored session's saved-chat row. Unarchive also clears the flag on the
  // entries of a stored session's models: its row took the flag from one
  // of them when first stored (assistForward.js#noteRow), and an entry
  // left archived would hide the model's own row again once the session
  // no longer holds it (deleted, or an empty chat not on screen).
  const archiveRow = (row, isArchived) => {
    disarmAssistSessionJoin()
    if (row.kind === 'model') {
      setWorkspaceModelArchived(row.model.path, isArchived)
      return
    }
    const firstPath = row.models[0]?.path
    if (row.session.isUnsaved && firstPath && workspaceEntries.some((m) => m.path === firstPath)) {
      setWorkspaceModelArchived(firstPath, isArchived)
      return
    }
    archiveAssistSession(row.session.key, isArchived)
    if (!isArchived) {
      for (const path of new Set(row.models.map((model) => model.path))) {
        if (workspaceEntries.some((m) => m.path === path && m.archived === true)) {
          setWorkspaceModelArchived(path, false)
        }
      }
    }
  }
  // A model under a session that isn't the open one (its list opened by
  // its count): the session is shown on that model. With the model on
  // screen and held by the session, the switch shows it at once; else the
  // model opens in-app and the chat shows the session as it attaches.
  const showModelOfSession = (session, model) => {
    if (!model.path) {
      setSnackMessage({text: `Open ${modelNameOf(model)} to see it here`, autoDismiss: true})
      return
    }
    const result = switchAssistSession(session.key, {modelRoute: model.modelRoute})
    if (result === 'refused') {
      return
    }
    if (model.modelRoute !== saved.modelRoute) {
      noteAssistSessionModelPath(session.key, model.modelRoute, model.path)
      actions.openModel(model.path)
    }
    hostedSettingsView.set(false)
    closeOnPhone()
    openChat({focus: !isMobile})
  }
  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
    }
  }

  // The open session's row, or a model's row while its model is on screen
  // with no chat attached (the assistant still loading, or off). Not while
  // a session with no model is shown: the model behind it is not that
  // session's (Follow-up Z).
  const isRowCurrent = (row) => (row.kind === 'session' && row.session.key === saved.currentKey) ||
    (row.kind === 'model' && row.model.path === currentModelPath && !saved.isEmptyCurrent)
  // A row's menu (the owner, 2026-12-08, after the Claude app's session
  // menu): Move to project >, then Archive (Unarchive on an archived row)
  // and Delete. The fly-out lists every project, the row's own checked,
  // then, below a divider, Remove from <its project> (to Recents) while it
  // is in one, and New project, which moves it into the project it makes.
  // A row's Export GLB… and, for a local file, Save to GitHub… (Follow-up
  // AJ, #2598), after New session: on the row marked as on screen only
  // (isRowCurrent), since the Save dialog acts on the model on screen;
  // another row's model would have to be opened first. Never while a
  // session with no model is shown: its row is current, but the model
  // still loaded behind it (EmptySession keeps it as the backdrop) is the
  // session left, and the dialog would save or export that one. The dialog
  // is ShellMounts' and is mounted while Open is enabled.
  const saveMenuItems = (row, onClose) => {
    if (!isOpenEnabled || saved.isEmptyCurrent || !isRowCurrent(row)) {
      return []
    }
    const item = (key, tab, label, testId) => (
      <MenuItem
        key={key}
        onClick={() => {
          onClose()
          // As every drawer action but Add model (see openModel): a save
          // goes on to open the saved model, which an armed join would take.
          disarmAssistSessionJoin()
          closeOnPhone()
          openSaveModel(tab)
        }}
        sx={menuItemSx}
        data-testid={testId}
      >
        <ListItemText>{label}</ListItemText>
      </MenuItem>
    )
    return [
      item('export', SAVE_TAB_EXPORT, MSG_EXPORT_GLB, 'SessionsDrawer-SessionMenu-ExportGlb'),
      ...(isLocalOnScreen ? [item('save', SAVE_TAB_GITHUB, MSG_SAVE_TO_GITHUB, 'SessionsDrawer-SessionMenu-SaveToGitHub')] : []),
    ]
  }
  const rowMenuItems = (row, place) => (onClose) => {
    const current = workspaceProjects.find((project) => project.id === place)
    const isEmptySession = row.kind === 'session' && isEmptyAssistSessionKey(row.session.key)
    // A model's own row, or a session of one model with nothing said in it:
    // the model on screen's never-stored session in its row's place, or the
    // stored empty chat a Delete leaves it with. Either is that model's row
    // to the user until something is said.
    const isModelRow = row.kind === 'model' || row.session.isUnsaved === true ||
      (!isEmptySession && row.session.summary === null && row.session.models?.length === 1)
    // Under the rollback, only the model on screen's (see `isInAppNav`).
    const isNewSessionOffered = isInAppNav || (rowModelPath(row) === currentModelPath && saved.modelRoute !== null)
    return [
      ...(isModelRow && isAssistOn && isNewSessionOffered ? [
        <MenuItem
          key='newSession'
          onClick={() => {
            onClose()
            newSessionWith(row, place)
          }}
          disabled={!saved.scope || saved.isUndoPending}
          sx={menuItemSx}
          data-testid='SessionsDrawer-SessionMenu-NewSession'
        >
          <ListItemText>{NEW_SESSION_LABEL}</ListItemText>
        </MenuItem>,
      ] : []),
      ...saveMenuItems(row, onClose),
      <SubmenuItem
        key='move'
        label='Move to project'
        onCloseAll={onClose}
        testId='SessionsDrawer-SessionMenu-MoveTo'
        items={(closeAll) => [
          ...workspaceProjects.map((project) => (
            <CheckMenuItem
              key={project.id}
              role='menuitemradio'
              isChecked={project.id === place}
              label={project.name}
              onClick={() => {
                closeAll()
                moveRow(row, project.id)
              }}
              data-testid={`SessionsDrawer-SessionMenu-Project-${project.id}`}
            />
          )),
          ...(workspaceProjects.length > 0 ? [<Divider key='divider'/>] : []),
          ...(current ? [
            <MenuItem
              key='remove'
              onClick={() => {
                closeAll()
                moveRow(row, null)
              }}
              sx={menuItemSx}
              data-testid='SessionsDrawer-SessionMenu-RemoveFromProject'
            >
              <ListItemText primaryTypographyProps={{noWrap: true}}>{`Remove from ${current.name}`}</ListItemText>
            </MenuItem>,
          ] : []),
          <MenuItem
            key='new'
            onClick={() => {
              closeAll()
              disarmAssistSessionJoin()
              setNewProjectFor(row)
            }}
            sx={menuItemSx}
            data-testid='SessionsDrawer-SessionMenu-NewProject'
          >
            <ListItemText>New project</ListItemText>
          </MenuItem>,
        ]}
      />,
      <Divider key='divider'/>,
      // A session with no model has no record to keep it archived in
      // (assistEmptySessions.js): left with nothing held it is gone anyway.
      ...(isEmptySession ? [] : [
        <MenuItem
          key='archive'
          onClick={() => {
            onClose()
            archiveRow(row, !row.isArchived)
          }}
          sx={menuItemSx}
          data-testid='SessionsDrawer-SessionMenu-Archive'
        >
          <ListItemText>{row.isArchived ? 'Unarchive' : 'Archive'}</ListItemText>
        </MenuItem>,
      ]),
      <MenuItem
        key='delete'
        onClick={() => {
          onClose()
          deleteRow(row)
        }}
        sx={menuItemSx}
        data-testid='SessionsDrawer-SessionMenu-Delete'
      >
        <ListItemText>Delete</ListItemText>
      </MenuItem>,
    ]
  }
  // A group's menu: Show > Archived (Follow-up W), its own per group.
  const showArchivedItem = (place, testId, onClose) => (
    <SubmenuItem
      key='show'
      label='Show'
      onCloseAll={onClose}
      testId={`${testId}-Show`}
      items={(closeAll) => [
        <CheckMenuItem
          key='archived'
          role='menuitemcheckbox'
          isChecked={archivedShownIn.includes(place)}
          label='Archived'
          onClick={() => {
            closeAll()
            toggleArchivedShown(place)
          }}
          data-testid={`${testId}-ShowArchived`}
        />,
      ]}
    />
  )
  // A group with nothing to list: says whether it holds archived rows.
  const emptyGroupText = (hiddenArchived) => (
    <Typography
      variant='body2'
      color='text.secondary'
      noWrap
      sx={{
        height: metrics.sessionRowHeight,
        lineHeight: `${metrics.sessionRowHeight}px`,
        fontSize: metrics.textSize,
        px: `${metrics.sessionPadX}px`,
      }}
      data-testid='SessionsDrawer-ProjectEmpty'
    >
      {hiddenArchived > 0 ? 'Only archived sessions.' : 'No sessions yet.'}
    </Typography>
  )

  const renderRow = (row, place) => {
    const isOpenSession = row.kind === 'session' && row.session.key === saved.currentKey
    const isCurrent = isRowCurrent(row)
    const key = row.kind === 'session' ? row.session.key : `model-${row.model.id}`
    const count = row.models.length
    // A session's model list: open for the open session, closed for the
    // rest, unless its count was clicked (ShellSlice
    // `sessionModelListOpen`, Follow-up W). A model row has no list.
    const override = row.kind === 'session' ? sessionModelListOpen[row.session.key] : undefined
    const isListOpen = row.kind === 'session' && (override ?? isOpenSession)
    const listId = row.kind === 'session' ? `SessionsDrawer-Models-${encodeURIComponent(row.session.key)}` : undefined
    const archivedHint = row.isArchived ? <ArchivedHint metrics={metrics}/> : null
    return (
      <React.Fragment key={key}>
        <DrawerRow
          label={row.label}
          onClick={() => (row.kind === 'session' ? openSession(row.session) : openModel(row.model.path))}
          isCurrent={isCurrent}
          isSecondary={row.isArchived}
          metrics={metrics}
          kind='session'
          detail={row.kind === 'session' ? archivedHint : <>{archivedHint}<ModelCount count={count} metrics={metrics}/></>}
          data-testid='SessionsDrawer-Session'
          data-model-only={row.kind === 'model' ? 'true' : undefined}
          data-archived={row.isArchived ? 'true' : undefined}
          end={
            <>
              {row.kind === 'session' && (
                <ModelCountButton
                  count={count}
                  sessionLabel={row.label}
                  isExpanded={isListOpen}
                  onToggle={() => setSessionModelListOpen(row.session.key, !isListOpen)}
                  listId={listId}
                  metrics={metrics}
                  buttonSize={buttonSize}
                />
              )}
              <RowMenu
                label={`Actions for ${row.label}`}
                buttonSize={buttonSize}
                items={rowMenuItems(row, place)}
              />
            </>
          }
        />
        {isListOpen && (
          <Stack
            id={listId}
            role='group'
            aria-label={`Models of ${row.label}`}
            sx={{gap: `${metrics.rowGap}px`}}
            data-testid='SessionsDrawer-SessionModels'
          >
            {row.models.map((model) => {
              // The model on screen, under the open session, is marked and
              // is not a button: there is nothing to do with it here
              // (showSessionModel would return). Under another session
              // every model is a button that shows that session on it.
              const isOnScreen = isOpenSession && model.modelRoute === saved.modelRoute
              let onClick
              if (isOpenSession) {
                onClick = isOnScreen ? undefined : () => showSessionModel(model)
              } else {
                onClick = () => showModelOfSession(row.session, model)
              }
              return (
                <DrawerRow
                  key={model.modelRoute ?? model.path}
                  label={modelNameOf(model)}
                  // The name's colour (it inherits the row's) at a size matched
                  // to the text, so it weighs what the light name does (#2520).
                  icon={<ModelIcon sx={{fontSize: metrics.modelIconSize}} data-testid='SessionsDrawer-ModelIcon'/>}
                  onClick={onClick}
                  isCurrent={isOnScreen}
                  isMarkOnly
                  isSubdued
                  metrics={metrics}
                  kind='model'
                  data-testid='SessionsDrawer-SessionModel'
                />
              )
            })}
            {/* Add model joins the next model opened to the session on
                screen (armAssistSessionJoin), so only under that one. */}
            {isOpenSession && isOpenEnabled && !groups.isSearching && (
              <DrawerRow
                label='Add model'
                icon={<AddIcon sx={{fontSize: metrics.modelIconSize}}/>}
                onClick={addModel}
                metrics={metrics}
                kind='model'
                isSecondary
                data-testid='SessionsDrawer-AddModel'
              />
            )}
          </Stack>
        )}
      </React.Fragment>
    )
  }

  const shell = theme.palette.secondary
  const headerHeight = isMobile ? BAR_HEIGHT_PHONE : TOP_BAR_HEIGHT_DESKTOP
  return (
    <Box
      component='nav'
      id={SESSIONS_DRAWER_ID}
      aria-label='Sessions'
      onKeyDown={onKeyDown}
      sx={{
        // Positioned so it paints over the canvas (#viewer-container is
        // positioned and comes first; ProjectsDrawer's rail says the same).
        position: isMobile ? 'fixed' : 'relative',
        ...(isMobile ?
          {inset: 0, width: '100vw', zIndex: theme.zIndex.drawer} :
          {width, height: '100%'}),
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: shell.workspaceBackground,
        borderRight: `1px solid ${shell.workspaceBorder}`,
      }}
      data-testid='SessionsDrawer'
    >
      <Stack
        direction='row'
        alignItems='center'
        sx={{
          height: headerHeight,
          flexShrink: 0,
          px: `${BAR_INSET}px`,
          gap: `${BAR_INSET}px`,
          backgroundColor: shell.workspacePaper,
          borderBottom: `1px solid ${shell.workspaceEdge}`,
        }}
      >
        {/* The theme's text colour, inherited from ShellRoot (Follow-up I):
            the header's paper is dark in the night theme. */}
        <Typography
          variant='body1'
          component='h2'
          sx={{
            fontWeight: theme.typography.fontWeightMedium,
            fontSize: metrics.titleSize,
            lineHeight: `${metrics.titleLineHeight}px`,
            pl: `${metrics.titlePadStart}px`,
            flexGrow: 1,
          }}
          noWrap
          data-testid='SessionsDrawer-Title'
        >
          Sessions
        </Typography>
        <ShellIconButton
          ref={collapseRef}
          label='Collapse sessions'
          onClick={close}
          size={isMobile ? TOUCH_TARGET : headerHeight - (2 * BAR_INSET)}
          data-testid='SessionsDrawer-Collapse'
        >
          <ViewSidebarIcon className='icon-share'/>
        </ShellIconButton>
      </Stack>
      <Stack
        sx={{
          flexShrink: 0,
          gap: `${metrics.rowGap}px`,
          px: `${metrics.listPadX}px`,
          pt: `${metrics.listPadTop}px`,
          pb: `${metrics.searchGapBelow}px`,
        }}
        data-testid='SessionsDrawer-Top'
      >
        {isAssistOn && (
          <DrawerRow
            label='New'
            aria-label='New session'
            icon={<AddIcon sx={{fontSize: metrics.actionIconSize, color: 'action.active'}}/>}
            onClick={newSession}
            // No model needed: New starts a session with none (Follow-up Z),
            // unless in-app navigation is off, where it is a chat on the
            // model on screen (see `isInAppNav`).
            disabled={!saved.scope || saved.isUndoPending || (!isInAppNav && !saved.modelRoute)}
            metrics={metrics}
            kind='action'
            data-testid='SessionsDrawer-New'
          />
        )}
        <Stack
          direction='row'
          alignItems='center'
          sx={{
            height: metrics.actionRowHeight,
            pl: `${metrics.actionPadStart}px`,
            pr: `${metrics.actionPadEnd}px`,
            gap: `${metrics.actionGap}px`,
          }}
          data-testid='SessionsDrawer-SearchRow'
        >
          <SearchIcon sx={{fontSize: metrics.actionIconSize, color: 'action.active'}}/>
          <InputBase
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder='Search'
            inputProps={{'aria-label': 'Search sessions', 'data-testid': 'SessionsDrawer-Search'}}
            sx={{flexGrow: 1, height: metrics.actionRowHeight, fontSize: metrics.textSize, lineHeight: `${metrics.lineHeight}px`}}
          />
        </Stack>
      </Stack>
      <Stack
        sx={{
          flexGrow: 1,
          minHeight: 0,
          overflowY: 'auto',
          gap: `${metrics.rowGap}px`,
          px: `${metrics.listPadX}px`,
          pb: `${metrics.listPadBottom}px`,
        }}
        data-testid='SessionsDrawer-List'
      >
        {groups.projects.map(({project, isExpanded, rows, hiddenArchived}) => (
          <Group
            key={project.id}
            name={project.name}
            isExpanded={isExpanded}
            isSearching={groups.isSearching}
            onToggle={() => toggleWorkspaceProjectExpanded(project.id)}
            metrics={metrics}
            buttonSize={buttonSize}
            testId={`SessionsDrawer-Project-${project.id}`}
            // New project is gone from here (Follow-up W): a project is
            // made from a session's Move to project, which moves it in.
            menu={(onClose) => [
              // New session first, as on a model's row (Follow-up Z).
              ...(isAssistOn ? [
                <MenuItem
                  key='newSession'
                  onClick={() => {
                    onClose()
                    newSessionIn(project)
                  }}
                  disabled={!saved.scope || saved.isUndoPending || (!isInAppNav && !saved.modelRoute)}
                  sx={menuItemSx}
                  data-testid='SessionsDrawer-ProjectMenu-NewSession'
                >
                  <ListItemText>{NEW_SESSION_LABEL}</ListItemText>
                </MenuItem>,
              ] : []),
              showArchivedItem(project.id, `SessionsDrawer-Project-${project.id}`, onClose),
              <MenuItem
                key='delete'
                onClick={() => {
                  onClose()
                  disarmAssistSessionJoin()
                  // Its models leave the workspace and close, as before
                  // sessions; its sessions stay, placed by their first
                  // model (a stored projectId naming no project counts as
                  // none: groupByProject.js), so in Recents unless that
                  // model is filed in another project.
                  removeWorkspaceProject(project.id)
                  removeEntries(project.models.map((model) => model.path), currentModelPath)
                }}
                sx={menuItemSx}
                data-testid='SessionsDrawer-ProjectMenu-Delete'
              >
                <ListItemText>Delete project</ListItemText>
              </MenuItem>,
            ]}
          >
            {rows.length === 0 && !groups.isSearching ?
              emptyGroupText(hiddenArchived) :
              rows.map((row) => renderRow(row, project.id))}
          </Group>
        ))}
        {/* Drawn while it holds anything, archived rows hidden or not, so
            its Show > Archived is always there to find them. */}
        {(groups.recents.rows.length > 0 || groups.recents.hiddenArchived > 0) && (
          <Group
            name='Recents'
            isExpanded={groups.recents.isExpanded}
            isSearching={groups.isSearching}
            onToggle={() => setIsRecentsCollapsed(!isRecentsCollapsed)}
            metrics={metrics}
            buttonSize={buttonSize}
            testId='SessionsDrawer-Recents'
            menu={(onClose) => [showArchivedItem('', 'SessionsDrawer-Recents', onClose)]}
          >
            {groups.recents.rows.length === 0 ?
              emptyGroupText(groups.recents.hiddenArchived) :
              groups.recents.rows.map((row) => renderRow(row, ''))}
          </Group>
        )}
        {groups.isSearching && groups.isEmpty && (
          <Typography
            variant='body2'
            color='text.secondary'
            sx={{px: `${metrics.sessionPadX}px`, py: 1, fontSize: metrics.textSize}}
            data-testid='SessionsDrawer-NoMatch'
          >
            No sessions match.
          </Typography>
        )}
        {!groups.isSearching && groups.isEmpty && workspaceProjects.length === 0 && (
          <Typography
            variant='body2'
            color='text.secondary'
            sx={{px: `${metrics.sessionPadX}px`, py: 1, fontSize: metrics.textSize}}
            data-testid='SessionsDrawer-Empty'
          >
            No sessions yet.
          </Typography>
        )}
      </Stack>
      <Stack
        direction='row'
        alignItems='center'
        sx={{
          flexShrink: 0,
          p: `${BAR_INSET}px`,
          backgroundColor: shell.workspacePaper,
          borderTop: `1px solid ${shell.workspaceEdge}`,
        }}
        data-testid='SessionsDrawer-Foot'
      >
        <BldrsMenu isMobile={isMobile}/>
      </Stack>
      <NewProjectDialog
        isOpen={newProjectFor !== null}
        onClose={() => setNewProjectFor(null)}
        onCreated={(projectId) => {
          if (newProjectFor) {
            moveRow(newProjectFor, projectId)
          }
        }}
      />
      {!isMobile && (
        // Its right edge resizes it, as the chat's does (Follow-up I): the
        // drawer is a column in ShellRoot's row, so main and its bars start
        // right of whatever width it is dragged to. A phone's is the screen.
        <ResizeHandle
          title='Sessions'
          column={PANEL_COLUMN_SESSIONS}
          edge='right'
          defaultWidth={SESSIONS_DRAWER_WIDTH}
          minWidth={SESSIONS_DRAWER_WIDTH_MIN}
          maxWidth={SESSIONS_DRAWER_WIDTH_MAX}
          hasOwnLimits
        />
      )}
    </Box>
  )
}


/**
 * A session's model count, at the right of its row: a small model icon and
 * the number, read as "2 models". The icon first, as the mocks draw it, in
 * the number's colour and at its size (Follow-up O, #2520).
 *
 * @property {number} count How many models the session holds
 * @property {object} metrics shellLayout.js#sessionsDrawerMetrics
 * @return {ReactElement}
 */
function ModelCount({count, metrics}) {
  return (
    <Stack
      direction='row'
      alignItems='center'
      component='span'
      aria-label={modelCountText(count)}
      role='img'
      sx={{gap: `${metrics.countGap}px`, flexShrink: 0, color: 'text.secondary'}}
      data-testid='SessionsDrawer-ModelCount'
    >
      <CountContent count={count} metrics={metrics}/>
    </Stack>
  )
}


/**
 * A session's model count as a button that shows or hides its model list
 * (the owner, 2026-12-08: "toggle the model sub-listing (including + Add
 * model) open/closed by clicking on the model count icon"; Follow-up W,
 * #2547). The same icon and number as {@link ModelCount}, beside the row's
 * own button rather than inside it (a button can't hold one), so a click
 * on it never opens the session. Its name says what it does and how many
 * ("Show 2 models of Roof"), and `aria-expanded` whether the list is open.
 * A touch target on a phone, the row's icon buttons' size on a desktop.
 *
 * @property {number} count How many models the session holds
 * @property {string} sessionLabel The session's label, for the name
 * @property {boolean} isExpanded Whether its list is shown
 * @property {Function} onToggle Opens or closes the list
 * @property {string} [listId] The list's id while shown, for `aria-controls`
 * @property {object} metrics shellLayout.js#sessionsDrawerMetrics
 * @property {number} buttonSize The row's icon buttons' size
 * @return {ReactElement}
 */
function ModelCountButton({count, sessionLabel, isExpanded, onToggle, listId, metrics, buttonSize}) {
  const theme = useTheme()
  return (
    <ButtonBase
      onClick={onToggle}
      aria-expanded={isExpanded}
      aria-controls={isExpanded ? listId : undefined}
      aria-label={`${isExpanded ? 'Hide' : 'Show'} ${modelCountText(count)} of ${sessionLabel}`}
      title={isExpanded ? 'Hide models' : 'Show models'}
      sx={{
        'flexShrink': 0,
        'height': buttonSize,
        'minWidth': buttonSize,
        'px': 0.5,
        'gap': `${metrics.countGap}px`,
        'color': 'text.secondary',
        'borderRadius': `${theme.shape.borderRadius}px`,
        '&:hover': {backgroundColor: theme.palette.action.hover},
        '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-2px'},
      }}
      data-testid='SessionsDrawer-ModelCount'
    >
      <CountContent count={count} metrics={metrics}/>
    </ButtonBase>
  )
}


/**
 * @param {number} count
 * @return {string} "1 model", "2 models"
 */
function modelCountText(count) {
  return count === 1 ? '1 model' : `${count} models`
}


/**
 * The count's box and number, read by its container's name.
 *
 * @property {number} count How many models
 * @property {object} metrics shellLayout.js#sessionsDrawerMetrics
 * @return {ReactElement}
 */
function CountContent({count, metrics}) {
  return (
    <>
      <ModelIcon sx={{fontSize: metrics.countIconSize}} aria-hidden data-testid='SessionsDrawer-CountIcon'/>
      <Typography
        component='span'
        sx={{fontSize: metrics.smallTextSize, lineHeight: `${metrics.lineHeight}px`, fontVariantNumeric: 'tabular-nums'}}
        aria-hidden
        data-testid='SessionsDrawer-CountNumber'
      >
        {count}
      </Typography>
    </>
  )
}


/**
 * The mark on an archived row (Follow-up W, #2547), listed by Show >
 * Archived or a search: the word, in the count's small size and the
 * secondary colour, before the count. Inside the row's button, so its
 * name says it too.
 *
 * @property {object} metrics shellLayout.js#sessionsDrawerMetrics
 * @return {ReactElement}
 */
function ArchivedHint({metrics}) {
  return (
    <Typography
      component='span'
      noWrap
      sx={{fontSize: metrics.smallTextSize, lineHeight: `${metrics.lineHeight}px`, color: 'text.secondary', flexShrink: 0}}
      data-testid='SessionsDrawer-ArchivedHint'
    >
      Archived
    </Typography>
  )
}


/**
 * A group: its header (the collapse button, which is the caret then the
 * uppercase name, and a More menu when it has one) and, while expanded, its
 * rows. The caret is on the left of the name, as the mocks draw it
 * (Follow-up O, #2520; Follow-up I had it after the name): right while
 * collapsed, down while expanded. While a search is on every group shown is
 * expanded (groupByProject.js), so the collapse button is disabled then
 * rather than doing nothing.
 *
 * @property {string} name The group's label: a project's name, or Recents
 * @property {boolean} isExpanded Whether its rows are shown
 * @property {boolean} isSearching Whether a search is on
 * @property {Function} onToggle Collapses or expands it
 * @property {object} metrics shellLayout.js#sessionsDrawerMetrics
 * @property {number} buttonSize An icon button's size
 * @property {string} testId Its data-testid, and its controls' prefix
 * @property {Function} [menu] `(onClose) => MenuItems`, for a More menu
 * @property {ReactElement} children The rows
 * @return {ReactElement}
 */
function Group({name, isExpanded, isSearching, onToggle, metrics, buttonSize, testId, menu, children}) {
  const theme = useTheme()
  const Caret = isExpanded ? CaretExpandedIcon : CaretCollapsedIcon
  return (
    <Stack role='group' aria-label={name} sx={{gap: `${metrics.rowGap}px`}} data-testid={testId}>
      <Stack direction='row' alignItems='center' sx={{height: metrics.groupRowHeight}}>
        <ButtonBase
          onClick={onToggle}
          disabled={isSearching}
          aria-expanded={isExpanded}
          aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${name}`}
          title={isSearching ? 'Showing matches' : undefined}
          sx={{
            'flexGrow': 1,
            'minWidth': 0,
            'height': '100%',
            'justifyContent': 'flex-start',
            'gap': `${metrics.groupGap}px`,
            'pl': `${metrics.groupPadStart}px`,
            'pr': `${metrics.groupPadEnd}px`,
            'borderRadius': `${theme.shape.borderRadius}px`,
            'color': 'text.secondary',
            '&:hover': {backgroundColor: theme.palette.action.hover},
            '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-2px'},
          }}
          data-testid={`${testId}-Toggle`}
        >
          <Caret sx={{fontSize: metrics.caretSize, flexShrink: 0}} data-testid='SessionsDrawer-GroupCaret'/>
          <Typography
            component='span'
            noWrap
            sx={{
              flex: '1 1 auto',
              minWidth: 0,
              textAlign: 'left',
              textTransform: 'uppercase',
              fontSize: metrics.smallTextSize,
              lineHeight: `${metrics.lineHeight}px`,
              color: 'text.secondary',
            }}
            data-testid='SessionsDrawer-GroupLabel'
          >
            {name}
          </Typography>
        </ButtonBase>
        {menu && <RowMenu label={`More for ${name}`} buttonSize={buttonSize} items={menu} testId={`${testId}-More`}/>}
      </Stack>
      {isExpanded && children}
    </Stack>
  )
}


/**
 * One row: a button that does the row's action (show a session, a model,
 * add one), and beside it, not inside it, the row's own controls. A row
 * with no action (the model on screen, under its session) is the same
 * layout without the button: no hover, no pointer, not in the tab order.
 * Its height, padding and gap are its kind's (Follow-up O, #2520).
 *
 * @property {string} label What the row says
 * @property {ReactElement} [icon] Before the label; a session row has none
 * @property {Function} [onClick] The row's action; none for a row that is
 *   only a mark
 * @property {object} metrics shellLayout.js#sessionsDrawerMetrics
 * @property {string} kind 'action' (New), 'session' (a
 *   session, at the list's edge) or 'model' (a session's models and Add
 *   model, indented under it)
 * @property {boolean} [isCurrent] The session open, or the model on screen:
 *   the selected wash, medium weight and `aria-current`
 * @property {boolean} [isMarkOnly] Marked current by weight and
 *   `aria-current` only, not the wash: a model under the open session, whose
 *   row already has it
 * @property {boolean} [isSecondary] Add model, or an archived row: the secondary text colour
 * @property {boolean} [isSubdued] A part of a session (its models): light,
 *   italic, the secondary text colour, whether current or not
 * @property {ReactElement} [end] Controls after the row's button
 * @property {ReactElement} [detail] At the right, inside the button: a model row's count, an archived row's mark
 * @return {ReactElement}
 */
function DrawerRow({
  label, icon, onClick, metrics, kind, isCurrent = false, isMarkOnly = false, isSecondary = false,
  isSubdued = false, end, detail, ...props
}) {
  const theme = useTheme()
  const isWashed = isCurrent && !isMarkOnly
  let fontWeight
  if (isSubdued) {
    fontWeight = theme.typography.fontWeightLight
  } else if (isCurrent) {
    fontWeight = theme.typography.fontWeightMedium
  }
  const box = {
    action: {height: metrics.actionRowHeight, pl: metrics.actionPadStart, pr: metrics.actionPadEnd, gap: metrics.actionGap},
    session: {height: metrics.sessionRowHeight, pl: metrics.sessionPadX, pr: metrics.sessionPadX, gap: metrics.sessionGap},
    model: {height: metrics.modelRowHeight, pl: metrics.modelPadStart, pr: metrics.sessionPadX, gap: metrics.modelGap},
  }[kind]
  const content = (
    <>
      {icon}
      <Typography
        variant='body2'
        noWrap
        sx={{
          fontWeight,
          fontStyle: isSubdued ? 'italic' : undefined,
          fontSize: metrics.textSize,
          lineHeight: `${metrics.lineHeight}px`,
          flex: '1 1 auto',
          minWidth: 0,
          textAlign: 'left',
        }}
        data-testid='SessionsDrawer-RowLabel'
      >
        {label}
      </Typography>
      {detail}
    </>
  )
  const layout = {
    flexGrow: 1,
    minWidth: 0,
    height: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: `${box.gap}px`,
    pl: `${box.pl}px`,
    pr: `${box.pr}px`,
    borderRadius: `${theme.shape.borderRadius}px`,
    color: (isSecondary || isSubdued) ? 'text.secondary' : 'text.primary',
  }
  return (
    <Stack
      direction='row'
      alignItems='center'
      sx={{
        height: box.height,
        flexShrink: 0,
        borderRadius: `${theme.shape.borderRadius}px`,
        backgroundColor: isWashed ? theme.palette.secondary.selected : 'transparent',
      }}
    >
      {onClick ? (
        <ButtonBase
          onClick={onClick}
          aria-current={isCurrent ? 'page' : undefined}
          sx={{
            ...layout,
            '&:hover': {backgroundColor: isWashed ? 'transparent' : theme.palette.action.hover},
            '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-2px'},
            '&.Mui-disabled': {color: 'text.disabled'},
          }}
          {...props}
        >
          {content}
        </ButtonBase>
      ) : (
        <Box aria-current={isCurrent ? 'page' : undefined} sx={{...layout, cursor: 'default'}} {...props}>
          {content}
        </Box>
      )}
      {end}
    </Stack>
  )
}


/**
 * A More button and its menu (BarDropdown, so Escape and a click outside
 * close it, and Escape stops there instead of closing the drawer too).
 *
 * A menu can hold sub-menus ({@link SubmenuItem}, Follow-up W, #2547): on a
 * desktop each flies out to the side of its item; on a phone, where a side
 * fly-out doesn't fit the screen-wide drawer, the menu's content is swapped
 * in place for the sub-menu's, under a back row. The swap is held here (the
 * `page`), so the menu closing forgets it.
 *
 * @property {string} label The button's accessible name
 * @property {number} buttonSize The button's size
 * @property {Function} items `(onClose) => MenuItems`
 * @property {string} [testId] The button's data-testid
 * @return {ReactElement}
 */
function RowMenu({label, buttonSize, items, testId}) {
  const [anchorEl, setAnchorEl] = useState(null)
  const [isOpen, setIsOpen] = useState(false)
  // A phone's sub-menu shown in place: `{label, items}`, or null.
  const [page, setPage] = useState(null)
  const isMobile = useIsMobile()
  const close = () => {
    setIsOpen(false)
    setPage(null)
  }
  const context = useMemo(() => ({isMobile, showPage: setPage}), [isMobile])
  return (
    <>
      <ShellIconButton
        ref={setAnchorEl}
        label={label}
        isActive={isOpen}
        aria-haspopup='menu'
        aria-expanded={isOpen}
        onClick={() => (isOpen ? close() : setIsOpen(true))}
        size={buttonSize}
        data-testid={testId}
      >
        <MoreVertIcon fontSize='small'/>
      </ShellIconButton>
      <BarDropdown
        anchorEl={anchorEl}
        open={isOpen}
        onClose={close}
        role='presentation'
        placement='bottom-end'
        sx={{width: DRAWER_MENU_WIDTH}}
      >
        <RowMenuContext.Provider value={context}>
          {page ? (
            // Keyed, so the list mounts afresh and focuses its first item
            // (the back row) on the swap, both ways.
            <MenuList key={`page-${page.label}`} aria-label={page.label} autoFocusItem sx={{p: 0.5}}>
              <MenuItem
                onClick={() => setPage(null)}
                sx={{minHeight: TOUCH_TARGET}}
                data-testid='SessionsDrawer-SubmenuBack'
              >
                <ListItemIcon><ArrowBackIcon fontSize='small'/></ListItemIcon>
                <ListItemText primaryTypographyProps={{noWrap: true}}>{page.label}</ListItemText>
              </MenuItem>
              <Divider/>
              {page.items(close)}
            </MenuList>
          ) : (
            <MenuList key='main' aria-label={label} autoFocusItem={isOpen} sx={{p: 0.5}}>
              {items(close)}
            </MenuList>
          )}
        </RowMenuContext.Provider>
      </BarDropdown>
    </>
  )
}


/** What a {@link RowMenu} gives the sub-menus inside it. */
const RowMenuContext = React.createContext({isMobile: false, showPage: () => undefined})


/**
 * An item that opens a sub-menu (Follow-up W, #2547; the reference the
 * owner showed: "Move to section >" in the Claude app's session menu). Its
 * caret says so; a click, Enter, Space or the Right arrow opens it.
 *
 * - Desktop: the sub-menu flies out to the item's side, in a BarDropdown of
 *   its own (so Escape inside it closes it alone and focus goes back to the
 *   item; the Left arrow does the same). It is the outer menu's React
 *   child, so a click inside it isn't a click-away for the outer menu
 *   (MUI's ClickAwayListener follows the React tree through the portal);
 *   its keys are kept from the outer MenuList, which would otherwise move
 *   focus among its own items.
 * - Phone: the outer menu shows the sub-menu in place (RowMenu's `page`).
 *
 * Opened by a click, never by hover: BarDropdown's rule for the shell's
 * menus (§3.4).
 *
 * @property {string} label The item's text, and the sub-menu's name
 * @property {Function} items `(onClose) => MenuItems`; `onClose` closes the
 *   whole menu
 * @property {Function} onCloseAll Closes the whole menu
 * @property {string} testId The item's data-testid
 * @return {ReactElement}
 */
function SubmenuItem({label, items, onCloseAll, testId, ...props}) {
  const {isMobile, showPage} = React.useContext(RowMenuContext)
  const [anchorEl, setAnchorEl] = useState(null)
  const [isOpen, setIsOpen] = useState(false)
  const open = () => (isMobile ? showPage({label, items}) : setIsOpen(true))
  const closeAll = () => {
    setIsOpen(false)
    onCloseAll()
  }
  return (
    <>
      <MenuItem
        ref={setAnchorEl}
        aria-haspopup='menu'
        aria-expanded={isMobile ? undefined : isOpen}
        onClick={() => (isOpen ? setIsOpen(false) : open())}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight') {
            event.preventDefault()
            open()
          }
        }}
        sx={isMobile ? {minHeight: TOUCH_TARGET} : {}}
        data-testid={testId}
        {...props}
      >
        <ListItemText primaryTypographyProps={{noWrap: true}}>{label}</ListItemText>
        <CaretCollapsedIcon fontSize='small' sx={{ml: 1, color: 'action.active'}}/>
      </MenuItem>
      {!isMobile && (
        <BarDropdown
          anchorEl={anchorEl}
          open={isOpen}
          onClose={() => setIsOpen(false)}
          role='presentation'
          placement='right-start'
          sx={{width: DRAWER_MENU_WIDTH}}
        >
          <MenuList
            aria-label={label}
            autoFocusItem={isOpen}
            sx={{p: 0.5}}
            onKeyDown={(event) => {
              if (event.key === 'ArrowLeft') {
                event.preventDefault()
                setIsOpen(false)
                anchorEl?.focus()
              }
              // Escape goes on to the sub-menu's BarDropdown, which closes
              // it alone; no other key reaches the outer menu.
              if (event.key !== 'Escape') {
                event.stopPropagation()
              }
            }}
          >
            {items(closeAll)}
          </MenuList>
        </BarDropdown>
      )}
    </>
  )
}


/**
 * A sub-menu's choice with a check mark: a project in Move to project
 * (`menuitemradio`, the session's own project checked) or Show > Archived
 * (`menuitemcheckbox`). The tick at the end, as the shell's other toggles
 * draw it (ToolMenuItem.jsx, MoreMenu.jsx).
 *
 * @property {string} role 'menuitemradio' or 'menuitemcheckbox'
 * @property {boolean} isChecked Whether it is ticked
 * @property {string} label What it says
 * @property {Function} onClick What it does
 * @return {ReactElement}
 */
function CheckMenuItem({role, isChecked, label, onClick, ...props}) {
  const isMobile = useIsMobile()
  return (
    <MenuItem
      role={role}
      aria-checked={isChecked}
      onClick={onClick}
      sx={isMobile ? {minHeight: TOUCH_TARGET} : {}}
      {...props}
    >
      <ListItemText primaryTypographyProps={{noWrap: true}}>{label}</ListItemText>
      {isChecked && <CheckIcon fontSize='small' sx={{ml: 1}} data-testid='SessionsDrawer-MenuCheck'/>}
    </MenuItem>
  )
}


/**
 * The sessions the drawer lists, for the sign-in scope the chat keeps them
 * under (assistSessionKey.js `assistScope`), once Auth0 has settled:
 * nothing while it hasn't, so a reload never lists another account's chats
 * for a frame. Saved chats with messages, and the session on screen
 * whatever it holds: labelled live from the chat itself, so its row says
 * what the bld chip says while a reply streams, and listed while still
 * empty, so a model opened with no chat is a session (named after the
 * model) with its models and Add model under it. An archived empty chat is
 * listed too, archived (Follow-up W).
 *
 * @param {boolean} isAssistOn the assistant is on (`shell2` implies it)
 * @param {?string} currentModelPath the model on screen's route
 *   (useRecordOpenedModel#currentModelPathOf)
 * @return {object} `{sessions, currentKey, modelRoute, scope, isUndoPending, isEmptyCurrent}`
 */
function useSavedChats(isAssistOn, currentModelPath) {
  const {isAuthenticated, isLoading, user} = useAuth0()
  const scope = isAssistOn && !isLoading ? assistScope({isAuthenticated, userSub: user?.sub ?? null}) : null
  const modelPath = useStore((state) => state.modelPath)
  const modelRoute = modelPath ? modelIdentity(modelPath) : null
  const listVersion = useSyncExternalStore(assistSessionList.subscribe, assistSessionList.get)
  const current = useSyncExternalStore(assistCurrentSession.subscribe, assistCurrentSession.get)
  const empties = useSyncExternalStore(assistEmptySessionList.subscribe, assistEmptySessionList.get)
  const messages = useSyncExternalStore(assistChat.subscribe, () => assistChat.get().messages)
  const isUndoPending = useSyncExternalStore(assistChat.subscribe, () => assistChat.get().undoPending)

  useEffect(() => {
    if (scope) {
      adoptSavedAssistChats(scope)
    }
  }, [scope])

  // The model on screen's session is the open one, chat opened or not, so
  // its models and Add model are under it from the start. BotChat attaches
  // the same way when it mounts (same route and scope, so this is the one
  // attach whichever comes first); until then nothing had.
  useEffect(() => {
    if (scope && modelRoute) {
      void attachAssistSession({modelRoute, scope})
    }
  }, [scope, modelRoute])

  // listVersion: re-read when the index changes, here or in another tab.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stored = useMemo(() => (scope ? listSavedAssistChats(scope) : []), [scope, listVersion])
  // A session with no model is on screen over whatever model is behind it.
  const isEmptyCurrent = isEmptyAssistSessionKey(current.key) && current.scope === scope
  const isCurrentHere = current.key !== null && current.scope === scope &&
    (current.modelRoute === modelRoute || isEmptyCurrent)
  const currentKey = isCurrentHere ? current.key : null
  const live = isCurrentHere ? sessionSummary(messages) : null
  // An empty chat (`summary` null: New's, or a model's opened with nothing
  // said) is listed only while it is on screen, unless archived: archiving
  // is a choice to keep it, and the invariant is that an archived row is
  // always found by a search or Show > Archived (Follow-up W, #2547).
  const sessions = stored
    .filter((session) => session.summary !== null || session.archived === true || session.key === currentKey)
    .map((session) => (session.key === currentKey ? {...session, summary: live} : session))
  if (currentKey !== null && !isEmptyCurrent && !sessions.some((session) => session.key === currentKey)) {
    // Not stored yet (a model's first chat before anything is in it). It
    // has never changed, so it has no time to be listed by: it takes its
    // model's row's place (groupByProject.js `isUnsaved`), rather than the
    // top it had when it was stamped with the time it was opened, which
    // moved a model to the top for only being looked at (#2520).
    sessions.push({
      key: currentKey, modelRoute, path: currentModelPath, summary: live, isUnsaved: true,
      models: [{modelRoute, path: currentModelPath}], lastModelRoute: modelRoute,
    })
  }
  // Sessions with no model (Follow-up Z): the one on screen, and any left
  // with a message held in it (assistEmptySessions.js), newest first, at
  // the top of their group. No models; listed where they were started.
  const emptyRows = empties.filter((entry) => entry.scope === scope).map((entry) => ({
    key: entry.key,
    models: [],
    projectId: entry.projectId,
    lastModelRoute: null,
    isEmpty: true,
    summary: entry.key === currentKey ? live :
      (entry.heldPrompt === null ? null : sessionSummary([{kind: 'user', text: entry.heldPrompt}])),
  }))
  return {sessions: [...emptyRows, ...sessions], currentKey, modelRoute, scope, isUndoPending, isEmptyCurrent}
}


/**
 * @param {string} path an in-app model path
 * @return {?string} the key its model opens under (modelKeyOfPath), null for none
 */
function keyOfPath(path) {
  try {
    return modelKeyOfPath(path)
  } catch {
    return null
  }
}


/**
 * @param {Array<object>} entries the workspace's model entries, projects' and Recents'
 * @param {string} modelRoute a session's model's identity (routes/modelIdentity.ts)
 * @return {?string} the path of the entry that opens that model, or null
 */
function workspacePathOf(entries, modelRoute) {
  for (const entry of entries) {
    try {
      if (modelKeyOfPath(entry.path) === modelRoute) {
        return entry.path
      }
    } catch {
      // Not a model route (an entry from an older shape): no match.
    }
  }
  return null
}


/**
 * A session's model's name: the name the workspace's rows give its route
 * (workspaceModelLabel, from the Open dialog's recents where it knows the
 * file's name), or, for a model whose route isn't known yet (a chat from
 * before sessions, not shown since), the last part of the model's address.
 *
 * @param {object} model `{modelRoute, path}`: one of a session's models, or a saved chat's row
 * @return {string}
 */
export function sessionModelName(model) {
  if (model.path) {
    return workspaceModelLabel({path: model.path, label: ''})
  }
  try {
    const parts = new URL(model.modelRoute).pathname.split('/').filter(Boolean)
    return decodeURIComponent(parts[parts.length - 1] ?? '') || model.modelRoute
  } catch {
    const parts = String(model.modelRoute).split('/').filter(Boolean)
    return parts[parts.length - 1] ?? String(model.modelRoute)
  }
}
