import React, {ReactElement, useState} from 'react'
import {Box} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {useIsMobile} from '../../Components/Hooks'
import ProfileControl from '../../Components/Profile/ProfileControl'
import ShareControl from '../../Components/Share/ShareControl'
import useStore from '../../store/useStore'
import AppsButton from './AppsButton'
import Capsule from './Capsule'
import MoreMenu from './MoreMenu'
import NotesButton from './NotesButton'
import PathCapsule from './PathCapsule'
import PathDropdown from './PathDropdown'
import PropertiesButton from './PropertiesButton'
import SessionsToggle from './SessionsToggle'
import {APPS_COLLAPSED, appsMode} from './appsState'
import {BAR_TOP, BarEdgeContext, barHideProps, useIsBarHidden} from './presentModeState'
import {BAR_INSET, PATH_GROUP_BASIS, barHeights, shellIconSize} from './shellLayout'


/**
 * The new shell's top bar (design/new/interface-shell.md §2.1): Sessions on
 * the left, the path after it, the model's actions on the right.
 * Slice 2 (#2462) put the Notes button in the actions; slice 3 (#2463) the
 * path, Properties, Profile and Share, and a phone's More menu; slice 6
 * (#2466) the Sessions toggle (SessionsToggle); slice 8 (#2468) the Apps
 * button (AppsButton). The capsule height is the button size: 32px on a
 * desktop, the 44px target on a phone.
 *
 * The row is left-justified, as the mocks lay it out (Follow-up A, #2484):
 * the path's group takes the width the other two leave (PATH_GROUP_BASIS)
 * and holds the path at its left end, so the path starts beside Sessions
 * and grows with its crumbs, and the actions sit at the right end. On a
 * phone the path capsule itself stretches (PathCapsule), to the same end.
 *
 * - Desktop: `[Sessions][Path][Properties] … [Notes][Profile][Share][Apps]`.
 *   Apps is there while Apps is enabled (`isAppsEnabled`, its kill switch),
 *   except while the pinned drawer is collapsed: the app bar on the right
 *   edge holds the button then (AppsDrawer.jsx#AppBar).
 *   Properties is a capsule of its own after the path, as in the mocks.
 * - Phone: `[Sessions][Path, then Properties][Share][Profile][More]`, with
 *   Notes and Apps in More. The Mobile board drops Profile, but its menu holds what
 *   has no other home yet (Count my visits, which must stay there,
 *   analytics-consent.md; theme; Manage Profile; Clear Local Cache), and
 *   its control owns the login dialog that `#login:` and More's Sign in
 *   open, so it stays.
 *
 * ProfileControl and ShareControl are hosted unchanged, each mounted once
 * per form factor, so their effects run once: ProfileControl's refreshAuth
 * listener (the page's only one under the new shell; ShellMounts dropped its
 * own in this slice) and its login dialog's `login` hash, ShareControl's
 * `share` hash and its dialog (or, for a local file, its gate: the Disabled
 * stage, §3.1). Their buttons are today's toolbar buttons, sized down to
 * the capsule here.
 *
 * The path dropdown (slice 5, #2465) is mounted here, once, outside the
 * form factors' two layouts, and hangs from whichever path button is drawn
 * (PathCapsule's `crumbsRef`). Inside PathCapsule it would be remounted
 * when a resize crosses the phone breakpoint, since the path capsule moves
 * between two parents then, and lose what was typed in it.
 *
 * In Present mode (slice 9, #2469) the bar slides up out of sight and is
 * inert until peeked (presentModeState.js#barHideProps); its dropdowns know
 * they hang from the top bar through BarEdgeContext.
 *
 * @property {string} [pathPrefix] App path prefix, for the tree
 * @property {Function} [selectWithShiftClickEvents] CadView's tree
 *   selection, for the dropdown's rows
 * @return {ReactElement}
 */
