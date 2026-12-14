import React, {ReactElement, useState} from 'react'
import {Box} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import LoadReportCard from '../../Components/LoadReport/LoadReportCard'
import {SAVE_TAB_GITHUB} from '../../Components/Open/saveModelTabs'
import {selectReadModel} from '../../store/IFCSlice'
import useStore from '../../store/useStore'
import BarDropdown from './BarDropdown'
import ShellChip from './ShellChip'
import {LOAD_REPORT_VIEWPORT_MARGIN, LOAD_REPORT_WIDTH, TOUCH_TARGET} from './shellLayout'
import {SOURCE_GITHUB, formatOf, sourceOf} from './pathCrumbs'


/**
 * The path's source and format chips (design/new/interface-shell.md §2.1):
 * on a desktop in the path capsule (PathCapsule), on a phone in the first
 * row of the path dropdown (PathDropdown; Follow-up AG, #2595), since a
 * phone's top bar draws no chips. One module for both, so the two can't
 * disagree on when a chip opens Versions or the load report. Apart from
 * PathCapsule because the dropdown can't import it: PathCapsule imports
 * PropertiesButton, which imports the panel registry, which imports the
 * dropdown.
 */


/**
 * The phone's load report sheet (Follow-up AG, #2595): a phone-only tenant
 * of the panel host (panels.jsx), opened from the path dropdown's format
 * chip. A desktop's report is the format chip's card and never a panel.
 */
export const PANEL_LOAD_REPORT = 'loadReport'


/** The load report's title: the desktop card's label and the phone sheet's */
export const LOAD_REPORT_TITLE = 'Load report'


/**
 * Whether there is a report to show: no load is running and the last one
 * wrote its lines. LoadReportControl hides its "i" otherwise, and the
 * format chip is disabled.
 *
 * @param {object} state Store state
 * @return {boolean}
 */
export function hasLoadReport(state) {
  return state.currentLoadLine === null && state.loadReportLines.length > 0
}


/**
 * Whether the source chip opens Versions: a GitHub model while Versions is
 * enabled, VersionsControl's condition. Elsewhere the chip only names the
 * source.
 *
 * @param {object|null} source sourceOf's result
 * @param {boolean} isVersionsEnabled Store `isVersionsEnabled`
 * @return {boolean}
 */
export function isVersionsSource(source, isVersionsEnabled) {
  return source !== null && source.kind === SOURCE_GITHUB && Boolean(isVersionsEnabled)
}


/**
 * Where the model lives (§2.1). For a GitHub model it opens Versions (a
 * panel host tenant; ShellMounts#VersionsSync keeps the `v` hash), as
 * VersionsControl does, and only where that control would show
 * (isVersionsSource). A local file's chip says to save to GitHub to keep
 * versions, and opens the Save dialog on its GitHub tab (Follow-up AJ,
 * #2598; the dialog is ShellMounts#SaveModelDialogHost's, mounted while
 * Open is enabled, so the chip is a control only then). Drive, URL and
 * hosted models are named, not a control: they say where they come from.
 *
 * @return {ReactElement|null}
 */
