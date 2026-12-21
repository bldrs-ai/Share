import React, {ReactElement, useEffect, useRef, useState} from 'react'
import {Box, ButtonBase, InputBase, Paper, Stack, Tooltip, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  Add as AddIcon,
  ArrowBack as ArrowBackIcon,
  Close as CloseIcon,
  PushPin as PinnedIcon,
  PushPinOutlined as PinIcon,
  StopCircleOutlined as StopIcon,
  ViewSidebar as CollapseIcon,
} from '@mui/icons-material'
import useApps from '../../Components/Apps/appsList'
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
  APPS_ROW_HEIGHT,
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


// The theme gives every IconButton a 5px margin, which would grow a row's
// 28px to 36px (and a phone's 44px to 54px); the rows' buttons sit flush.
const ROW_BUTTON_SX = {m: 0}


/**
 * The new shell's Apps drawer on a desktop (design/new/interface-shell.md
 * §2.7, Slice 8), drawn in ShellRoot's Apps slot, the row's last column:
 * - floating: 280px until resized, hanging from the top bar's Apps button
 *   between the bars, raised over the canvas's right edge (the slot takes
 *   no width);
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
          bottom: bars.bottom + BAR_INSET,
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
          pl: 2,
          pr: PANEL_HEADER_PAD_END,
          // PanelHeader's look: the selected wash while floating, the paper
          // set off by the hairline while pinned.
          backgroundColor: isPinned ? theme.palette.secondary.workspacePaper : theme.palette.secondary.selected,
          ...(isPinned ? {borderBottom: `1px solid ${theme.palette.secondary.workspaceEdge}`} : {}),
        }}
        data-testid='ShellAppsDrawer-Header'
      >
        <Typography
          variant='body1'
          component='h2'
          noWrap
          sx={{flex: '1 1 auto', minWidth: 0, fontWeight: 'fontWeightMedium'}}
        >
          {TITLE_APPS}
        </Typography>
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
 * apps (search, running apps with Stop, the available apps), or the
 * selected app, as the old shell's drawer shows AppsPanel or AppPanel by
 * AppsSlice's `selectedApp`. Picking an app (AppsListing's card, a running
 * row) selects it, which starts it (AppsSlice#setSelectedApp); Back returns
 * to the apps and leaves it running; Stop ends it.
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
 * The apps: the running apps (each with Stop; the section is always there,
 * "No apps running." when empty), the available apps, and the search below
 * them filtering both. Each is a one-line row in the shell's type and
 * spacing (Follow-up I, #2506, Follow-up AA, #2584) rather than the old
 * shell's image card (Components/Apps/AppEntry.jsx, which the old shell
 * keeps).
 *
 * Focus moves in as it shows (§3.4): to the search on a desktop, below the
 * lists; on a phone
 * to the list itself, since a focused field would bring up the keyboard over
 * the sheet.
 *
 * @return {ReactElement}
 */
