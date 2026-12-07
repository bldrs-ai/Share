import React, {ReactElement, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react'
import {useLocation} from 'react-router-dom'
import {Box, ButtonBase, InputBase, ListItemText, MenuItem, MenuList, Stack, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  Add as AddIcon,
  Close as CloseIcon,
  ExpandLess as ExpandLessIcon,
  ExpandMore as ExpandMoreIcon,
  ChatBubbleOutline as ChatIcon,
  InsertDriveFileOutlined as InsertDriveFileOutlinedIcon,
  MoreVert as MoreVertIcon,
  Search as SearchIcon,
  ViewSidebar as ViewSidebarIcon,
} from '@mui/icons-material'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import {hostedSettingsView} from '../../Components/Bot/assistChatView'
import {
  adoptSavedAssistChats,
  assistCurrentSession,
  deleteAssistSession,
  listSavedAssistChats,
  startNewAssistSession,
  switchAssistSession,
} from '../../Components/Bot/assistForward'
import {assistScope} from '../../Components/Bot/assistSessionKey'
import {assistSessionList} from '../../Components/Bot/assistSessions'
import {assistChat} from '../../Components/Bot/assistState'
import {useIsMobile} from '../../Components/Hooks'
import {RECENTS_NEWEST_FIRST, groupByProject, groupSessions} from '../../Components/Workspace/groupByProject'
import NewProjectDialog from '../../Components/Workspace/NewProjectDialog'
import {currentModelPathOf} from '../../Components/Workspace/useRecordOpenedModel'
import useWorkspaceDrawerActions from '../../Components/Workspace/useWorkspaceDrawerActions'
import workspaceModelLabel from '../../Components/Workspace/workspaceModelLabel'
import useExistInFeature from '../../hooks/useExistInFeature'
import modelIdentity from '../../routes/modelIdentity'
import useStore from '../../store/useStore'
import {useRemoveWorkspaceEntries} from '../ProjectsDrawer'
import BarDropdown from './BarDropdown'
import BldrsMenu from './BldrsMenu'
import ShellIconButton from './ShellIconButton'
import {SESSIONS_DRAWER_ID, focusSessionsToggle} from './SessionsToggle'
import {openChat} from './ChatPanel'
import {sessionSummary} from './chatState'
import {
  BAR_HEIGHT_PHONE,
  BAR_INSET,
  DRAWER_MENU_WIDTH,
  PANEL_BUTTON_DESKTOP,
  SESSIONS_DRAWER_WIDTH,
  SESSIONS_ROW_HEIGHT,
  SESSIONS_ROW_INDENT,
  SESSIONS_SEARCH_PAD,
  TOP_BAR_HEIGHT_DESKTOP,
  TOUCH_TARGET,
} from './shellLayout'


/**
 * The Sessions drawer (design/new/interface-shell.md §2.5, Slice 6): a 264px
 * column on the left of a desktop, the whole screen on a phone. Drawn only
 * while open (the top bar's SessionsToggle, or its own collapse button).
 *
 * At its top, a "Sessions" group: the saved chats (Follow-up E, #2494; the
 * owner: "for now sessions can just be saved chats"), newest first, each
 * labelled with the bld chip's summary of it (chatState.js#sessionSummary)
 * and its model's name, the one on screen marked current, with a menu to
 * delete it (SessionsGroup below). New session, in the header, starts an
 * empty chat on the model on screen. Under it, what ProjectsDrawer lists
 * (D8; Components/Workspace/groupByProject.js, the grouping seam the two
 * drawers share): project groups with their models, and the models opened
 * outside a project as Recents, which stay how a model is opened without a
 * chat. Session marks (working, input, unread), several models per session
 * and the current-session tag wait for #2193 / #1672.
 *
 * - A row does what ProjectsDrawer's does, through the same hook
 *   (Components/Workspace/useWorkspaceDrawerActions.js): a model row opens
 *   its model with the in-app open, disarming an "Add model" capture first
 *   (every row here; ProjectsDrawer's Ungrouped rows keep it, the hook says
 *   why), and "Add model" arms the capture and opens the Open dialog. On a
 *   phone the drawer closes on either pick.
 * - The Open dialog is ShellMounts', and recording the opened model is
 *   ShellMounts' ModelRecorder (useRecordOpenedModel). Both stay there, not
 *   here: this drawer is unmounted while closed, and the dialog, a cold
 *   `#open:` link and the recording must work with it closed.
 * - Removing an entry closes its model as ProjectsDrawer's removals do
 *   (useRemoveWorkspaceEntries, #2455).
 *
 * Its own effect is focus (§3.4, the keyboard rules in Slice 6's notes): on
 * open, on both form factors, focus moves to its collapse button, its first
 * control (not the search field, whose keyboard would cover a phone's list).
 * On a close by Escape (here or on the toggle), by the toggle or by the
 * collapse button, or a phone's close on a model pick, focus goes back to
 * the toggle; after "Add model" the Open dialog takes it and hands it back
 * to the toggle on a phone. A menu or dialog opened from inside takes its
 * own Escape first (BarDropdown and MUI's Dialog stop it), so one press
 * closes one thing.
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
  return isOpen ? <OpenSessionsDrawer/> : null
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
  const removeUngroupedModel = useStore((state) => state.removeUngroupedModel)
  const isOpenEnabled = useStore((state) => state.isOpenEnabled)
  const setSnackMessage = useStore((state) => state.setSnackMessage)
  const [isNewProjectOpen, setIsNewProjectOpen] = useState(false)
  const isMobile = useIsMobile()
  const theme = useTheme()
  const location = useLocation()
  const removeEntries = useRemoveWorkspaceEntries()
  const actions = useWorkspaceDrawerActions()
  const currentModelPath = currentModelPathOf(location.pathname)
  const collapseRef = useRef(null)
  const isAssistOn = useExistInFeature('assist')
  const saved = useSavedChats(isAssistOn)

  // Focus moves into the drawer when it opens, on both form factors: the
  // toggle comes after the drawer in the DOM, so with focus left on it Tab
  // would walk away from the drawer. To the collapse button, its first
  // control, not the search field, whose keyboard would cover a phone's
  // list. This mounts on open (SessionsDrawer draws it only while open), so
  // a resize while open leaves focus where it is.
  useEffect(() => {
    collapseRef.current?.focus()
  }, [])

  const groups = groupByProject({
    projects: workspaceProjects,
    ungrouped: ungroupedModels,
    expandedProjectIds,
    // The mocks' Recents: what was opened last is what is looked for.
    recentsOrder: RECENTS_NEWEST_FIRST,
    isRecentsCollapsed,
    query,
    labelOf: workspaceModelLabel,
  })
  const rowHeight = isMobile ? TOUCH_TARGET : SESSIONS_ROW_HEIGHT
  const buttonSize = isMobile ? TOUCH_TARGET : PANEL_BUTTON_DESKTOP
  const sessionGroup = groupSessions({
    sessions: saved.sessions,
    labelOf: (session) => session.summary,
    modelNameOf: sessionModelName,
    isCollapsed: saved.isCollapsed,
    query,
  })

  const close = () => {
    setIsOpen(false)
    focusSessionsToggle()
  }
  // A phone's drawer is the whole screen, so a pick that takes the user
  // somewhere (a model, the Open dialog) closes it (§2.5). Focus goes to the
  // toggle rather than to the body with the removed row.
  const openModel = (path) => {
    actions.openModel(path)
    if (isMobile) {
      close()
    }
  }
  // On a phone the toggle takes focus BEFORE the dialog opens: MUI's dialog
  // hands focus back on close to whatever had it as it opened, and the Add
  // model row is gone with the drawer by then. On a desktop the drawer stays
  // and the row gets it back.
  const addModel = (projectId) => {
    if (isMobile) {
      close()
    }
    actions.addModel(projectId)
  }
  // New session: an empty chat on the model on screen, opened with its
  // input focused (the mocks' "the chat open with the caret in its input");
  // the chat that was open stays in the list. A phone's drawer closes, as
  // on any pick that takes the user somewhere.
  const newSession = () => {
    if (!startNewAssistSession({modelRoute: saved.modelRoute, scope: saved.scope})) {
      return
    }
    hostedSettingsView.set(false)
    if (isMobile) {
      close()
    }
    openChat({focus: true})
  }
  // A saved chat: shown in the bld chat, which opens. One about another
  // model opens that model first, the way a model row does, and the chat
  // shows it once that model's chat attaches (assistForward.js reads the
  // pointer). A chat saved before its model's route was known (one from
  // before sessions, not shown since) can't be reopened from here: say so.
  const openSession = (session) => {
    const result = switchAssistSession(session.key)
    if (result === 'refused') {
      return
    }
    if (result === 'otherModel') {
      if (!session.path) {
        setSnackMessage({text: `Open ${sessionModelName(session)} to see this chat`, autoDismiss: true})
        return
      }
      actions.openModel(session.path)
    }
    hostedSettingsView.set(false)
    if (isMobile) {
      close()
    }
    openChat({focus: !isMobile})
  }
  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
    }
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
          {width: SESSIONS_DRAWER_WIDTH, height: '100%'}),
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
        <Typography variant='body1' sx={{fontWeight: 500, pl: 1, flexGrow: 1}} noWrap>Sessions</Typography>
        {isAssistOn && (
          <ShellIconButton
            label='New session'
            onClick={newSession}
            disabled={!saved.modelRoute || !saved.scope || saved.isUndoPending}
            size={isMobile ? TOUCH_TARGET : headerHeight - (2 * BAR_INSET)}
            data-testid='SessionsDrawer-NewSession'
          >
            <AddIcon/>
          </ShellIconButton>
        )}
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
      <Stack direction='row' alignItems='center' sx={{px: 1.5, py: `${SESSIONS_SEARCH_PAD}px`, flexShrink: 0, gap: 1}}>
        <SearchIcon fontSize='small' color='action'/>
        <InputBase
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder='Search'
          inputProps={{'aria-label': 'Search sessions', 'data-testid': 'SessionsDrawer-Search'}}
          sx={{flexGrow: 1, height: rowHeight, fontSize: 'body2.fontSize'}}
        />
      </Stack>
      <Box sx={{flexGrow: 1, minHeight: 0, overflowY: 'auto', px: 0.5}} data-testid='SessionsDrawer-List'>
        {sessionGroup.rows.length > 0 && (
          <Group
            name='Sessions'
            isExpanded={sessionGroup.isExpanded}
            isSearching={groups.isSearching}
            onToggle={() => saved.setIsCollapsed(!saved.isCollapsed)}
            height={rowHeight}
            buttonSize={buttonSize}
            testId='SessionsDrawer-Sessions'
          >
            {sessionGroup.rows.map(({session, label, modelName}) => (
              <DrawerRow
                key={session.key}
                label={label}
                detail={modelName}
                icon={<ChatIcon fontSize='small'/>}
                onClick={() => openSession(session)}
                isCurrent={session.key === saved.currentKey}
                height={rowHeight}
                indent
                data-testid='SessionsDrawer-Session'
                end={
                  <RowMenu
                    label={`Actions for ${label}`}
                    buttonSize={buttonSize}
                    items={(onClose) => [
                      <MenuItem
                        key='delete'
                        onClick={() => {
                          onClose()
                          deleteAssistSession(session.key)
                        }}
                        sx={isMobile ? {minHeight: TOUCH_TARGET} : {}}
                        data-testid='SessionsDrawer-SessionMenu-Delete'
                      >
                        <ListItemText>Delete session</ListItemText>
                      </MenuItem>,
                    ]}
                  />
                }
              />
            ))}
          </Group>
        )}
        {workspaceProjects.length === 0 && !groups.isSearching && (
          // Each project's More menu has New project, which leaves no way
          // to make the first one: this row is that way.
          <DrawerRow
            label='New project'
            icon={<AddIcon fontSize='small'/>}
            onClick={() => setIsNewProjectOpen(true)}
            height={rowHeight}
            isSecondary
            data-testid='SessionsDrawer-NewProject'
          />
        )}
        {groups.projects.map(({project, isExpanded, models}) => (
          <Group
            key={project.id}
            name={project.name}
            isExpanded={isExpanded}
            isSearching={groups.isSearching}
            onToggle={() => toggleWorkspaceProjectExpanded(project.id)}
            height={rowHeight}
            buttonSize={buttonSize}
            testId={`SessionsDrawer-Project-${project.id}`}
            menu={(onClose) => [
              <MenuItem
                key='new'
                onClick={() => {
                  onClose()
                  setIsNewProjectOpen(true)
                }}
                sx={isMobile ? {minHeight: TOUCH_TARGET} : {}}
                data-testid='SessionsDrawer-ProjectMenu-New'
              >
                <ListItemText>New project</ListItemText>
              </MenuItem>,
              <MenuItem
                key='delete'
                onClick={() => {
                  onClose()
                  removeWorkspaceProject(project.id)
                  removeEntries(project.models.map((model) => model.path), currentModelPath)
                }}
                sx={isMobile ? {minHeight: TOUCH_TARGET} : {}}
                data-testid='SessionsDrawer-ProjectMenu-Delete'
              >
                <ListItemText>Delete project</ListItemText>
              </MenuItem>,
            ]}
          >
            {models.map(({model, label}) => (
              <DrawerRow
                key={model.id}
                label={label}
                icon={<InsertDriveFileOutlinedIcon fontSize='small'/>}
                onClick={() => openModel(model.path)}
                isCurrent={currentModelPath === model.path}
                height={rowHeight}
                indent
                data-testid={`SessionsDrawer-Model-${model.id}`}
                end={
                  <ShellIconButton
                    label={`Remove model ${label}`}
                    onClick={() => {
                      removeWorkspaceModel(project.id, model.id)
                      removeEntries([model.path], currentModelPath)
                    }}
                    size={buttonSize}
                  >
                    <CloseIcon fontSize='inherit'/>
                  </ShellIconButton>
                }
              />
            ))}
            {isOpenEnabled && !groups.isSearching && (
              <DrawerRow
                label='Add model'
                icon={<AddIcon fontSize='small'/>}
                onClick={() => addModel(project.id)}
                height={rowHeight}
                indent
                isSecondary
                data-testid={`SessionsDrawer-AddModel-${project.id}`}
              />
            )}
          </Group>
        ))}
        {groups.recents.models.length > 0 && (
          <Group
            name='Recents'
            isExpanded={groups.recents.isExpanded}
            isSearching={groups.isSearching}
            onToggle={() => setIsRecentsCollapsed(!isRecentsCollapsed)}
            height={rowHeight}
            buttonSize={buttonSize}
            testId='SessionsDrawer-Recents'
          >
            {groups.recents.models.map(({model, label}) => (
              <DrawerRow
                key={model.id}
                label={label}
                icon={<InsertDriveFileOutlinedIcon fontSize='small'/>}
                onClick={() => openModel(model.path)}
                isCurrent={currentModelPath === model.path}
                height={rowHeight}
                indent
                data-testid={`SessionsDrawer-Recent-${model.id}`}
                end={
                  <RowMenu
                    label={`Actions for ${label}`}
                    buttonSize={buttonSize}
                    items={(onClose) => [
                      ...workspaceProjects.map((project) => (
                        <MenuItem
                          key={project.id}
                          onClick={() => {
                            onClose()
                            actions.addToProject(model.id, project.id)
                          }}
                          sx={isMobile ? {minHeight: TOUCH_TARGET} : {}}
                          data-testid={`SessionsDrawer-RecentMenu-AddTo-${project.id}`}
                        >
                          <ListItemText primaryTypographyProps={{noWrap: true}}>
                            {`Add to ${project.name}`}
                          </ListItemText>
                        </MenuItem>
                      )),
                      <MenuItem
                        key='remove'
                        onClick={() => {
                          onClose()
                          removeUngroupedModel(model.id)
                          removeEntries([model.path], currentModelPath)
                        }}
                        sx={isMobile ? {minHeight: TOUCH_TARGET} : {}}
                        data-testid='SessionsDrawer-RecentMenu-Remove'
                      >
                        <ListItemText>Remove</ListItemText>
                      </MenuItem>,
                    ]}
                  />
                }
              />
            ))}
          </Group>
        )}
        {groups.isSearching && groups.projects.length === 0 && groups.recents.models.length === 0 &&
          sessionGroup.rows.length === 0 && (
          <Typography variant='body2' color='text.secondary' sx={{px: 1.5, py: 1}}>
            No matches
          </Typography>
        )}
      </Box>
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
    </Box>
  )
}


/**
 * A group: its header (the collapse button, which is the uppercase label,
 * and a More menu when it has one) and, while expanded, its rows. While a
 * search is on every group shown is expanded (groupByProject.js), so
 * the collapse button is disabled then rather than doing nothing.
 *
 * @property {string} name The group's label: a project's name, or Recents
 * @property {boolean} isExpanded Whether its rows are shown
 * @property {boolean} isSearching Whether a search is on
 * @property {Function} onToggle Collapses or expands it
 * @property {number} height A row's height
 * @property {number} buttonSize An icon button's size
 * @property {string} testId Its data-testid, and its controls' prefix
 * @property {Function} [menu] `(onClose) => MenuItems`, for a More menu
 * @property {ReactElement} children The rows
 * @return {ReactElement}
 */
function Group({name, isExpanded, isSearching, onToggle, height, buttonSize, testId, menu, children}) {
  const theme = useTheme()
  return (
    <Box role='group' aria-label={name} data-testid={testId}>
      <Stack direction='row' alignItems='center' sx={{height, mt: 0.5}}>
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
            'gap': 0.5,
            'px': 1,
            'borderRadius': `${theme.shape.borderRadius}px`,
            '&:hover': {backgroundColor: theme.palette.action.hover},
            '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-2px'},
          }}
          data-testid={`${testId}-Toggle`}
        >
          {isExpanded ? <ExpandLessIcon fontSize='small'/> : <ExpandMoreIcon fontSize='small'/>}
          <Typography variant='overline' color='text.secondary' noWrap>{name}</Typography>
        </ButtonBase>
        {menu && <RowMenu label={`More for ${name}`} buttonSize={buttonSize} items={menu} testId={`${testId}-More`}/>}
      </Stack>
      {isExpanded && children}
    </Box>
  )
}


