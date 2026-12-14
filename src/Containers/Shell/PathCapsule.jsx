import React, {ReactElement, useEffect, useMemo, useRef} from 'react'
import {useLocation} from 'react-router-dom'
import {Box, ButtonBase, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  AccountTree as TreeIcon,
  ChevronRight as ChevronRightIcon,
  Search as SearchIcon,
} from '@mui/icons-material'
import {useIsMobile} from '../../Components/Hooks'
import {selectReadModel} from '../../store/IFCSlice'
import useStore from '../../store/useStore'
import Capsule, {CAPSULE_CONTROL_CLASS} from './Capsule'
import {FormatChip, SourceChip} from './PathChips'
import PropertiesButton from './PropertiesButton'
import ShellIconButton from './ShellIconButton'
import {
  CAPSULE_WASH_INSET,
  PATH_CAPSULE_PAD,
  PATH_CRUMB_MAX_WIDTH,
  PATH_CRUMB_MAX_WIDTH_DESKTOP,
  PATH_DIVIDER_HEIGHT,
  PATH_DIVIDER_WIDTH,
} from './shellLayout'
import {formatOf, pathCrumbs, sourceOf} from './pathCrumbs'
import {
  PATH_CRUMB_ATTR,
  PATH_DROPDOWN_ID,
  PATH_SCOPE_ELEMENT,
  PATH_SCOPE_MODEL,
  openingPathMode,
  pathDropdownMode,
  pathScopeOf,
  togglePathScope,
} from './pathDropdownState'


// The design system's weights, as the workspace TopBar uses them: regular
// for the path, medium for the "you are here" crumb.
const WEIGHT_REGULAR = 400
const WEIGHT_MEDIUM = 500


/**
 * The top bar's path (design/new/interface-shell.md §2.1, Slice 3): where
 * the model lives, its format, the model and the selected element.
 *
 * - Desktop: the source chip, the format chip, the tree icon, then the
 *   crumbs, in one capsule. Properties has a capsule of its own after it
 *   (TopBar2), as in the mocks.
 * - Phone: the tree icon, the crumbs, then Properties, in one capsule that
 *   takes the bar's free width. The bar draws no chips (the Mobile board
 *   has none); a phone reaches Versions and the load report through the
 *   same chips in the path dropdown's first row (PathChips.jsx
 *   #PhonePathChips; Follow-up AG, #2595).
 *
 * The tree icon (Follow-up AF, #2594) says there is a tree behind the path:
 * the owner asked for "a visual emphasis that there's a tree there for
 * clicking". It is a second control for the model crumb's scope, so it
 * does what that crumb does (togglePathScope with PATH_SCOPE_MODEL), shows
 * the same open state, and carries the crumbs' PATH_CRUMB_ATTR so a
 * pointer down on it is not the dropdown's click-away. The dropdown hangs
 * from whichever of the two opened it, and Escape gives focus back there.
 * It is drawn only where the crumbs are controls (isOpenable).
 *
 * Each crumb is a control of its own (Follow-up M, #2515) that opens the
 * path dropdown (§2.2, slice 5, #2465) on its own scope: the model crumb on
 * the whole model, the element crumb on the selected element
 * (pathDropdownState.js#togglePathScope). Using the other crumb while one
 * is open switches scope; using the open one again closes. A desktop
 * separates them with `/` and marks the last crumb, the most specific one,
 * with a magnifier; the model crumb's shows only on hover, keyboard focus
 * or while its dropdown is open. A phone keeps the Mobile board's chevron
 * and no magnifiers. A desktop opens on the search field, a phone on the
 * tree (pathDropdownState.js#openingPathMode). The dropdown itself is
 * mounted once in TopBar2 and hangs from the open crumb through
 * `crumbsRef`. Where neither search nor the tree is enabled (§3.1) the
 * crumbs are plain text, as before. Their naming is the workspace
 * TopBar's (pathCrumbs.js), without the project crumb: §2.1 lists
 * source, format, model and element.
 *
 * The capsule ends at its content (Follow-up J, #2507): PATH_CAPSULE_PAD
 * between the hairline and what it draws first and last, the same at both
 * ends. The crumbs' buttons are capsule controls (Capsule.jsx), so where one
 * is first or last its own padding and wash inset make up that pad, and
 * the capsule adds none on that side. On a desktop a crumb's cap is a share
 * of the path's group, not of the capsule (shellLayout.js
 * #PATH_CRUMB_MAX_WIDTH_DESKTOP), so no room is kept after the crumbs.
 *
 * @property {number} height The capsule's height
 * @property {boolean} [isPropertiesShown] Whether to put Properties after
 *   the crumbs (phone; only while an element is selected)
 * @property {Function} [crumbsRef] Given the open scope's crumb, for the
 *   dropdown to hang from
 * @return {ReactElement}
 */
