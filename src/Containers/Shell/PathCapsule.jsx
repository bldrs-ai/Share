import React, {ReactElement, useEffect, useMemo, useRef, useState} from 'react'
import {useLocation} from 'react-router-dom'
import {Box, ButtonBase, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {ChevronRight as ChevronRightIcon, Search as SearchIcon} from '@mui/icons-material'
import {useIsMobile} from '../../Components/Hooks'
import LoadReportCard from '../../Components/LoadReport/LoadReportCard'
import {SAVE_TAB_GITHUB} from '../../Components/Open/saveModelTabs'
import {selectReadModel} from '../../store/IFCSlice'
import useStore from '../../store/useStore'
import BarDropdown from './BarDropdown'
import Capsule, {CAPSULE_CONTROL_CLASS} from './Capsule'
import PropertiesButton from './PropertiesButton'
import ShellChip from './ShellChip'
import {
  CAPSULE_WASH_INSET,
  LOAD_REPORT_VIEWPORT_MARGIN,
  LOAD_REPORT_WIDTH,
  PATH_CAPSULE_PAD,
  PATH_CRUMB_MAX_WIDTH,
  PATH_CRUMB_MAX_WIDTH_DESKTOP,
  PATH_DIVIDER_HEIGHT,
  PATH_DIVIDER_WIDTH,
} from './shellLayout'
import {SOURCE_GITHUB, formatOf, pathCrumbs, sourceOf} from './pathCrumbs'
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
 * - Desktop: the source chip, the format chip, then the crumbs, in one
 *   capsule. Properties has a capsule of its own after it (TopBar2), as in
 *   the mocks.
 * - Phone: the crumbs, then Properties, in one capsule that takes the bar's
 *   free width. The chips are a desktop affordance (the Mobile board has
 *   none); the load report stays reachable on a phone through the
 *   snackbar's report, and Versions through a `#v:` link, until the path
 *   dropdown (slice 5) gives a phone more room.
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
  }), [])
  // After every render, as the element crumb comes and goes with the
  // selection: the open scope's crumb, else the model's (a search's Enter
  // can drop the element crumb while its scope stays open). Setting the
  // same element again is a no-op for TopBar2's state.
  useEffect(() => {
    if (crumbsRef) {
      crumbsRef(isOpenable ? (crumbEls.current[scopeKind] ?? crumbEls.current[PATH_SCOPE_MODEL] ?? null) : null)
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
            onClick={() => togglePathScope(useStore.getState(), kind, isMobile)}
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
  // FormatChip draw nothing without a source or a format), else the crumbs.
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


/**
 * Where the model lives (§2.1). For a GitHub model it opens Versions (a
 * panel host tenant; ShellMounts#VersionsSync keeps the `v` hash), as
 * VersionsControl does, and only where that control would show
 * (`isVersionsEnabled`). A local file's chip says to save to GitHub to keep
 * versions, and opens the Save dialog on its GitHub tab (Follow-up AJ,
 * #2598; the dialog is ShellMounts#SaveModelDialogHost's, mounted while
 * Open is enabled, so the chip is a control only then). Drive, URL and
 * hosted models are named, not a control: they say where they come from.
 *
 * @return {ReactElement|null}
 */
function SourceChip() {
  const routeResult = useStore((state) => state.modelPath)
  const isVersionsEnabled = useStore((state) => state.isVersionsEnabled)
  const isVersionsVisible = useStore((state) => state.isVersionsVisible)
  const setIsVersionsVisible = useStore((state) => state.setIsVersionsVisible)
  const saveToGitHub = useSaveToGitHub()
  const source = sourceOf(routeResult)
  if (!source) {
    return null
  }
  if (source.kind === SOURCE_GITHUB && isVersionsEnabled) {
    return (
      <ShellChip
        text={source.label}
        label={`Versions. ${source.tip}`}
        isActive={isVersionsVisible}
        aria-pressed={isVersionsVisible}
        onClick={() => setIsVersionsVisible(!isVersionsVisible)}
        data-testid='TopBar2-Source'
        data-source={source.kind}
      />
    )
  }
  // A local file is an upload (`routeResult.isUploadedFile`, what sourceOf
  // calls 'local' and ShareControl gates on).
  if (routeResult.isUploadedFile === true && saveToGitHub.onClick) {
    return (
      <ShellChip
        text={source.label}
        label={source.tip}
        isActive={saveToGitHub.isOpen}
        aria-haspopup='dialog'
        onClick={saveToGitHub.onClick}
        data-testid='TopBar2-Source'
        data-source={source.kind}
      />
    )
  }
  return <ShellChip text={source.label} label={source.tip} data-testid='TopBar2-Source' data-source={source.kind}/>
}


/**
 * The local file's source chip's action (Follow-up AJ, #2598): open the Save
 * dialog on its GitHub tab (UISlice#openSaveModel). Null while Open is
 * disabled, as the dialog (ShellMounts#SaveModelDialogHost) is mounted only
 * then. `isOpen` is whether the dialog is open, for the chip's Active look.
 *
 * @return {object} `{onClick, isOpen}`
 */
export function useSaveToGitHub() {
  const isOpenEnabled = useStore((state) => state.isOpenEnabled)
  const isOpen = useStore((state) => state.isSaveModelVisible)
  const openSaveModel = useStore((state) => state.openSaveModel)
  return {onClick: isOpenEnabled ? () => openSaveModel(SAVE_TAB_GITHUB) : null, isOpen}
}


/**
 * The format chip (§2.1): the format the user opened, and the load report on
 * a click. Disabled while a load runs or before any load has a report, when
 * LoadReportControl hides its "i".
 *
 * The report is the mocks' card hanging from the chip (Follow-up C, #2486:
 * LoadReportCard in BarDropdown, so Escape, a pointer down outside and the
 * focus return are every bar menu's), not the old shell's modal dialog. A
 * second click on the chip closes it.
 *
 * @return {ReactElement|null}
 */
function FormatChip() {
  const routeResult = useStore((state) => state.modelPath)
  const model = useStore(selectReadModel)
  const loadReportLines = useStore((state) => state.loadReportLines)
  const loadReportHeap = useStore((state) => state.loadReportHeap)
  const currentLoadLine = useStore((state) => state.currentLoadLine)
  const [isReportOpen, setIsReportOpen] = useState(false)
  // State, not a ref: BarDropdown is drawn once the chip exists.
  const [chipEl, setChipEl] = useState(null)
  const format = formatOf(routeResult, model)
  if (!format) {
    return null
  }
  const hasReport = currentLoadLine === null && loadReportLines.length > 0
  return (
    <>
      <ShellChip
        ref={setChipEl}
        text={format}
        label={hasReport ? `${format}. Load report` : `${format}. The load report is ready once the model loads`}
        isActive={isReportOpen && hasReport}
        disabled={!hasReport}
        aria-haspopup='dialog'
        aria-expanded={hasReport ? isReportOpen : undefined}
        aria-controls={(isReportOpen && hasReport) ? LOAD_REPORT_ID : undefined}
        onClick={() => setIsReportOpen(!isReportOpen)}
        data-testid='TopBar2-Format'
      />
      <BarDropdown
        anchorEl={chipEl}
        open={isReportOpen && hasReport}
        onClose={() => setIsReportOpen(false)}
        id={LOAD_REPORT_ID}
        label='Load report'
        // Bounded by the viewport, so the card (which scrolls inside)
        // keeps Full report and Copy report on screen on a short window.
        sx={{width: LOAD_REPORT_WIDTH, maxHeight: `calc(100dvh - ${LOAD_REPORT_VIEWPORT_MARGIN}px)`}}
        data-testid='TopBar2-LoadReport'
      >
        <LoadReportCard lines={loadReportLines} heap={loadReportHeap}/>
      </BarDropdown>
    </>
  )
}


// The load report card's id, for the format chip's `aria-controls`.
const LOAD_REPORT_ID = 'shell-load-report'
