import React, {ReactElement, useEffect, useState} from 'react'
import {Box, Divider, MenuItem, MenuList, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {Check as CheckIcon} from '@mui/icons-material'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import {panelText} from '../../Containers/Shell/panelText'
import {
  PATH_ROW_HEIGHT,
  TOUCH_TARGET,
  VERSION_DOT_SIZE,
  VERSION_ROW_MIN_HEIGHT,
} from '../../Containers/Shell/shellLayout'
import {useIsMobile} from '../Hooks'
import {commitMeta, commitTitle, currentCommitIndex, refName, shortSha} from './versionRows'


/**
 * How long an empty list waits before saying why it is empty, as
 * VersionsTimeline does: the commits are fetched once auth has settled, so
 * until then empty means not yet. After it, a signed-out reader (a private
 * repo answers them nothing) is asked to sign in, and a signed-in one is
 * told the copy has no saved versions.
 */
const LOGIN_MESSAGE_DELAY_MS = 4000


// The same monospace stack the load report card uses: the theme names no
// Mono token yet (redesign pass, 2026-12-11), and a sha is data.
const MONO = 'monospace'

// How many lines a message wraps to before it is cut; the full text is the
// row's tooltip (its `title`).
const MESSAGE_MAX_LINES = 2


// The design system's medium weight: the current version's message.
const WEIGHT_MEDIUM = 500


/**
 * The Versions list as the new shell draws it (design/new/interface-shell.md
 * §2.1, Follow-up C, #2486), inside the panel host's Versions tenant
 * (Containers/Shell/panels.jsx). VersionsPanel draws it when hosted; the
 * old shell keeps VersionsTimeline, unchanged.
 *
 * Laid out as the mocks' Versions menu: a line saying which ref is on
 * screen (the host's header already says "Versions", so the body does not
 * repeat it), then one row per commit, newest first: a radio dot (filled
 * on the version on screen), the message's first line (medium weight on the
 * current one) over who made it and when, the short sha, and a check on the
 * current row. A row is a `menuitemradio`, so the arrow keys move through
 * the list (MenuList) and Enter or a click opens that version, as a
 * timeline item's click does. While an older version is on screen, "Back
 * to the latest version" follows, which is the old title bar's Refresh
 * (VersionsPanel#navigateToMain).
 *
 * @property {Array<object>} commits From useVersions, newest first
 * @property {string} currentRef The route's branch or sha
 * @property {boolean} isLoading The fetch is in flight
 * @property {boolean} hasError The fetch failed
 * @property {Function} onSelect Given a row's index, opens that commit
 * @property {Function} onLatest Opens the newest version
 * @return {ReactElement}
 */
export default function VersionsList({commits, currentRef, isLoading, hasError, onSelect, onLatest}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const {user} = useAuth0()
  const text = panelText(isMobile)
  const [isLoginMessageShown, setIsLoginMessageShown] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => {
      if (commits.length === 0) {
        setIsLoginMessageShown(true)
      }
    }, LOGIN_MESSAGE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [commits])

  const current = currentCommitIndex(commits, currentRef)
  // A pinned sha is a version that isn't the newest, even where it is not
  // among the listed commits.
  const isOlderShown = commits.length > 0 && current !== 0
  const refLabel = refName(currentRef)
  const now = new Date()
  let status = null
  if (hasError) {
    // Never the raw error: it can carry the file's path or name.
    status = 'Could not load versions. Check your connection and reopen Versions to try again.'
  } else if (commits.length === 0) {
    if (isLoginMessageShown && !isLoading) {
      status = user ? 'This copy has no saved versions yet.' : 'Sign in to see this model\'s versions.'
    } else {
      status = 'Loading versions…'
    }
  }
  return (
    <Box sx={{display: 'flex', flexDirection: 'column', gap: 0.25, p: 0.5}} data-testid='VersionsList'>
      <Box sx={{px: 1, py: 0.25}} data-testid='VersionsList-Header'>
        <Typography
          color='text.secondary'
          sx={{fontSize: text.smallTextSize, lineHeight: `${text.lineHeight}px`}}
          title={currentRef}
        >
          On <span style={{fontFamily: MONO}}>{refLabel}</span>
        </Typography>
      </Box>
      {status && (
        <Typography
          color='text.secondary'
          sx={{px: 1, py: 0.5, fontSize: text.textSize, lineHeight: `${text.lineHeight}px`}}
          data-testid='VersionsList-Status'
        >
          {status}
        </Typography>
      )}
      {commits.length > 0 && (
        <MenuList
          aria-label='Versions'
          disablePadding
          sx={{display: 'flex', flexDirection: 'column', gap: 0.25}}
          // Kept from VersionsTimeline, which the old shell's specs and the
          // new shell's TopBar2.spec read the rows from.
          data-testid='timeline-list'
        >
          {commits.map((commit, i) => {
            const isCurrent = i === current
            return (
              <MenuItem
                key={commit.sha ?? i}
                role='menuitemradio'
                aria-checked={isCurrent}
                title={commit.commitMessage}
                onClick={() => onSelect(i)}
                sx={{
                  'minHeight': isMobile ? TOUCH_TARGET : VERSION_ROW_MIN_HEIGHT,
                  'whiteSpace': 'normal',
                  'alignItems': 'center',
                  'px': 1,
                  'py': 0.5,
                  'gap': 1,
                  'borderRadius': `${theme.shape.borderRadius}px`,
                  'backgroundColor': isCurrent ? theme.palette.secondary.selected : 'transparent',
                  '&:hover': {backgroundColor: isCurrent ? theme.palette.secondary.selected : theme.palette.action.hover},
                  '&.Mui-focusVisible': {
                    backgroundColor: isCurrent ? theme.palette.secondary.selected : theme.palette.action.hover,
                    outline: `2px solid ${theme.palette.accent.main}`,
                    outlineOffset: '-2px',
                  },
                }}
                data-testid='VersionsList-Row'
                data-sha={commit.sha}
              >
                <Box
                  aria-hidden='true'
                  sx={{
                    flex: '0 0 auto',
                    width: VERSION_DOT_SIZE,
                    height: VERSION_DOT_SIZE,
                    borderRadius: '50%',
                    backgroundColor: isCurrent ? theme.palette.action.active : 'transparent',
                    boxShadow: `inset 0 0 0 1px ${theme.palette.action.active}`,
                  }}
                  data-testid='VersionsList-Dot'
                />
                <Box sx={{flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column'}}>
                  <Typography
                    sx={{
                      fontSize: text.textSize,
                      lineHeight: `${text.lineHeight}px`,
                      fontWeight: isCurrent ? WEIGHT_MEDIUM : undefined,
                      overflowWrap: 'anywhere',
                      display: '-webkit-box',
                      WebkitBoxOrient: 'vertical',
                      WebkitLineClamp: MESSAGE_MAX_LINES,
                      overflow: 'hidden',
                    }}
                    data-testid='VersionsList-Message'
                  >
                    {commitTitle(commit.commitMessage)}
                  </Typography>
                  {/* Who and when wrap rather than truncate, so the date always shows; the sha ends the line. */}
                  <Box sx={{display: 'flex', alignItems: 'baseline', gap: 1}}>
                    <Typography
                      color='text.secondary'
                      sx={{flex: '1 1 auto', minWidth: 0, fontSize: text.smallTextSize, lineHeight: `${text.lineHeight}px`}}
                    >
                      {commitMeta(commit, i === 0, now)}
                    </Typography>
                    <Typography
                      color='text.secondary'
                      sx={{flex: '0 0 auto', fontFamily: MONO, fontSize: text.smallTextSize, lineHeight: `${text.lineHeight}px`}}
                      data-testid='VersionsList-Sha'
                    >
                      {shortSha(commit.sha)}
                    </Typography>
                  </Box>
                </Box>
                {isCurrent && (
                  <CheckIcon
                    aria-hidden='true'
                    sx={{flex: '0 0 auto', fontSize: theme.typography.body1.fontSize, color: theme.palette.action.active}}
                    data-testid='VersionsList-Check'
                  />
                )}
              </MenuItem>
            )
          })}
          {isOlderShown && <Divider sx={{my: 0.25, mx: 0.5, borderColor: theme.palette.secondary.workspaceEdge}}/>}
          {isOlderShown && (
            <MenuItem
              onClick={onLatest}
              sx={{
                'minHeight': 0,
                'height': isMobile ? TOUCH_TARGET : PATH_ROW_HEIGHT,
                'px': 1,
                'borderRadius': `${theme.shape.borderRadius}px`,
                'color': theme.palette.accent.main,
                'fontSize': text.textSize,
                'lineHeight': `${text.lineHeight}px`,
                '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-2px'},
              }}
              data-testid='VersionsList-Latest'
            >
              Back to the latest version
            </MenuItem>
          )}
        </MenuList>
      )}
    </Box>
  )
}