export default function PathCapsule({height, isPropertiesShown = false, crumbsRef}) {
  const isMobile = useIsMobile()
  const theme = useTheme()
  const location = useLocation()
  // The indexed model while geometry still streams (open-205 #2029), as
  // the workspace TopBar reads it.
  const model = useStore(selectReadModel)
  const routeResult = useStore((state) => state.modelPath)
  const selectedElement = useStore((state) => state.selectedElement)
  const {crumbs} = pathCrumbs({pathname: location.pathname, model, selectedElement})
  const isOpenable = useStore((state) => openingPathMode(state, isMobile) !== null)
  const isOpen = useStore((state) => pathDropdownMode(state) !== null)
  // A string, not pathScopeOf's object: a new object per read would
  // re-render on every store write.
  const scopeKind = useStore((state) => pathScopeOf(state).kind)
  const isModelOpen = isOpen && scopeKind === PATH_SCOPE_MODEL
  // The crumbs' buttons by scope, for the dropdown to hang from the open
  // one. Refs, not state: TopBar2 holds the anchor as state already.
  const crumbEls = useRef({})
  const crumbRefs = useMemo(() => ({
    [PATH_SCOPE_MODEL]: (el) => {
      crumbEls.current[PATH_SCOPE_MODEL] = el
    },
    [PATH_SCOPE_ELEMENT]: (el) => {
      crumbEls.current[PATH_SCOPE_ELEMENT] = el
    },
    [TREE_BUTTON]: (el) => {
      crumbEls.current[TREE_BUTTON] = el
    },
  }), [])
  // Which control last opened the model's scope, the tree icon or the
  // model crumb, so the dropdown hangs from it and Escape returns there. A
  // link's dropdown, opened by neither, hangs from the crumb.
  const isTreeButtonOpener = useRef(false)
  // After every render, as the element crumb comes and goes with the
  // selection: the open scope's control, else the model crumb (a search's
  // Enter can drop the element crumb while its scope stays open). Setting
  // the same element again is a no-op for TopBar2's state.
  useEffect(() => {
    if (crumbsRef) {
      crumbsRef(isOpenable ? anchorOf(crumbEls.current, scopeKind, isTreeButtonOpener.current) : null)
    }
  })
  const crumbNodes = crumbs.map((crumb, i) => {
    const isLast = i === crumbs.length - 1
    const kind = crumb.key === 'element' ? PATH_SCOPE_ELEMENT : PATH_SCOPE_MODEL
    const isCrumbOpen = isOpen && scopeKind === kind
    const label = (
      <Typography
        variant='body2'
        noWrap
        title={crumb.tip}
        aria-current={(isLast && !isOpenable) ? 'location' : undefined}
        sx={{
          flex: '0 1 auto',
          minWidth: 0,
          fontWeight: isLast ? WEIGHT_MEDIUM : WEIGHT_REGULAR,
        }}
        data-testid={`TopBar2-Crumb-${crumb.key}`}
      >
        {crumb.label}
      </Typography>
    )
    // The model keeps its width; the element takes what is left and
    // ellipsizes first (the Mobile board's rule).
    const fit = {
      flex: isLast ? '0 1 auto' : '0 0 auto',
      minWidth: isLast ? 0 : undefined,
      maxWidth: isLast ? undefined : (isMobile ? PATH_CRUMB_MAX_WIDTH : PATH_CRUMB_MAX_WIDTH_DESKTOP),
    }
    return (
      <React.Fragment key={crumb.key}>
        {i > 0 && (isMobile ? (
          <ChevronRightIcon
            aria-hidden='true'
            sx={{flex: '0 0 auto', mx: -0.75, fontSize: theme.typography.body1.fontSize, color: 'text.secondary'}}
          />
        ) : (
          // The mocks' desktop separator (Follow-up M, #2515).
          <Typography
            variant='body2'
            aria-hidden='true'
            sx={{flex: '0 0 auto', color: 'text.secondary'}}
            data-testid='TopBar2-CrumbSeparator'
          >
            /
          </Typography>
        ))}
        {isOpenable ? (
          <ButtonBase
            ref={crumbRefs[kind]}
            aria-label={`Search in ${crumb.label}`}
            aria-haspopup='dialog'
            aria-expanded={isCrumbOpen}
            aria-controls={isCrumbOpen ? PATH_DROPDOWN_ID : undefined}
            aria-current={isLast ? 'location' : undefined}
            onClick={() => {
              if (kind === PATH_SCOPE_MODEL) {
                isTreeButtonOpener.current = false
              }
              togglePathScope(useStore.getState(), kind, isMobile)
            }}
            className={CAPSULE_CONTROL_CLASS}
            sx={{
              ...fit,
              'justifyContent': 'flex-start',
              // The capsule's height, as the shell's other buttons take it,
              // not 100%: the 44px touch target on a phone.
              'height': height,
              'gap': 0.5,
              // With the control's wash inset, the capsule's end pad.
              'px': `${PATH_CAPSULE_PAD - CAPSULE_WASH_INSET}px`,
              'borderRadius': `${theme.shape.borderRadius}px`,
              'backgroundColor': isCrumbOpen ? theme.palette.secondary.selected : 'transparent',
              '&:hover': {backgroundColor: isCrumbOpen ? theme.palette.secondary.selected : theme.palette.action.hover},
              '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-2px'},
              // The model crumb's magnifier is revealed by a pointer or
              // keyboard focus on the crumb (progressive reveal, Follow-up
              // M), and stays while its dropdown is open.
              [`&:hover .${CRUMB_SEARCH_CLASS}, &.Mui-focusVisible .${CRUMB_SEARCH_CLASS}`]: {opacity: 1},
            }}
            {...{[PATH_CRUMB_ATTR]: kind}}
            data-testid={`TopBar2-PathButton-${crumb.key}`}
          >
            {label}
            {!isMobile && (
              <SearchIcon
                aria-hidden='true'
                className={CRUMB_SEARCH_CLASS}
                sx={{
                  flex: '0 0 auto',
                  fontSize: theme.typography.body1.fontSize,
                  color: 'text.secondary',
                  // Always on the last crumb (the most specific one that
                  // can be searched); on the others, held in place but
                  // transparent until revealed, so revealing it moves
                  // nothing under the pointer.
                  opacity: (isLast || isCrumbOpen) ? 1 : 0,
                  transition: theme.transitions.create('opacity', {duration: theme.transitions.duration.shortest}),
                  [REDUCED_MOTION]: {transition: 'none'},
                }}
                data-testid={`TopBar2-CrumbSearch-${crumb.key}`}
              />
            )}
          </ButtonBase>
        ) : <Box sx={{...fit, display: 'flex'}}>{label}</Box>}
      </React.Fragment>
    )
  })
  // What the capsule draws first: a desktop's chips (SourceChip and
  // FormatChip draw nothing without a source or a format), else the tree
  // icon, a capsule control as the crumbs are.
  const hasChip = !isMobile && (sourceOf(routeResult) !== null || formatOf(routeResult, model) !== null)
  const isButtonFirst = isOpenable && !hasChip
  const isButtonLast = isOpenable && !isPropertiesShown
  return (
    <Capsule
      height={height}
      component='nav'
      aria-label='Path'
      sx={{
        minWidth: 0,
        flex: isMobile ? '1 1 auto' : '0 1 auto',
        gap: 0.75,
        pl: isButtonFirst ? 0 : `${PATH_CAPSULE_PAD}px`,
        pr: (isPropertiesShown || isButtonLast) ? 0 : `${PATH_CAPSULE_PAD}px`,
        overflow: 'hidden',
      }}
      data-testid='TopBar2-Path'
    >
      {!isMobile && <SourceChip/>}
      {!isMobile && <FormatChip/>}
      {isOpenable && (
        <ShellIconButton
          ref={crumbRefs[TREE_BUTTON]}
          label={TREE_BUTTON_LABEL}
          aria-haspopup='dialog'
          aria-expanded={isModelOpen}
          aria-controls={isModelOpen ? PATH_DROPDOWN_ID : undefined}
          isActive={isModelOpen}
          onClick={() => {
            isTreeButtonOpener.current = true
            togglePathScope(useStore.getState(), PATH_SCOPE_MODEL, isMobile)
          }}
          // The capsule's height: the 44px touch target on a phone.
          size={height}
          {...{[PATH_CRUMB_ATTR]: PATH_SCOPE_MODEL}}
          data-testid='TopBar2-TreeButton'
        >
          <TreeIcon/>
        </ShellIconButton>
      )}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          minWidth: 0,
          flex: isMobile ? '1 1 auto' : '0 1 auto',
          // The crumbs' own padding spaces them from the separator.
          gap: 0,
        }}
        data-testid='TopBar2-PathCrumbs'
      >
        {crumbNodes}
      </Box>
      {isPropertiesShown && (
        <>
          <Box
            aria-hidden='true'
            sx={{
              flex: '0 0 auto',
              width: PATH_DIVIDER_WIDTH,
              height: PATH_DIVIDER_HEIGHT,
              ml: 'auto',
              backgroundColor: theme.palette.secondary.workspaceEdge,
            }}
          />
          <PropertiesButton size={height}/>
        </>
      )}
    </Capsule>
  )
}


// The crumbs' magnifiers, for the model crumb's reveal on hover and focus.
const CRUMB_SEARCH_CLASS = 'TopBar2-CrumbSearch'


const REDUCED_MOTION = '@media (prefers-reduced-motion: reduce)'


// The tree icon's key among the path's controls (crumbEls).
const TREE_BUTTON = 'tree'


/** The tree icon's accessible name and tooltip (Follow-up AF, #2594) */
export const TREE_BUTTON_LABEL = 'Browse the model tree'


/**
 * The control the path dropdown hangs from: the open scope's, where the
 * model's scope has two (the tree icon and the model crumb) the one that
 * opened it, else the model crumb.
 *
 * @param {object} els The path's controls by scope, and the tree icon's
 * @param {string} scopeKind The open scope (pathScopeOf)
 * @param {boolean} isTreeButtonOpener The tree icon opened the model's scope
 * @return {HTMLElement|null}
 */
export function anchorOf(els, scopeKind, isTreeButtonOpener) {
  if (scopeKind === PATH_SCOPE_MODEL && isTreeButtonOpener && els[TREE_BUTTON]) {
    return els[TREE_BUTTON]
  }
  return els[scopeKind] ?? els[PATH_SCOPE_MODEL] ?? null
}
