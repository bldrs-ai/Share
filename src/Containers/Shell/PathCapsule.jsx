import React, {ReactElement, useState} from 'react'
import {useLocation} from 'react-router-dom'
import {Box, ButtonBase, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {ChevronRight as ChevronRightIcon, Search as SearchIcon} from '@mui/icons-material'
import {useIsMobile} from '../../Components/Hooks'
import LoadReportCard from '../../Components/LoadReport/LoadReportCard'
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
import {PATH_DROPDOWN_ID, openingPathMode, pathDropdownMode, setPathMode} from './pathDropdownState'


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
 * The crumbs, with a search icon after them, are one button that opens
 * the path dropdown (§2.2, slice 5, #2465): search and the tree. A desktop
 * opens it on the search field, a phone on the tree (pathDropdownState.js
 * #openingPathMode). The dropdown itself is mounted once in TopBar2 and
 * hangs from this button through `crumbsRef`. Where neither search nor the
 * tree is enabled (§3.1) the crumbs are plain text, as before. Their
 * naming is the workspace TopBar's (pathCrumbs.js), without the project
 * crumb: §2.1 lists source, format, model and element.
 *
 * The capsule ends at its content (Follow-up J, #2507): PATH_CAPSULE_PAD
 * between the hairline and what it draws first and last, the same at both
 * ends. The crumbs' button is a capsule control (Capsule.jsx), so where it
 * is first or last its own padding and wash inset make up that pad, and
 * the capsule adds none on that side. On a desktop a crumb's cap is a share
 * of the path's group, not of the capsule (shellLayout.js
 * #PATH_CRUMB_MAX_WIDTH_DESKTOP), so no room is kept after the crumbs.
 *
 * @property {number} height The capsule's height
 * @property {boolean} [isPropertiesShown] Whether to put Properties after
 *   the crumbs (phone)
 * @property {Function} [crumbsRef] Given the path button, for the dropdown
 *   to hang from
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
  const onCrumbsClick = () => {
    const state = useStore.getState()
    setPathMode(state, isOpen ? null : openingPathMode(state, isMobile))
  }
  const crumbsText = crumbs.map((crumb) => crumb.label).join(', ')
  const crumbNodes = crumbs.map((crumb, i) => {
    const isLast = i === crumbs.length - 1
    return (
      <React.Fragment key={crumb.key}>
        {i > 0 && (
          <ChevronRightIcon
            aria-hidden='true'
            sx={{flex: '0 0 auto', mx: -0.75, fontSize: theme.typography.body1.fontSize, color: 'text.secondary'}}
          />
        )}
        <Typography
          variant='body2'
          noWrap
          title={crumb.tip}
          aria-current={isLast ? 'location' : undefined}
          sx={{
            // The model keeps its width; the element takes what is left
            // and ellipsizes first (the Mobile board's rule).
            flex: isLast ? '0 1 auto' : '0 0 auto',
            minWidth: isLast ? 0 : undefined,
            maxWidth: isLast ? undefined : (isMobile ? PATH_CRUMB_MAX_WIDTH : PATH_CRUMB_MAX_WIDTH_DESKTOP),
            fontWeight: isLast ? WEIGHT_MEDIUM : WEIGHT_REGULAR,
            cursor: isOpenable ? 'pointer' : 'default',
          }}
          data-testid={`TopBar2-Crumb-${crumb.key}`}
        >
          {crumb.label}
        </Typography>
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
      {isOpenable ? (
        <ButtonBase
          ref={crumbsRef}
          aria-label={`${crumbsText}. Search and browse the model`}
          aria-haspopup='dialog'
          aria-expanded={isOpen}
          aria-controls={isOpen ? PATH_DROPDOWN_ID : undefined}
          onClick={onCrumbsClick}
          className={CAPSULE_CONTROL_CLASS}
          sx={{
            'minWidth': 0,
            'flex': isMobile ? '1 1 auto' : '0 1 auto',
            'justifyContent': 'flex-start',
            // The capsule's height, as the shell's other buttons take it,
            // not 100%: the 44px touch target on a phone.
            'height': height,
            'gap': 0.75,
            // With the control's wash inset, the capsule's end pad.
            'px': `${PATH_CAPSULE_PAD - CAPSULE_WASH_INSET}px`,
            'borderRadius': `${theme.shape.borderRadius}px`,
            'backgroundColor': isOpen ? theme.palette.secondary.selected : 'transparent',
            '&:hover': {backgroundColor: isOpen ? theme.palette.secondary.selected : theme.palette.action.hover},
            '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-2px'},
          }}
          data-testid='TopBar2-PathButton'
        >
          {crumbNodes}
          <SearchIcon
            aria-hidden='true'
            sx={{flex: '0 0 auto', fontSize: theme.typography.body1.fontSize, color: 'text.secondary'}}
          />
        </ButtonBase>
      ) : crumbNodes}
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


/**
 * Where the model lives (§2.1). For a GitHub model it opens Versions (a
 * panel host tenant; ShellMounts#VersionsSync keeps the `v` hash), as
 * VersionsControl does, and only where that control would show
 * (`isVersionsEnabled`). Any other source is named, not a control: a local
 * file's chip says to save to GitHub to keep versions (the Save dialog
 * isn't hosted in the new shell yet, so it offers no Save of its own), and
 * Drive, URL and hosted models say where they come from.
 *
 * @return {ReactElement|null}
 */
function SourceChip() {
  const routeResult = useStore((state) => state.modelPath)
  const isVersionsEnabled = useStore((state) => state.isVersionsEnabled)
  const isVersionsVisible = useStore((state) => state.isVersionsVisible)
  const setIsVersionsVisible = useStore((state) => state.setIsVersionsVisible)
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
  return <ShellChip text={source.label} label={source.tip} data-testid='TopBar2-Source' data-source={source.kind}/>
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
        <LoadReportCard lines={loadReportLines}/>
      </BarDropdown>
    </>
  )
}


// The load report card's id, for the format chip's `aria-controls`.
const LOAD_REPORT_ID = 'shell-load-report'