export default function TopBar2({pathPrefix, selectWithShiftClickEvents}) {
  const isMobile = useIsMobile()
  const theme = useTheme()
  const isNotesEnabled = useStore((state) => state.isNotesEnabled)
  const isPropertiesEnabled = useStore((state) => state.isPropertiesEnabled)
  const isLoginEnabled = useStore((state) => state.isLoginEnabled)
  const isShareEnabled = useStore((state) => state.isShareEnabled)
  const isAppsButtonShown = useStore((state) => (
    !isMobile && state.isAppsEnabled && appsMode(state, false) !== APPS_COLLAPSED))
  const height = barHeights(isMobile).top
  const capsuleHeight = height - (2 * BAR_INSET)
  // State, not a ref: a cold `#s:` or `#n:` link opens the dropdown on the
  // first render that has the button to hang from.
  const [pathAnchor, setPathAnchor] = useState(null)
  const hide = barHideProps(BAR_TOP, useIsBarHidden(BAR_TOP), theme)
  return (
    <BarEdgeContext.Provider value={BAR_TOP}>
      <Box
        component='header'
        sx={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height,
          boxSizing: 'border-box',
          p: `${BAR_INSET}px`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-start',
          gap: `${BAR_INSET}px`,
          // The row itself lets the canvas between capsules take the pointer.
          pointerEvents: 'none',
          ...hide.sx,
        }}
        {...hide.attrs}
        data-testid='TopBar2'
      >
        <Capsule height={capsuleHeight} sx={{flex: '0 0 auto'}} data-testid='TopBar2-Sessions'>
          <SessionsToggle size={capsuleHeight}/>
        </Capsule>
        {isMobile ?
          <PathCapsule height={capsuleHeight} isPropertiesShown={isPropertiesEnabled} crumbsRef={setPathAnchor}/> :
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-start',
              gap: `${BAR_INSET}px`,
              minWidth: 0,
              flex: `1 1 ${PATH_GROUP_BASIS}px`,
            }}
            data-testid='TopBar2-PathGroup'
          >
            <PathCapsule height={capsuleHeight} crumbsRef={setPathAnchor}/>
            {isPropertiesEnabled && (
              <Capsule height={capsuleHeight}>
                <PropertiesButton size={capsuleHeight}/>
              </Capsule>
            )}
          </Box>}
        <Capsule
          height={capsuleHeight}
          sx={{flex: '0 0 auto', ...hostedButtonSx(capsuleHeight, theme)}}
          data-testid='TopBar2-Actions'
        >
          {(isNotesEnabled && !isMobile) && <NotesButton size={capsuleHeight}/>}
          {(isLoginEnabled && !isMobile) && <ProfileControl/>}
          {isShareEnabled && <ShareControl/>}
          {isAppsButtonShown && <AppsButton size={capsuleHeight}/>}
          {(isLoginEnabled && isMobile) && <ProfileControl/>}
          {isMobile && <MoreMenu/>}
        </Capsule>
        <PathDropdown
          anchorEl={pathAnchor}
          pathPrefix={pathPrefix}
          selectWithShiftClickEvents={selectWithShiftClickEvents}
        />
      </Box>
    </BarEdgeContext.Provider>
  )
}


/**
 * Today's toolbar buttons (TooltipIconButton's ToggleButton: 3em square
 * with a 5px margin, from the theme's StandardButton) sized to the
 * capsule's height, so ProfileControl and ShareControl sit in it as the
 * shell's own buttons do. Their accent focus ring matches ShellIconButton's
 * (§3.4), and so do their icons' size and ink (Follow-up A): the glyph of
 * the bar's group in `action.active`, over `.icon-share`'s 40px and full
 * contrast. Layout only; the controls are unchanged.
 *
 * @param {number} size The capsule's height
 * @param {object} theme The MUI theme
 * @return {object} sx for the capsule
 */
function hostedButtonSx(size, theme) {
  return {
    '& .MuiToggleButton-root': {
      width: size,
      height: size,
      margin: 0,
      padding: 0,
    },
    '& .MuiToggleButton-root svg': {
      width: shellIconSize(size),
      height: shellIconSize(size),
      fontSize: shellIconSize(size),
      fill: 'currentColor',
      color: theme.palette.action.active,
    },
    '& .MuiToggleButton-root.Mui-focusVisible': {
      outline: `2px solid ${theme.palette.accent.main}`,
      outlineOffset: '-2px',
    },
    '& .MuiAvatar-root': {
      width: size * AVATAR_FRACTION,
      height: size * AVATAR_FRACTION,
    },
  }
}


// The signed-in avatar's share of the button, as an icon's.
const AVATAR_FRACTION = 0.75
