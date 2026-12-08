import React, {ReactElement, useState} from 'react'
import {Box, Stack} from '@mui/material'
import {useIsMobile} from '../../Components/Hooks'
import useExistInFeature from '../../hooks/useExistInFeature'
import {LANDING_COVERING, LANDING_SHOWN} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import AppsDrawer from './AppsDrawer'
import BottomBar2 from './BottomBar2'
import EmptySession from './EmptySession'
import Landing from './Landing'
import LeftPanelHost from './LeftPanelHost'
import ChatPanel from './ChatPanel'
import PanelHost from './PanelHost'
import PanelSheet from './PanelSheet'
import PresentMode from './PresentMode'
import SessionsDrawer from './SessionsDrawer'
import ShellMounts from './ShellMounts'
import TopBar2 from './TopBar2'
import {ViewHostsProvider} from './viewHosts'
import {ChatHostProvider} from './chatHost'
import {AppFrameHostProvider} from './appFrameHost'
import {appsMode, appsOverlayWidth, appsSlotWidth} from './appsState'
import {appsDrawerWidthOf, barHeights} from './shellLayout'


/**
 * The new app shell's root (`?feature=shell2`, epic interface-200 #2460;
 * design/new/interface-shell.md). CadView mounts it in RootLandscape's
 * place (ShellSwitch), with the same props.
 *
 * Layout (§8 Slice 1): a row of `[sessions slot][main]`, where main holds
 * the top bar at its top, the bottom bar at its bottom and the panel slot
 * on its right, all over the canvas. The viewer (#viewer-container) is
 * CadView's, absolutely positioned before this root, so:
 * - the root and the sessions slot are in normal flow, which paints under
 *   the positioned viewer, as RootLandscape's root does (the Sessions
 *   drawer in the slot is positioned itself, so it paints over the viewer);
 * - main is positioned, so the bars inside it can be placed against it and
 *   paint over the viewer, and is `pointer-events: none` so the canvas
 *   keeps the pointer everywhere but on a capsule (Capsule turns them back
 *   on for itself).
 * ShellMounts stays outside main: pointer-events are inherited, and the
 * debug dock, walk controls and alerts must take clicks.
 *
 * The panel slot holds the panel host (slice 2, #2462): on a desktop the
 * right-hand stack of floating and pinned panels (PanelHost), on a phone
 * the bottom sheet (PanelSheet), so the slot spans the width there. The
 * sessions slot holds the Sessions drawer (slice 6, #2466) while it is
 * open: a column in the row on a desktop, so main and its bars start right
 * of it; fixed over the whole screen on a phone, so the slot takes no width.
 *
 * ViewHostsProvider (slice 4, #2464) wraps it all: the Cut and Display
 * content is owned in ShellMounts and drawn into the card in the bottom
 * bar, or the sheet in the panel slot (viewHosts.jsx).
 *
 * ChatHostProvider (slice 7, #2467) does the same for the chat: its one
 * BotChat is owned in ShellMounts and moved into the desktop frame
 * (ChatPanel, in main before the panel slot so the right-hand panels and
 * the bars paint over it) or the phone sheet (chatHost.jsx). Both only
 * where `assist` is on.
 *
 * The Apps slot (slice 8, #2468) is the row's last column, on a desktop
 * only: the Apps drawer pinned takes its width there (a full-height column
 * or the 46px app bar), so main and everything in it end left of it, and a
 * floating drawer is drawn from it over main's right edge, with the panel
 * slot moved left by its width (appsState.js#appsOverlayWidth): Apps is
 * nearest the right edge and the panel stack sits beside it, never under
 * it. AppFrameHostProvider lets the views that show an app (the drawer, the
 * phone sheet) give AppFrames, in ShellMounts, the slot its frame is laid
 * over (appFrameHost.jsx).
 *
 * Present mode (slice 9, #2469) hides both bars by a transform on each
 * bar's own element (presentModeState.js#barHideProps), so nothing here moves
 * or resizes: the panel slot, the chat, the card and the Apps slot keep
 * the places the bars' heights give them. PresentMode, last in main so
 * its phone handles paint over the rest, adds the Escape step, the
 * desktop's edge peek over main and the phone's handles.
 *
 * The landing page (§2.9, Landing.jsx) is drawn over all of it when the
 * page was opened at the bare root: main is laid out but hidden under it,
 * and shows again as the page leaves.
 *
 * @property {string} pathPrefix App path prefix
 * @property {string} branch For version
 * @property {Function} selectWithShiftClickEvents For multi-select by the tree
 * @property {Function} deselectItems deselects currently selected element
 * @return {ReactElement}
 */