/**
 * One row: a button that does the row's action (open a model, add one),
 * and beside it, not inside it, the row's own controls.
 *
 * @property {string} label What the row says
 * @property {ReactElement} icon Before the label
 * @property {Function} onClick The row's action
 * @property {number} height The row's height
 * @property {boolean} [isCurrent] The model on screen: the selected wash
 * @property {boolean} [indent] Under a group's header
 * @property {boolean} [isSecondary] An action row (New project, Add model)
 * @property {ReactElement} [end] Controls after the row's button
 * @property {string} [detail] Beside the label, secondary: a saved chat's model name
 * @return {ReactElement}
 */
function DrawerRow({label, icon, onClick, height, isCurrent = false, indent = false, isSecondary = false, end, detail, ...props}) {
  const theme = useTheme()
  return (
    <Stack
      direction='row'
      alignItems='center'
      sx={{
        height,
        pl: indent ? `${SESSIONS_ROW_INDENT}px` : 0,
        borderRadius: `${theme.shape.borderRadius}px`,
        backgroundColor: isCurrent ? theme.palette.secondary.selected : 'transparent',
      }}
    >
      <ButtonBase
        onClick={onClick}
        aria-current={isCurrent ? 'page' : undefined}
        sx={{
          'flexGrow': 1,
          'minWidth': 0,
          'height': '100%',
          'justifyContent': 'flex-start',
          'gap': 1,
          'px': 1,
          'borderRadius': `${theme.shape.borderRadius}px`,
          'color': isSecondary ? 'text.secondary' : 'text.primary',
          '&:hover': {backgroundColor: isCurrent ? 'transparent' : theme.palette.action.hover},
          '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-2px'},
        }}
        {...props}
      >
        {icon}
        <Typography
          variant='body2'
          noWrap
          sx={{
            fontWeight: isCurrent ? theme.typography.fontWeightMedium : undefined,
            ...(detail ? {flex: '1 1 auto', minWidth: 0, textAlign: 'left'} : {}),
          }}
          data-testid='SessionsDrawer-RowLabel'
        >
          {label}
        </Typography>
        {detail && (
          <Typography
            variant='caption'
            color='text.secondary'
            noWrap
            sx={{flex: '0 1 auto', maxWidth: '45%'}}
            data-testid='SessionsDrawer-RowDetail'
          >
            {detail}
          </Typography>
        )}
      </ButtonBase>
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
 * The saved chats the Sessions group lists, for the sign-in scope the chat
 * keeps them under (assistSessionKey.js `assistScope`), once Auth0 has
 * settled: nothing while it hasn't, so a reload never lists another
 * account's chats for a frame. The chat on screen is labelled live from the
 * chat itself, so its row says what the bld chip says while a reply
 * streams, and is listed as soon as it has a message.
 *
 * @param {boolean} isAssistOn the assistant is on (`shell2` implies it)
 * @return {object} `{sessions, currentKey, modelRoute, scope, isUndoPending, isCollapsed, setIsCollapsed}`
 */
function useSavedChats(isAssistOn) {
  const {isAuthenticated, isLoading, user} = useAuth0()
  const scope = isAssistOn && !isLoading ? assistScope({isAuthenticated, userSub: user?.sub ?? null}) : null
  const modelPath = useStore((state) => state.modelPath)
  const modelRoute = modelPath ? modelIdentity(modelPath) : null
  const isCollapsed = useStore((state) => state.isSavedChatsCollapsed)
  const setIsCollapsed = useStore((state) => state.setIsSavedChatsCollapsed)
  const listVersion = useSyncExternalStore(assistSessionList.subscribe, assistSessionList.get)
  const current = useSyncExternalStore(assistCurrentSession.subscribe, assistCurrentSession.get)
  const messages = useSyncExternalStore(assistChat.subscribe, () => assistChat.get().messages)
  const isUndoPending = useSyncExternalStore(assistChat.subscribe, () => assistChat.get().undoPending)

  useEffect(() => {
    if (scope) {
      adoptSavedAssistChats(scope)
    }
  }, [scope])

  // listVersion: re-read when the index changes, here or in another tab.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stored = useMemo(() => (scope ? listSavedAssistChats(scope) : []), [scope, listVersion])
  const isCurrentHere = current.key !== null && current.scope === scope && current.modelRoute === modelRoute
  const live = isCurrentHere ? sessionSummary(messages) : null
  let sessions = stored.map((session) => (session.key === current.key && live ? {...session, summary: live} : session))
  if (live && !sessions.some((session) => session.key === current.key)) {
    sessions = [{key: current.key, modelRoute, path: null, summary: live, updatedAt: Date.now()}, ...sessions]
  }
  return {
    sessions,
    currentKey: isCurrentHere ? current.key : null,
    modelRoute,
    scope,
    isUndoPending,
    isCollapsed,
    setIsCollapsed,
  }
}


/**
 * A saved chat's model's name: the name the workspace's rows give its route
 * (workspaceModelLabel, from the Open dialog's recents where it knows the
 * file's name), or, for a chat whose route isn't known yet, the last part of
 * the model's address.
 *
 * @param {object} session a saved chat's row
 * @return {string}
 */
export function sessionModelName(session) {
  if (session.path) {
    return workspaceModelLabel({path: session.path, label: ''})
  }
  try {
    const parts = new URL(session.modelRoute).pathname.split('/').filter(Boolean)
    return decodeURIComponent(parts[parts.length - 1] ?? '') || session.modelRoute
  } catch {
    const parts = String(session.modelRoute).split('/').filter(Boolean)
    return parts[parts.length - 1] ?? String(session.modelRoute)
  }
}
