import React, {ReactElement, useEffect, useRef, useState} from 'react'
import {Box, InputBase, Paper, Stack, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  ArrowBack as ArrowBackIcon,
  Close as CloseIcon,
  MoreVert as MoreIcon,
  PushPin as PinnedIcon,
  PushPinOutlined as PinIcon,
  Search as SearchIcon,
  ViewSidebar as CollapseIcon,
} from '@mui/icons-material'
import AppIcon from '../../Components/Apps/AppIcon'
import AppMenu from '../../Components/Apps/AppMenu'
import AppRow, {APP_ROW_COMPACT} from '../../Components/Apps/AppRow'
import AppsRegistry from '../../Components/Apps/AppsRegistry.json'
import {appTitle} from '../../Components/Apps/appInfo'
import {TITLE_APPS} from '../../Components/Apps/component'
import {matchesAppQuery} from '../../Components/Apps/appsQuery'
import useAppsRail from '../../Components/Apps/useAppsRail'
import {useIsMobile} from '../../Components/Hooks'
import {PANEL_COLUMN_APPS} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import AppsButton, {APPS_BUTTON_ID, APPS_DRAWER_ID, APP_BAR_BUTTON_ID} from './AppsButton'
import {MORE_BUTTON_ID} from './MoreMenu'
import ShellIconButton from './ShellIconButton'
import {ResizeHandle} from './PanelHost'
import {useAppFrameSlotRef} from './appFrameHost'
import {panelText} from './panelText'
import {APPS_COLLAPSED, APPS_FLOATING, APPS_PINNED, appsMode} from './appsState'
import {
  APPS_DRAWER_WIDTH,
  APPS_DRAWER_WIDTH_MAX,
  APPS_DRAWER_WIDTH_MIN,
  APP_ICON_SIZE,
  APP_ICON_SIZE_HEADER,
  BAR_INSET,
  PANEL_BUTTON_DESKTOP,
  PANEL_HEADER_GAP,
  PANEL_HEADER_HEIGHT_DESKTOP,
  PANEL_HEADER_PAD_END,
  TOP_BAR_HEIGHT_DESKTOP,
  TOUCH_TARGET,
  appsDrawerWidthOf,
  barHeights,
} from './shellLayout'


// The theme gives every IconButton a 5px margin; a row's pin sits flush.
const ROW_BUTTON_SX = {m: 0}

const SEARCH_HEIGHT_DESKTOP = 32


/**
 * The new shell's Apps drawer on a desktop (design/new/interface-shell.md
 * §2.7, Slice 8), drawn in ShellRoot's Apps slot, the row's last column:
 * - floating: 280px until resized, hanging from the top bar's Apps button,
 *   raised over the canvas's right edge (the slot takes no width). While it
 *   lists the apps it is as tall as the list, up to the space between the
 *   bars; showing an app it fills that space;
 * - pinned: a full-height column on the right edge, as wide (the slot
 *   takes its width, so main, its bars and its panels end left of it);
 * - collapsed: pinned and closed, the 46px app bar (AppBar), which holds the
 *   Apps button and the docked apps.
 * Floating and pinned are this one element with other styles, so pinning
 * and unpinning don't remount what's in it. Both resize from their left
 * edge and share one width (Follow-up I, #2506; shellLayout.js
 * #appsDrawerWidthOf), which ShellRoot's slot and the overlays clear of it
 * follow (appsState.js). A phone shows the same body as a
 * sheet (panels.jsx); this draws nothing there (ShellRoot doesn't mount the
 * slot on a phone).
 *
 * What runs with the drawer closed lives in ShellMounts#AppsMounts: the
 * `apps` hash, the phone sheet's sync, and every running app's frame
 * (AppFrames), which this drawer only gives a place to (AppView's slot).
 *
 * @return {ReactElement|null}
 */
export default function AppsDrawer() {
  const mode = useStore((state) => appsMode(state, false))
  if (mode === APPS_COLLAPSED) {
    return <AppBar/>
  }
  return (mode === APPS_FLOATING || mode === APPS_PINNED) ? <DrawerPaper isPinned={mode === APPS_PINNED}/> : null
}