function AppsList() {
  const isMobile = useIsMobile()
  const theme = useTheme()
  const apps = useApps()
  const query = useStore((state) => state.appsQuery)
  const setQuery = useStore((state) => state.setAppsQuery)
  const runningApps = useStore((state) => state.runningApps)
  const isLoadingToolbench = useStore((state) => state.toolbenchStatus === 'loading')
  const setSelectedApp = useStore((state) => state.setSelectedApp)
  const closeRunningApp = useStore((state) => state.closeRunningApp)
  const searchRef = useRef(null)
  const listRef = useRef(null)

  useEffect(() => {
    (isMobile ? listRef : searchRef).current?.focus()
    // As it shows only: a resize while open leaves focus where it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const running = runningApps.filter((app) => matchesAppQuery(app, query))
  const available = apps.filter((app) => matchesAppQuery(app, query))
  const rowHeight = isMobile ? TOUCH_TARGET : APPS_ROW_HEIGHT
  const buttonSize = isMobile ? TOUCH_TARGET : PANEL_BUTTON_DESKTOP
  const text = panelText(isMobile)
  const bodySx = {fontSize: text.textSize, lineHeight: `${text.lineHeight}px`}
  // The Running section is always there, so the drawer's shape doesn't
  // change when the first app starts; empty, it says so.
  return (
    <Box
      ref={listRef}
      tabIndex={-1}
      sx={{
        'flex': '1 1 auto',
        'minHeight': 0,
        'overflowY': 'auto',
        'pt': 0.5,
        'px': 1,
        'pb': 1,
        '&:focus': {outline: 'none'},
      }}
      data-testid='AppsDrawer-List'
    >
      <SectionLabel>Running</SectionLabel>
      {running.length > 0 ?
        running.map((app) => (
          <Stack
            key={app.appName}
            direction='row'
            alignItems='center'
            sx={{minHeight: rowHeight, gap: 0.5}}
            data-testid={`AppsDrawer-Running-${app.appName}`}
          >
            <ButtonBase
              aria-label={`Open ${app.appName}`}
              onClick={() => setSelectedApp(app)}
              sx={{
                'flex': '1 1 auto',
                'minWidth': 0,
                'minHeight': rowHeight,
                'justifyContent': 'flex-start',
                'gap': 1,
                'px': 1,
                'borderRadius': `${theme.shape.borderRadius}px`,
                '&:hover': {backgroundColor: theme.palette.action.hover},
                '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-2px'},
              }}
            >
              <AppIcon app={app}/>
              <Typography noWrap sx={bodySx}>{app.appName}</Typography>
            </ButtonBase>
            <ShellIconButton
              label={`Stop ${app.appName}`}
              onClick={() => closeRunningApp(app.appName)}
              size={buttonSize}
              sx={ROW_BUTTON_SX}
            >
              <StopIcon fontSize='small'/>
            </ShellIconButton>
          </Stack>
        )) :
        <EmptyLine sx={bodySx} testId='AppsDrawer-NoRunning'>
          {runningApps.length > 0 ? 'No running apps match.' : 'No apps running.'}
        </EmptyLine>}
      <SectionLabel>Available</SectionLabel>
      {available.map((app) => <AvailableApp key={app.appName} app={app} rowHeight={rowHeight} buttonSize={buttonSize}/>)}
      {isLoadingToolbench && <EmptyLine sx={bodySx} testId='AppsDrawer-LoadingToolbench'>Loading more apps...</EmptyLine>}
      {available.length === 0 && !isLoadingToolbench && <EmptyLine sx={bodySx} testId='AppsDrawer-NoMatch'>No apps match.</EmptyLine>}
      {/* After the lists, as the mocks draw it. */}
      <InputBase
        inputRef={searchRef}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder='Search more apps'
        inputProps={{'aria-label': 'Search apps', 'data-testid': 'AppsDrawer-Search'}}
        sx={{
          'display': 'flex',
          'height': rowHeight,
          'mt': 1,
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
    </Box>
  )
}


/**
 * The selected app: Back to the apps, its name, Stop, and the slot its frame
 * is laid over. The frame itself is not here: AppFrames owns it, so this
 * view coming and going (Back, a close, a pin, the breakpoint) never touches
 * the app's document (appFrameHost.jsx).
 *
 * Focus moves to Back as it shows.
 *
 * @property {object} app The selected app's registry entry
 * @return {ReactElement}
 */
function AppView({app}) {
  const isMobile = useIsMobile()
  const theme = useTheme()
  const setSelectedApp = useStore((state) => state.setSelectedApp)
  const closeRunningApp = useStore((state) => state.closeRunningApp)
  const slotRef = useAppFrameSlotRef()
  const backRef = useRef(null)

  // As it shows only.
  useEffect(() => {
    backRef.current?.focus()
  }, [])

  const buttonSize = isMobile ? TOUCH_TARGET : PANEL_BUTTON_DESKTOP
  // A panel header's measures (PanelHeader.jsx): its height, its gap, its
  // end padding, which a button at the start takes too; the title in the
  // header's medium weight, a size down, as the drawer's own title is the
  // header above it. Set off from the app by the edge hairline.
  return (
    <>
      <Stack
        direction='row'
        alignItems='center'
        sx={{
          flexShrink: 0,
          minHeight: isMobile ? TOUCH_TARGET : PANEL_HEADER_HEIGHT_DESKTOP,
          px: PANEL_HEADER_PAD_END,
          gap: `${PANEL_HEADER_GAP}px`,
          borderBottom: `1px solid ${theme.palette.secondary.workspaceEdge}`,
        }}
        data-testid='AppsDrawer-AppHeader'
      >
        <ShellIconButton ref={backRef} label='Back to apps' onClick={() => setSelectedApp(null)} size={buttonSize}>
          <ArrowBackIcon fontSize='small'/>
        </ShellIconButton>
        <AppIcon app={app} size={APP_ICON_SIZE_HEADER}/>
        <Typography
          variant='body2'
          component='h3'
          noWrap
          sx={{flex: '1 1 auto', minWidth: 0, pl: 0.5, fontWeight: 'fontWeightMedium'}}
        >
          {app.appName}
        </Typography>
        <ShellIconButton label={`Stop ${app.appName}`} onClick={() => closeRunningApp(app.appName)} size={buttonSize}>
          <StopIcon fontSize='small'/>
        </ShellIconButton>
      </Stack>
      <Box
        ref={slotRef}
        // A panel body's inset (NOTES_BODY_PAD's end), so the app's frame
        // sits in the drawer as a card's content does rather than against
        // its edges. The frame follows the slot's box (AppFrames.jsx).
        sx={{flex: '1 1 auto', minHeight: 0, m: 1}}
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
          label={app.appName}
          onClick={() => {
            setSelectedApp(app)
            setIsAppsVisible(true)
          }}
          size={size}
          data-testid={`AppBar-${app.appName}`}
        >
          <AppIcon app={app}/>
        </ShellIconButton>
      ))}
      <Box sx={{flex: '1 1 auto'}}/>
      <ShellIconButton label={`Unpin ${TITLE_APPS}`} isPressed onClick={onUnpin} size={size} data-testid='AppBar-Unpin'>
        <PinnedIcon sx={{fontSize: theme.typography.body1.fontSize}}/>
      </ShellIconButton>
    </Paper>
  )
}