export default function ShellRoot({pathPrefix, branch, selectWithShiftClickEvents, deselectItems}) {
  const isMobile = useIsMobile()
  const vh = useStore((state) => state.vh)
  const bars = barHeights(isMobile)
  const isAssistOn = useExistInFeature('assist')
  const appsLayout = useStore((state) => appsMode(state, isMobile))
  const appsWidth = useStore(appsDrawerWidthOf)
  // State, not a ref: the edge peek listens once main exists.
  const [mainEl, setMainEl] = useState(null)
  const landingStage = useStore((state) => state.landingStage)
  const isLandingShown = landingStage === LANDING_SHOWN || landingStage === LANDING_COVERING
  return (
    <ViewHostsProvider>
      <ChatHostProvider>
        <AppFrameHostProvider>
          <Stack
            direction='row'
            alignItems='stretch'
            sx={{
              width: '100%',
              height: isMobile ? `${vh}px` : '100vh',
              overflow: 'hidden',
              // The theme's text colour, for everything in the shell that
              // inherits one (the Sessions drawer's title, Follow-up I,
              // #2506). The page's own is the day theme's whatever the
              // theme: BaseRoutes puts CssBaseline outside ThemeProvider,
              // so body gets MUI's default palette. Set here rather than
              // there so the old shell, under the same body, is unchanged.
              color: 'text.primary',
            }}
            data-testid='ShellRoot'
          >
            <Box sx={{flex: '0 0 auto'}} data-testid='ShellRoot-SessionsSlot'>
              <SessionsDrawer/>
            </Box>
            <Box
              ref={setMainEl}
              sx={{
                'position': 'relative',
                'flex': '1 1 auto',
                'minWidth': 0,
                'pointerEvents': 'none',
                // Under the landing page (§2.9) the chrome is laid out but
                // not shown, so the page can read where the bld chip is and
                // move its prompt box there. `visibility` also takes the
                // bars out of the tab order and away from the pointer
                // (Capsule turns pointer-events back on for itself).
                'opacity': isLandingShown ? 0 : 1,
                'visibility': isLandingShown ? 'hidden' : 'visible',
                'transition': 'opacity 500ms cubic-bezier(0.4, 0, 0.2, 1) 100ms',
                '@media (prefers-reduced-motion: reduce)': {transition: 'none'},
              }}
              data-testid='ShellRoot-Main'
            >
              {/* First in main, so the bars, the chat and the panels paint
                  over it: a session with no model (Follow-up Z). */}
              {isAssistOn && <EmptySession/>}
              <TopBar2 pathPrefix={pathPrefix} selectWithShiftClickEvents={selectWithShiftClickEvents}/>
              {isAssistOn && <ChatPanel/>}
              {/* The pinned tree (Follow-up X, #2552): the left column, over
                  the chat's veil and under the right-hand panels. */}
              {!isMobile && (
                <LeftPanelHost pathPrefix={pathPrefix} selectWithShiftClickEvents={selectWithShiftClickEvents}/>
              )}
              <Box
                sx={{
                  position: 'absolute',
                  top: bars.top,
                  bottom: bars.bottom,
                  right: appsOverlayWidth(appsLayout, appsWidth),
                  ...(isMobile ? {left: 0} : {}),
                }}
                data-testid='ShellRoot-PanelSlot'
              >
                {isMobile ? <PanelSheet/> : <PanelHost/>}
              </Box>
              <BottomBar2 deselectItems={deselectItems}/>
              <PresentMode mainEl={mainEl}/>
            </Box>
            {!isMobile && (
              <Box
                sx={{position: 'relative', flex: '0 0 auto', width: appsSlotWidth(appsLayout, appsWidth)}}
                data-testid='ShellRoot-AppsSlot'
              >
                <AppsDrawer/>
              </Box>
            )}
            <ShellMounts/>
            <Landing/>
          </Stack>
        </AppFrameHostProvider>
      </ChatHostProvider>
    </ViewHostsProvider>
  )
}