/**
 * The floating drawer or the pinned column.
 *
 * Escape: the floating drawer is on the shell's Escape ladder (§3.4): a
 * native listener on it closes it and gives focus back to the top bar's
 * Apps button, skipping an Escape something inside already took
 * (`defaultPrevented`) and stopping the one it takes, as every step does
 * (ChatPanel.jsx#handleChatEscape). Native, as the chat's and the view
 * card's are, so the rule holds for anything later portalled into it. A
 * pinned column is a column beside the model, as a pinned panel is, and
 * doesn't close on Escape; Collapse and Unpin are its ways out. Keys pressed
 * inside an app's frame are the app document's and never reach the page,
 * so Escape there does nothing here.
 *
 * @property {boolean} isPinned The pinned column, not the floating drawer
 * @return {ReactElement}
 */
function DrawerPaper({isPinned}) {
  const theme = useTheme()
  const setIsAppsVisible = useStore((state) => state.setIsAppsVisible)
  const setIsAppsPinned = useStore((state) => state.setIsAppsPinned)
  const width = useStore(appsDrawerWidthOf)
  const selectedApp = useStore((state) => state.selectedApp)
  const [paper, setPaper] = useState(null)

  useEffect(() => {
    if (!paper || isPinned) {
      return undefined
    }
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      setIsAppsVisible(false)
      document.getElementById(APPS_BUTTON_ID)?.focus({preventScroll: true})
    }
    paper.addEventListener('keydown', onKeyDown)
    return () => paper.removeEventListener('keydown', onKeyDown)
  }, [paper, isPinned, setIsAppsVisible])

  const bars = barHeights(false)
  const edge = `1px solid ${theme.palette.secondary.workspaceBorder}`
  const iconSx = {fontSize: theme.typography.body1.fontSize}
  // The header's two buttons keep their places (and so their elements) across
  // a pin or an unpin, so the one the user pressed keeps focus.
  const onPinToggle = () => setIsAppsPinned(!isPinned)
  // Floating: close. Pinned: collapse to the app bar, whose Apps button then
  // takes focus (AppBar).
  const onCloseOrCollapse = () => {
    setIsAppsVisible(false)
    if (!isPinned) {
      document.getElementById(APPS_BUTTON_ID)?.focus({preventScroll: true})
    }
  }
  return (
    <Paper
      ref={setPaper}
      id={APPS_DRAWER_ID}
      component='section'
      role='region'
      aria-label={TITLE_APPS}
      elevation={isPinned ? 0 : 3}
      sx={{
        position: 'absolute',
        boxSizing: 'border-box',
        width,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        backgroundColor: theme.palette.secondary.workspacePaper,
        ...(isPinned ? {
          top: 0, bottom: 0, right: 0,
          borderLeft: edge,
          borderRadius: 0,
        } : {
          top: bars.top + BAR_INSET,
          // An app's frame gets all the height there is. The listing hugs
          // its rows instead, so a short list isn't a tall empty panel
          // over the model.
          ...(selectedApp ?
            {bottom: bars.bottom + BAR_INSET} :
            {maxHeight: `calc(100% - ${bars.top + bars.bottom + (2 * BAR_INSET)}px)`}),
          right: BAR_INSET,
          maxWidth: (theme_) => `calc(100vw - ${theme_.spacing(2)})`,
          border: edge,
          borderRadius: `${theme.shape.borderRadius}px`,
        }),
      }}
      data-testid='ShellAppsDrawer'
      data-pinned={isPinned}
    >
      <Box
        sx={{
          flex: '0 0 auto',
          display: 'flex',
          alignItems: 'center',
          gap: `${PANEL_HEADER_GAP}px`,
          boxSizing: 'border-box',
          // A pinned column starts at the window's top, so its header is the
          // top bar's height and lines up with it.
          minHeight: isPinned ? TOP_BAR_HEIGHT_DESKTOP : PANEL_HEADER_HEIGHT_DESKTOP,
          // The title starts at the rows' inset; an open app's Back button
          // starts at the header's own, as the buttons at its end do.
          pl: selectedApp ? PANEL_HEADER_PAD_END : 2,
          pr: PANEL_HEADER_PAD_END,
          // PanelHeader's look: the selected wash while floating, the paper
          // set off by the hairline while pinned.
          backgroundColor: isPinned ? theme.palette.secondary.workspacePaper : theme.palette.secondary.selected,
          ...(isPinned ? {borderBottom: `1px solid ${theme.palette.secondary.workspaceEdge}`} : {}),
        }}
        data-testid='ShellAppsDrawer-Header'
      >
        {/* One header band: the drawer's title while it lists the apps, the
            open app's (Back, icon, name, menu) while it shows one. Pin and
            Close stay the drawer's, in the same places either way. */}
        {selectedApp ?
          <AppHeader app={selectedApp} buttonSize={PANEL_BUTTON_DESKTOP}/> :
          <Typography
            variant='body1'
            component='h2'
            noWrap
            sx={{flex: '1 1 auto', minWidth: 0, fontWeight: 'fontWeightMedium'}}
          >
            {TITLE_APPS}
          </Typography>}
        <ShellIconButton
          label={isPinned ? `Unpin ${TITLE_APPS}` : `Pin ${TITLE_APPS}`}
          isPressed={isPinned}
          onClick={onPinToggle}
          size={PANEL_BUTTON_DESKTOP}
          data-testid='ShellAppsDrawer-Pin'
        >
          {isPinned ? <PinnedIcon sx={iconSx}/> : <PinIcon sx={iconSx}/>}
        </ShellIconButton>
        <ShellIconButton
          label={isPinned ? `Collapse ${TITLE_APPS}` : `Close ${TITLE_APPS}`}
          onClick={onCloseOrCollapse}
          size={PANEL_BUTTON_DESKTOP}
          data-testid='ShellAppsDrawer-Close'
        >
          {isPinned ? <CollapseIcon sx={iconSx}/> : <CloseIcon sx={iconSx}/>}
        </ShellIconButton>
      </Box>
      <AppsDrawerBody/>
      <ResizeHandle
        title={TITLE_APPS}
        column={PANEL_COLUMN_APPS}
        edge='left'
        defaultWidth={APPS_DRAWER_WIDTH}
        minWidth={APPS_DRAWER_WIDTH_MIN}
        maxWidth={APPS_DRAWER_WIDTH_MAX}
        hasOwnLimits
        // Over an open app's frame, which AppFrames lays over the body from
        // outside this drawer and paints after it: the handle must stay
        // grabbable along the full height.
        sx={{zIndex: 1}}
      />
    </Paper>
  )
}