/**
 * A section's small uppercase label (12px, secondary ink; panelText.js).
 *
 * @property {ReactElement} children The label
 * @return {ReactElement}
 */
function SectionLabel({children}) {
  const text = panelText(useIsMobile())
  return (
    <Typography
      variant='overline'
      component='h3'
      color='text.secondary'
      sx={{display: 'block', px: 1, pt: 1, fontSize: text.smallTextSize, lineHeight: `${text.lineHeight}px`}}
    >
      {children}
    </Typography>
  )
}


/**
 * A list's empty line: one line of secondary text in the rows' inset.
 *
 * @property {object} sx The body type
 * @property {string} testId Its test id
 * @property {ReactElement} children The line's text
 * @return {ReactElement}
 */
function EmptyLine({sx, testId, children}) {
  return <Typography color='text.secondary' sx={{px: 1, py: 0.5, ...sx}} data-testid={testId}>{children}</Typography>
}


/**
 * An available app: one line, its icon, its name (the registry has no
 * display name, so the entry's `appName`, as its running row, its header
 * and Stop say) and an add button. The row opens the app (selecting it
 * starts it, AppsSlice#setSelectedApp) and so does Add. The `description`,
 * the second line the old card shows, is the row's tooltip and its
 * accessible description, so the row stays one line (Follow-up AA, #2584).
 *
 * Its pin docks it on the app bar across reloads (#1993), with the old
 * card's names and test id. It shows on the row's hover and when focus
 * lands on it with the keyboard, and always on a phone, which has no hover.
 * Hidden by opacity, not display, so it stays in the tab order and the
 * accessibility tree; the pin's own focus ring shows it.
 *
 * @property {object} app A registry entry
 * @property {number} rowHeight A row's least height
 * @property {number} buttonSize An icon button's size
 * @return {ReactElement}
 */
function AvailableApp({app, rowHeight, buttonSize}) {
  const isMobile = useIsMobile()
  const theme = useTheme()
  const setSelectedApp = useStore((state) => state.setSelectedApp)
  const isPinned = useStore((state) => state.pinnedAppNames.includes(app.appName))
  const togglePinnedApp = useStore((state) => state.togglePinnedApp)
  const text = panelText(isMobile)
  const open = (
    <ButtonBase
      onClick={() => setSelectedApp(app)}
      sx={{
        'flex': '1 1 auto',
        'minWidth': 0,
        'minHeight': rowHeight,
        'justifyContent': 'flex-start',
        'gap': 1,
        'px': 1,
        'borderRadius': `${theme.shape.borderRadius}px`,
        '&:hover': {backgroundColor: theme.palette.action.hover},
        '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-2px'},
      }}
    >
      <AppIcon app={app}/>
      <Typography noWrap sx={{fontSize: text.textSize, lineHeight: `${text.lineHeight}px`}}>{app.appName}</Typography>
    </ButtonBase>
  )
  return (
    <Stack
      direction='row'
      alignItems='center'
      sx={{
        'minHeight': rowHeight,
        'gap': 0.5,
        '&:hover [data-pin], &:has(:focus-visible) [data-pin]': {opacity: 1},
      }}
      data-testid={`AppsDrawer-Available-${app.appName}`}
    >
      {app.description ?
        <Tooltip title={app.description} describeChild enterDelay={500} placement='left'>{open}</Tooltip> :
        open}
      <ShellIconButton
        label={isPinned ? `Unpin ${app.appName}` : `Pin ${app.appName} to the Apps bar`}
        isPressed={isPinned}
        onClick={() => togglePinnedApp(app.appName)}
        size={buttonSize}
        data-testid={`app-pin-${app.appName}`}
        data-pin=''
        sx={{...ROW_BUTTON_SX, opacity: isMobile ? 1 : 0, transition: 'none'}}
      >
        {isPinned ? <PinnedIcon fontSize='small'/> : <PinIcon fontSize='small'/>}
      </ShellIconButton>
      <ShellIconButton label={`Add ${app.appName}`} onClick={() => setSelectedApp(app)} size={buttonSize} sx={ROW_BUTTON_SX}>
        <AddIcon fontSize='small'/>
      </ShellIconButton>
    </Stack>
  )
}


/**
 * @property {object} app A registry entry
 * @property {number} [size] Its side, in px
 * @return {ReactElement}
 */
function AppIcon({app, size = APP_ICON_SIZE}) {
  return <img src={app.icon} alt='' width={size} height={size}/>
}
