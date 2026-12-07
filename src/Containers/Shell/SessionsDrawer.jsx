import React, {ReactElement, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react'
import {useLocation} from 'react-router-dom'
import {Box, ButtonBase, InputBase, ListItemText, MenuItem, MenuList, Stack, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  Add as AddIcon,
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
  armAssistSessionJoin,
  assistCurrentSession,
  attachAssistSession,
  assistSessionReopenModel,
  deleteAssistSession,
  disarmAssistSessionJoin,
  listSavedAssistChats,
  moveAssistSession,
  startNewAssistSession,
  switchAssistSession,
} from '../../Components/Bot/assistForward'
import {assistScope} from '../../Components/Bot/assistSessionKey'
import {assistSessionList, noteAssistSessionModelPath} from '../../Components/Bot/assistSessions'
import {assistChat} from '../../Components/Bot/assistState'
import {useIsMobile} from '../../Components/Hooks'
import {RECENTS_NEWEST_FIRST, groupSessionsByProject} from '../../Components/Workspace/groupByProject'
import NewProjectDialog from '../../Components/Workspace/NewProjectDialog'
import {currentModelPathOf} from '../../Components/Workspace/useRecordOpenedModel'
import useWorkspaceDrawerActions from '../../Components/Workspace/useWorkspaceDrawerActions'
import workspaceModelLabel from '../../Components/Workspace/workspaceModelLabel'
import useExistInFeature from '../../hooks/useExistInFeature'
import modelIdentity from '../../routes/modelIdentity'
import modelKeyOfPath from '../../routes/modelKeyOfPath'
import {PANEL_COLUMN_SESSIONS} from '../../store/ShellSlice'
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
 * session"). Its body starts with two rows, New (an empty chat on the model
 * on screen, in the group of the session it was started from) and Search;
 * then the projects and Recents, each listing sessions
 * (Components/Workspace/groupByProject.js#groupSessionsByProject says where
 * each sits). A session is a saved chat (assistSessions.js) holding one or
 * more models:
 *
 * - A session row has no icon (sessions are primary; models carry one): its
 *   label (the bld chip's summary of its chat, chatState.js#sessionSummary,
 *   or, with no messages yet, its first model's name) and its model count
 *   with a small model icon. The open one is marked current. Group headers
 *   and session rows start at New's and Search's left edge (Follow-up I).
 * - Under the open session only, its models, indented, each with the model
 *   icon, subdued (light, italic, the secondary text colour: a part of the
 *   session, not a thing to pick); the one on screen is marked and is not a
 *   button, another one is a button that shows it. Then "Add model", which
 *   joins the next model opened to this session
 *   (assistForward.js#armAssistSessionJoin): the chat stays, and the view
 *   moves to it in-app.
 * - A workspace model no listed session holds (opened with no chat, or its
 *   chats deleted) is listed where the workspace keeps it, as a session of
 *   one model named after it, so every model stays reachable.
 * - A row's menu: Move to project (the projects and Recents) and Delete
 *   session; a group's: New project and Delete project.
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
  const setSnackMessage = useStore((state) => state.setSnackMessage)
  const [isNewProjectOpen, setIsNewProjectOpen] = useState(false)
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
    sessionLabelOf: (session) => session.summary ?? modelNameOf(session.models[0]),
    modelNameOf,
    workspaceLabelOf: workspaceModelLabel,
    isRecentsCollapsed,
  }
  const groups = groupSessionsByProject({...grouping, query})
  // Where each session sits whatever the search shows: New places its
  // session by the open one's, which a search may have filtered out.
  const placed = query.trim() === '' ? groups : groupSessionsByProject(grouping)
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
  // New: an empty chat on the model on screen, opened with its input
  // focused (the mocks' "the chat open with the caret in its input"); the
  // chat that was open stays in the list. It lands in the group of the
  // session it was started from: stored on it only when its model alone
  // wouldn't place it there (groupByProject.js), so it follows its model's
  // filing otherwise, as every session with nothing stored does.
  const newSession = () => {
    disarmAssistSessionJoin()
    const naturalPlace = workspaceProjects.find((project) =>
      project.models.some((m) => m.path === currentModelPath))?.id ?? ''
    const placement = currentPlace === undefined || currentPlace === naturalPlace ?
      {} : {projectId: currentPlace === '' ? null : currentPlace}
    if (!startNewAssistSession({modelRoute: saved.modelRoute, scope: saved.scope, ...placement})) {
      return
    }
    hostedSettingsView.set(false)
    closeOnPhone()
    openChat({focus: true})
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
    if (!armAssistSessionJoin()) {
      return
    }
    disarmWorkspaceCapture()
    closeOnPhone()
    setIsOpenModelVisible(true)
  }
  // A workspace model, moved where the workspace keeps it.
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
    if (projectId === null) {
      addUngroupedModel({label: model.label, path: model.path})
    } else {
      addWorkspaceModel(projectId, {label: model.label, path: model.path})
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
    // its models go from the workspace too, as a model row's would.
    if (row.session.summary === null) {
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
  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
    }
  }

  const renderRow = (row, place) => {
    const isOpenSession = row.kind === 'session' && row.session.key === saved.currentKey
    // A model's row is marked while its model is on screen with no chat
    // attached (the assistant still loading, or off).
    const isCurrent = isOpenSession || (row.kind === 'model' && row.model.path === currentModelPath)
    const key = row.kind === 'session' ? row.session.key : `model-${row.model.id}`
    const count = row.models.length
    return (
      <React.Fragment key={key}>
        <DrawerRow
          label={row.label}
          onClick={() => (row.kind === 'session' ? openSession(row.session) : openModel(row.model.path))}
          isCurrent={isCurrent}
          metrics={metrics}
          kind='session'
          detail={<ModelCount count={count} metrics={metrics}/>}
          data-testid='SessionsDrawer-Session'
          data-model-only={row.kind === 'model' ? 'true' : undefined}
          end={
            <RowMenu
              label={`Actions for ${row.label}`}
              buttonSize={buttonSize}
              items={(onClose) => [
                ...[...workspaceProjects.map((project) => ({id: project.id, name: project.name})),
                  {id: null, name: 'Recents'}]
                  .filter((target) => (target.id ?? '') !== place)
                  .map((target) => (
                    <MenuItem
                      key={target.id ?? 'recents'}
                      onClick={() => {
                        onClose()
                        moveRow(row, target.id)
                      }}
                      sx={menuItemSx}
                      data-testid={`SessionsDrawer-SessionMenu-MoveTo-${target.id ?? 'recents'}`}
                    >
                      <ListItemText primaryTypographyProps={{noWrap: true}}>
                        {`Move to ${target.name}`}
                      </ListItemText>
                    </MenuItem>
                  )),
                <MenuItem
                  key='delete'
                  onClick={() => {
                    onClose()
                    deleteRow(row)
                  }}
                  sx={menuItemSx}
                  data-testid='SessionsDrawer-SessionMenu-Delete'
                >
                  <ListItemText>Delete session</ListItemText>
                </MenuItem>,
              ]}
            />
          }
        />
        {isOpenSession && row.models.map((model) => {
          // The model on screen is marked and is not a button: there is
          // nothing to do with it here (showSessionModel would return).
          const isOnScreen = model.modelRoute === saved.modelRoute
          return (
            <DrawerRow
              key={model.modelRoute ?? model.path}
              label={modelNameOf(model)}
              // The name's colour (it inherits the row's) at a size matched
              // to the text, so it weighs what the light name does (#2520).
              icon={<ModelIcon sx={{fontSize: metrics.modelIconSize}} data-testid='SessionsDrawer-ModelIcon'/>}
              onClick={isOnScreen ? undefined : () => showSessionModel(model)}
              isCurrent={isOnScreen}
              isMarkOnly
              isSubdued
              metrics={metrics}
              kind='model'
              data-testid='SessionsDrawer-SessionModel'
            />
          )
        })}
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
            disabled={!saved.modelRoute || !saved.scope || saved.isUndoPending}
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
        {workspaceProjects.length === 0 && !groups.isSearching && (
          // Each project's More menu has New project, which leaves no way
          // to make the first one: this row is that way.
          <DrawerRow
            label='New project'
            icon={<AddIcon sx={{fontSize: metrics.actionIconSize, color: 'action.active'}}/>}
            onClick={() => setIsNewProjectOpen(true)}
            metrics={metrics}
            kind='action'
            isSecondary
            data-testid='SessionsDrawer-NewProject'
          />
        )}
        {groups.projects.map(({project, isExpanded, rows}) => (
          <Group
            key={project.id}
            name={project.name}
            isExpanded={isExpanded}
            isSearching={groups.isSearching}
            onToggle={() => toggleWorkspaceProjectExpanded(project.id)}
            metrics={metrics}
            buttonSize={buttonSize}
            testId={`SessionsDrawer-Project-${project.id}`}
            menu={(onClose) => [
              <MenuItem
                key='new'
                onClick={() => {
                  onClose()
                  setIsNewProjectOpen(true)
                }}
                sx={menuItemSx}
                data-testid='SessionsDrawer-ProjectMenu-New'
              >
                <ListItemText>New project</ListItemText>
              </MenuItem>,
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
            {rows.length === 0 && !groups.isSearching ? (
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
                No sessions yet.
              </Typography>
            ) : rows.map((row) => renderRow(row, project.id))}
          </Group>
        ))}
        {groups.recents.rows.length > 0 && (
          <Group
            name='Recents'
            isExpanded={groups.recents.isExpanded}
            isSearching={groups.isSearching}
            onToggle={() => setIsRecentsCollapsed(!isRecentsCollapsed)}
            metrics={metrics}
            buttonSize={buttonSize}
            testId='SessionsDrawer-Recents'
          >
            {groups.recents.rows.map((row) => renderRow(row, ''))}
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
      <NewProjectDialog isOpen={isNewProjectOpen} onClose={() => setIsNewProjectOpen(false)}/>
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
      aria-label={count === 1 ? '1 model' : `${count} models`}
      role='img'
      sx={{gap: `${metrics.countGap}px`, flexShrink: 0, color: 'text.secondary'}}
      data-testid='SessionsDrawer-ModelCount'
    >
      <ModelIcon sx={{fontSize: metrics.countIconSize}} aria-hidden data-testid='SessionsDrawer-CountIcon'/>
      <Typography
        component='span'
        sx={{fontSize: metrics.smallTextSize, lineHeight: `${metrics.lineHeight}px`, fontVariantNumeric: 'tabular-nums'}}
        aria-hidden
      >
        {count}
      </Typography>
    </Stack>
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
 * @property {string} kind 'action' (New, New project), 'session' (a
 *   session, at the list's edge) or 'model' (a session's models and Add
 *   model, indented under it)
 * @property {boolean} [isCurrent] The session open, or the model on screen:
 *   the selected wash, medium weight and `aria-current`
 * @property {boolean} [isMarkOnly] Marked current by weight and
 *   `aria-current` only, not the wash: a model under the open session, whose
 *   row already has it
 * @property {boolean} [isSecondary] An action row (New project, Add model)
 * @property {boolean} [isSubdued] A part of a session (its models): light,
 *   italic, the secondary text colour, whether current or not
 * @property {ReactElement} [end] Controls after the row's button
 * @property {ReactElement} [detail] At the right, inside the button: a session's model count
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
 * @property {string} label The button's accessible name
 * @property {number} buttonSize The button's size
 * @property {Function} items `(onClose) => MenuItems`
 * @property {string} [testId] The button's data-testid
 * @return {ReactElement}
 */
function RowMenu({label, buttonSize, items, testId}) {
  const [anchorEl, setAnchorEl] = useState(null)
  const [isOpen, setIsOpen] = useState(false)
  const close = () => setIsOpen(false)
  return (
    <>
      <ShellIconButton
        ref={setAnchorEl}
        label={label}
        isActive={isOpen}
        aria-haspopup='menu'
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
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
        <MenuList aria-label={label} autoFocusItem={isOpen} sx={{p: 0.5}}>
          {items(close)}
        </MenuList>
      </BarDropdown>
    </>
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
 * model) with its models and Add model under it.
 *
 * @param {boolean} isAssistOn the assistant is on (`shell2` implies it)
 * @param {?string} currentModelPath the model on screen's route
 *   (useRecordOpenedModel#currentModelPathOf)
 * @return {object} `{sessions, currentKey, modelRoute, scope, isUndoPending}`
 */
function useSavedChats(isAssistOn, currentModelPath) {
  const {isAuthenticated, isLoading, user} = useAuth0()
  const scope = isAssistOn && !isLoading ? assistScope({isAuthenticated, userSub: user?.sub ?? null}) : null
  const modelPath = useStore((state) => state.modelPath)
  const modelRoute = modelPath ? modelIdentity(modelPath) : null
  const listVersion = useSyncExternalStore(assistSessionList.subscribe, assistSessionList.get)
  const current = useSyncExternalStore(assistCurrentSession.subscribe, assistCurrentSession.get)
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
  const isCurrentHere = current.key !== null && current.scope === scope && current.modelRoute === modelRoute
  const currentKey = isCurrentHere ? current.key : null
  const live = isCurrentHere ? sessionSummary(messages) : null
  const sessions = stored
    .filter((session) => session.summary !== null || session.key === currentKey)
    .map((session) => (session.key === currentKey ? {...session, summary: live} : session))
  if (currentKey !== null && !sessions.some((session) => session.key === currentKey)) {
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
  return {sessions, currentKey, modelRoute, scope, isUndoPending}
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