/**
 * What the drawer shows, on a desktop and in the phone's Apps sheet: the
 * apps (the search, then a row per app), or the selected app, as the old
 * shell's drawer shows AppsPanel or AppPanel by AppsSlice's `selectedApp`.
 * Picking a row selects its app, which starts it
 * (AppsSlice#setSelectedApp); Back returns to the apps and leaves it
 * running; Stop, in the app's menu, ends it.
 *
 * A phone's sheet is on the Escape ladder here, since its header is the
 * panel host's: Escape inside closes Apps and gives focus back to the More
 * button that opened it.
 *
 * @return {ReactElement}
 */
export function AppsDrawerBody() {
  const isMobile = useIsMobile()
  const selectedApp = useStore((state) => state.selectedApp)
  const setIsAppsVisible = useStore((state) => state.setIsAppsVisible)
  const [body, setBody] = useState(null)

  useEffect(() => {
    if (!body || !isMobile) {
      return undefined
    }
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      setIsAppsVisible(false)
      document.getElementById(MORE_BUTTON_ID)?.focus({preventScroll: true})
    }
    body.addEventListener('keydown', onKeyDown)
    return () => body.removeEventListener('keydown', onKeyDown)
  }, [body, isMobile, setIsAppsVisible])

  return (
    <Box
      ref={setBody}
      sx={{flex: '1 1 auto', minHeight: 0, height: '100%', display: 'flex', flexDirection: 'column'}}
      data-testid='AppsDrawer-Body'
    >
      {selectedApp ? <AppView app={selectedApp}/> : <AppsList/>}
    </Box>
  )
}


/**
 * The apps: the search, then one row per registry app (AppRow.jsx, the row
 * the old shell's listing draws too, here compact). A running app says so
 * on its row; there is no separate Running list and no Stop here, so a row
 * ends in one control, its pin, which docks the app on the app bar across
 * reloads (#1993).
 *
 * Focus moves in as it shows (§3.4): to the search on a desktop; on a phone
 * to the list itself, since a focused field would bring up the keyboard over
 * the sheet.
 *
 * @return {ReactElement}
 */
