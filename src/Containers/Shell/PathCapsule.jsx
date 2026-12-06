import React, {ReactElement, useState} from 'react'
import {useLocation} from 'react-router-dom'
import {Box, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {ChevronRight as ChevronRightIcon} from '@mui/icons-material'
import {useIsMobile} from '../../Components/Hooks'
import {LoadReportDialog} from '../../Components/LoadReport/LoadReportControl'
import {selectReadModel} from '../../store/IFCSlice'
import useStore from '../../store/useStore'
import Capsule from './Capsule'
import PropertiesButton from './PropertiesButton'
import ShellChip from './ShellChip'
import {PATH_CRUMB_MAX_WIDTH, PATH_DIVIDER_HEIGHT, PATH_DIVIDER_WIDTH} from './shellLayout'
import {SOURCE_GITHUB, formatOf, pathCrumbs, sourceOf} from './pathCrumbs'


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
 * The crumbs only name things in this slice: slice 5 (#2465) makes them
 * open search and the tree, so they are text, not buttons, until then.
 * Their naming is the workspace TopBar's (pathCrumbs.js), without the
 * project crumb: §2.1 lists source, format, model and element.
 *
 * @property {number} height The capsule's height
 * @property {boolean} [isPropertiesShown] Whether to put Properties after
 *   the crumbs (phone)
 * @return {ReactElement}
 */
export default function PathCapsule({height, isPropertiesShown = false}) {
  const isMobile = useIsMobile()
  const theme = useTheme()
  const location = useLocation()
  // The indexed model while geometry still streams (open-205 #2029), as
  // the workspace TopBar reads it.
  const model = useStore(selectReadModel)
  const selectedElement = useStore((state) => state.selectedElement)
  const {crumbs} = pathCrumbs({pathname: location.pathname, model, selectedElement})
  return (
    <Capsule
      height={height}
      component='nav'
      aria-label='Path'
      sx={{
        minWidth: 0,
        flex: isMobile ? '1 1 auto' : '0 1 auto',
        gap: 0.75,
        pl: 1,
        pr: isPropertiesShown ? 0 : 1,
        overflow: 'hidden',
      }}
      data-testid='TopBar2-Path'
    >
      {!isMobile && <SourceChip/>}
      {!isMobile && <FormatChip/>}
      {crumbs.map((crumb, i) => {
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
                maxWidth: isLast ? undefined : PATH_CRUMB_MAX_WIDTH,
                fontWeight: isLast ? WEIGHT_MEDIUM : WEIGHT_REGULAR,
                cursor: 'default',
              }}
              data-testid={`TopBar2-Crumb-${crumb.key}`}
            >
              {crumb.label}
            </Typography>
          </React.Fragment>
        )
      })}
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
 * The format chip (§2.1): the format the user opened, and the load report
 * (LoadReportControl's dialog) on a click. Disabled while a load runs or
 * before any load has a report, when LoadReportControl hides its "i".
 *
 * @return {ReactElement|null}
 */
function FormatChip() {
  const routeResult = useStore((state) => state.modelPath)
  const model = useStore(selectReadModel)
  const loadReportLines = useStore((state) => state.loadReportLines)
  const currentLoadLine = useStore((state) => state.currentLoadLine)
  const [isDialogDisplayed, setIsDialogDisplayed] = useState(false)
  const format = formatOf(routeResult, model)
  if (!format) {
    return null
  }
  const hasReport = currentLoadLine === null && loadReportLines.length > 0
  return (
    <>
      <ShellChip
        text={format}
        label={hasReport ? `${format}. Load report` : `${format}. The load report is ready once the model loads`}
        isActive={isDialogDisplayed && hasReport}
        disabled={!hasReport}
        aria-haspopup='dialog'
        onClick={() => setIsDialogDisplayed(true)}
        data-testid='TopBar2-Format'
      />
      {hasReport && (
        <LoadReportDialog
          reportText={loadReportLines.join('\n')}
          isDialogDisplayed={isDialogDisplayed}
          setIsDialogDisplayed={setIsDialogDisplayed}
        />
      )}
    </>
  )
}