export function SourceChip() {
  const routeResult = useStore((state) => state.modelPath)
  const isVersionsEnabled = useStore((state) => state.isVersionsEnabled)
  const isVersionsVisible = useStore((state) => state.isVersionsVisible)
  const setIsVersionsVisible = useStore((state) => state.setIsVersionsVisible)
  const saveToGitHub = useSaveToGitHub()
  const source = sourceOf(routeResult)
  if (!source) {
    return null
  }
  if (isVersionsSource(source, isVersionsEnabled)) {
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
  if (isSaveSource(routeResult, saveToGitHub)) {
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
 * Whether the source chip opens Save to GitHub: a local file (an upload,
 * `routeResult.isUploadedFile`, what sourceOf calls 'local' and
 * ShareControl gates on) while the Save dialog is mounted. One rule for the
 * desktop's chip and the phone's.
 *
 * @param {object|null} routeResult Store `modelPath`
 * @param {object} saveToGitHub useSaveToGitHub's result
 * @return {boolean}
 */
function isSaveSource(routeResult, saveToGitHub) {
  return routeResult?.isUploadedFile === true && saveToGitHub.onClick !== null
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
export function FormatChip() {
  const routeResult = useStore((state) => state.modelPath)
  const model = useStore(selectReadModel)
  const loadReportLines = useStore((state) => state.loadReportLines)
  const loadReportHeap = useStore((state) => state.loadReportHeap)
  const hasReport = useStore(hasLoadReport)
  const [isReportOpen, setIsReportOpen] = useState(false)
  // State, not a ref: BarDropdown is drawn once the chip exists.
  const [chipEl, setChipEl] = useState(null)
  const format = formatOf(routeResult, model)
  if (!format) {
    return null
  }
  return (
    <>
      <ShellChip
        ref={setChipEl}
        text={format}
        label={formatChipLabel(format, hasReport)}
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
        label={LOAD_REPORT_TITLE}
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


/**
 * @param {string} format The chip's text
 * @param {boolean} hasReport hasLoadReport's answer
 * @return {string} the format chip's name and tooltip, on both form factors
 */
export function formatChipLabel(format, hasReport) {
  return hasReport ? `${format}. ${LOAD_REPORT_TITLE}` : `${format}. The load report is ready once the model loads`
}


// The load report card's id, for the format chip's `aria-controls`.
const LOAD_REPORT_ID = 'shell-load-report'


/**
 * A phone's way to Versions and the load report (Follow-up AG, #2595): the
 * desktop path's source and format chips, as the first row of the path
 * dropdown, which the tree icon and the crumbs open. The phone's top bar
 * stays as the Mobile board draws it, with no chips. Each chip that is a
 * control is a full touch target, named as the desktop's is; a tap closes
 * the dropdown and opens its sheet: Versions through `isVersionsVisible`,
 * as the desktop's chip and a `#v:` link do (ShellMounts#VersionsSync), and
 * the load report as the phone-only PANEL_LOAD_REPORT tenant, the desktop
 * card's body. A local file's source chip closes the dropdown and opens
 * Save to GitHub, as the desktop's does (Follow-up AJ, #2598). A source
 * that opens nothing is named only, as on a desktop.
 *
 * @property {Function} onLeave Closes the dropdown, before a sheet opens
 * @return {ReactElement|null}
 */
export function PhonePathChips({onLeave}) {
  const theme = useTheme()
  const routeResult = useStore((state) => state.modelPath)
  const model = useStore(selectReadModel)
  const isVersionsEnabled = useStore((state) => state.isVersionsEnabled)
  const hasReport = useStore(hasLoadReport)
  const saveToGitHub = useSaveToGitHub()
  const source = sourceOf(routeResult)
  const format = formatOf(routeResult, model)
  if (!source && !format) {
    return null
  }
  // The desktop chip's look at a phone's touch height and type size.
  const touchSx = {height: TOUCH_TARGET, px: 1.5, ...theme.typography.body2}
  const openVersions = () => {
    onLeave()
    useStore.getState().setIsVersionsVisible(true)
  }
  const openReport = () => {
    onLeave()
    useStore.getState().openPanel(PANEL_LOAD_REPORT, true)
  }
  const openSave = () => {
    onLeave()
    saveToGitHub.onClick()
  }
  // What a tap on the source chip does, or nothing where it only names.
  let onSourceClick
  if (isVersionsSource(source, isVersionsEnabled)) {
    onSourceClick = openVersions
  } else if (isSaveSource(routeResult, saveToGitHub)) {
    onSourceClick = openSave
  }
  return (
    <Box
      role='group'
      aria-label='Model'
      sx={{display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.5, pb: 0.5}}
      data-testid='PathDropdown-ModelChips'
    >
      {source && (
        <ShellChip
          text={source.label}
          label={isVersionsSource(source, isVersionsEnabled) ? `Versions. ${source.tip}` : source.tip}
          onClick={onSourceClick}
          sx={touchSx}
          data-testid='PathDropdown-Source'
          data-source={source.kind}
        />
      )}
      {format && (
        <ShellChip
          text={format}
          label={formatChipLabel(format, hasReport)}
          disabled={!hasReport}
          onClick={openReport}
          sx={touchSx}
          data-testid='PathDropdown-Format'
        />
      )}
    </Box>
  )
}


/**
 * The phone's load report sheet's body: the desktop card's, for the model on
 * screen.
 *
 * @return {ReactElement}
 */
export function LoadReportSheetBody() {
  const loadReportLines = useStore((state) => state.loadReportLines)
  const loadReportHeap = useStore((state) => state.loadReportHeap)
  return <LoadReportCard lines={loadReportLines} heap={loadReportHeap}/>
}