function AppsList() {
  const isMobile = useIsMobile()
  const theme = useTheme()
  const query = useStore((state) => state.appsQuery)
  const setQuery = useStore((state) => state.setAppsQuery)
  const runningApps = useStore((state) => state.runningApps)
  const pinnedAppNames = useStore((state) => state.pinnedAppNames)
  const togglePinnedApp = useStore((state) => state.togglePinnedApp)
  const setSelectedApp = useStore((state) => state.setSelectedApp)
  const searchRef = useRef(null)
  const listRef = useRef(null)

  useEffect(() => {
    (isMobile ? listRef : searchRef).current?.focus()
    // As it shows only: a resize while open leaves focus where it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const apps = AppsRegistry.filter((app) => matchesAppQuery(app, query))
  const buttonSize = isMobile ? TOUCH_TARGET : PANEL_BUTTON_DESKTOP
  const text = panelText(isMobile)
  const bodySx = {fontSize: text.textSize, lineHeight: `${text.lineHeight}px`}
  return (
    <Box
      ref={listRef}
      tabIndex={-1}
      sx={{
        'flex': '1 1 auto',
        'minHeight': 0,
        'overflowY': 'auto',
        'p': 1,
        '&:focus': {outline: 'none'},
      }}
      data-testid='AppsDrawer-List'
    >
      <InputBase
        inputRef={searchRef}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder='Search apps'
        startAdornment={<SearchIcon sx={{mr: 0.75, fontSize: 18, color: theme.palette.action.active}}/>}
        inputProps={{'aria-label': 'Search apps', 'data-testid': 'AppsDrawer-Search'}}
        sx={{
          'display': 'flex',
          'height': isMobile ? TOUCH_TARGET : SEARCH_HEIGHT_DESKTOP,
          'mb': 0.5,
          'px': 1,
          'boxSizing': 'border-box',
          'backgroundColor': theme.palette.background.paper,
          'border': `1px solid ${theme.palette.secondary.workspaceBorder}`,
          'borderRadius': `${theme.shape.borderRadius}px`,
          ...bodySx,
          '& input': {p: 0, height: '100%'},
          '&.Mui-focused': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-1px'},
        }}
      />
      {apps.map((app) => {
        const isPinned = pinnedAppNames.includes(app.appName)
        return (
          <AppRow
            key={app.appName}
            app={app}
            isRunning={runningApps.some((running) => running.appName === app.appName)}
            onOpen={() => setSelectedApp(app)}
            density={APP_ROW_COMPACT}
            actions={
              <ShellIconButton
                label={isPinned ? `Unpin ${appTitle(app)}` : `Pin ${appTitle(app)} to the Apps bar`}
                isPressed={isPinned}
                onClick={() => togglePinnedApp(app.appName)}
                size={buttonSize}
                sx={ROW_BUTTON_SX}
                data-testid={`app-pin-${app.appName}`}
              >
                {isPinned ? <PinnedIcon fontSize='small'/> : <PinIcon fontSize='small'/>}
              </ShellIconButton>
            }
            data-testid={`AppsDrawer-App-${app.appName}`}
          />
        )
      })}
      {apps.length === 0 &&
       <Typography color='text.secondary' sx={{px: 1, py: 0.5, ...bodySx}} data-testid='AppsDrawer-NoMatch'>
         No apps match.
       </Typography>}
    </Box>
  )
}


/**
 * The open app's part of a header: Back to the apps, its icon, its name and
 * its menu (AppMenu: Reload, Open in a new tab, Stop). On a desktop it is
 * the drawer's own header band (DrawerPaper); in a phone's sheet, whose
 * header is the panel host's, AppView draws it as a row of its own.
 *
 * Focus moves to Back as it shows.
 *
 * @property {object} app The selected app's registry entry
 * @property {number} buttonSize An icon button's size, in px
 * @return {ReactElement}
 */
function AppHeader({app, buttonSize}) {
  const setSelectedApp = useStore((state) => state.setSelectedApp)
  const backRef = useRef(null)

  // As it shows only.
  useEffect(() => {
    backRef.current?.focus()
  }, [])

  return (
    <>
      <ShellIconButton ref={backRef} label='Back to apps' onClick={() => setSelectedApp(null)} size={buttonSize}>
        <ArrowBackIcon fontSize='small'/>
      </ShellIconButton>
      <AppIcon app={app} size={APP_ICON_SIZE_HEADER}/>
      <Typography
        variant='body1'
        component='h2'
        noWrap
        sx={{flex: '1 1 auto', minWidth: 0, pl: 0.5, fontWeight: 'fontWeightMedium'}}
        data-testid='AppsDrawer-AppTitle'
      >
        {appTitle(app)}
      </Typography>
      <AppMenu
        app={app}
        renderTrigger={({label, ...trigger}) => (
          <ShellIconButton label={label} size={buttonSize} {...trigger}><MoreIcon fontSize='small'/></ShellIconButton>
        )}
      />
    </>
  )
}


/**
 * The selected app: the slot its frame is laid over, edge to edge, under
 * the header (the drawer's on a desktop, a row of its own in a phone's
 * sheet). The frame itself is not here: AppFrames owns it, so this view
 * coming and going (Back, a close, a pin, the breakpoint) never touches the
 * app's document (appFrameHost.jsx).
 *
 * @property {object} app The selected app's registry entry
 * @return {ReactElement}
 */
function AppView({app}) {
  const isMobile = useIsMobile()
  const theme = useTheme()
  const slotRef = useAppFrameSlotRef()
  return (
    <>
      {isMobile &&
       <Stack
         direction='row'
         alignItems='center'
         sx={{
           flexShrink: 0,
           minHeight: TOUCH_TARGET,
           px: PANEL_HEADER_PAD_END,
           gap: `${PANEL_HEADER_GAP}px`,
           borderBottom: `1px solid ${theme.palette.secondary.workspaceEdge}`,
         }}
         data-testid='AppsDrawer-AppHeader'
       >
         <AppHeader app={app} buttonSize={TOUCH_TARGET}/>
       </Stack>}
      <Box
        ref={slotRef}
        // No inset: the app's page has its own padding, and a card inside
        // the drawer would be a second frame around it. The frame follows
        // the slot's box (AppFrames.jsx).
        sx={{flex: '1 1 auto', minHeight: 0}}
        data-testid='AppsDrawer-AppSlot'
        data-app={app.appName}
      />
    </>
  )
}


/**
 * The pinned drawer collapsed (§2.7): a 46px bar on the right edge holding
 * the Apps button (which opens the column again), the docked apps (pinned
 * apps, then running ones; useAppsRail, which the old shell's Apps rail and
 * the ViewCube's inset share), and Unpin, which closes Apps. Picking a
 * docked app opens the column on it.
 *
 * Collapsing moves focus here: the button that collapsed the column is
 * gone, so the bar's Apps button takes focus as the bar shows, if nothing
 * else has it.
 *
 * @return {ReactElement}
 */
function AppBar() {
  const theme = useTheme()
  const {docked} = useAppsRail()
  const setSelectedApp = useStore((state) => state.setSelectedApp)
  const setIsAppsVisible = useStore((state) => state.setIsAppsVisible)
  const setIsAppsPinned = useStore((state) => state.setIsAppsPinned)
  const buttonRef = useRef(null)

  useEffect(() => {
    if (!document.activeElement || document.activeElement === document.body) {
      buttonRef.current?.focus()
    }
  }, [])

  const size = TOP_BAR_HEIGHT_DESKTOP - (2 * BAR_INSET)
  const onUnpin = () => {
    setIsAppsPinned(false)
    // The top bar's Apps button is back once this bar is gone.
    requestAnimationFrame(() => document.getElementById(APPS_BUTTON_ID)?.focus({preventScroll: true}))
  }
  return (
    <Paper
      component='aside'
      aria-label={`${TITLE_APPS} bar`}
      elevation={0}
      sx={{
        position: 'absolute',
        inset: 0,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: `${BAR_INSET}px`,
        py: `${BAR_INSET}px`,
        borderRadius: 0,
        backgroundColor: theme.palette.secondary.workspacePaper,
        borderLeft: `1px solid ${theme.palette.secondary.workspaceBorder}`,
      }}
      data-testid='AppBar'
    >
      <AppsButton ref={buttonRef} id={APP_BAR_BUTTON_ID} size={size} data-testid='AppBar-Apps'/>
      {docked.map(({app}) => (
        <ShellIconButton
          key={app.appName}
          label={appTitle(app)}
          onClick={() => {
            setSelectedApp(app)
            setIsAppsVisible(true)
          }}
          size={size}
          data-testid={`AppBar-${app.appName}`}
        >
          <AppIcon app={app} size={APP_ICON_SIZE}/>
        </ShellIconButton>
      ))}
      <Box sx={{flex: '1 1 auto'}}/>
      <ShellIconButton label={`Unpin ${TITLE_APPS}`} isPressed onClick={onUnpin} size={size} data-testid='AppBar-Unpin'>
        <PinnedIcon sx={{fontSize: theme.typography.body1.fontSize}}/>
      </ShellIconButton>
    </Paper>
  )
}
