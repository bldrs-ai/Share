import React, {ReactElement, useEffect, useId, useMemo, useState} from 'react'
import {Box, ButtonBase, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {ArrowDropDown as ArrowDropDownIcon} from '@mui/icons-material'
import {
  LOAD_REPORT_LABEL_WIDTH,
  LOAD_REPORT_LOG_MAX_HEIGHT,
} from '../../Containers/Shell/shellLayout'
import {loadReportLayout} from './loadReportLayout'


/** How long Copy report says it copied */
export const COPY_CONFIRM_MS = 2000


// The design system's medium weight: the title and the Total row.
const WEIGHT_MEDIUM = 500


// The gap above the Total row's rule, in theme spacing (the mocks' 2px).
const TOTAL_RULE_GAP = 0.25


/**
 * The load report as the new shell draws it (design/new/interface-shell.md
 * §2.1, Follow-up C, #2486): the card that hangs from the path's format
 * chip (Containers/Shell/PathCapsule.jsx#FormatChip, inside BarDropdown).
 * The old shell keeps LoadReportControl's dialog, unchanged.
 *
 * Laid out as the mocks lay it out, top to bottom: the title; the model, its
 * location and its units; its geometry; the stages with their times, then Total and the
 * heap; the notes (warnings, health, how the engine read the file); then
 * "Full report", which shows every line of the report verbatim, and Copy
 * report, which copies them. Which line goes where is loadReportLayout.js;
 * the lines themselves are load-log-format.md's and are not changed, so
 * what Sentry and the console get is untouched.
 *
 * The mocks' Source row has no line behind it in today's report, so it is
 * not drawn (Follow-up C, "Found, not changed").
 *
 * @property {Array<string>} lines The report, one line per load-log line
 * @return {ReactElement}
 */
export default function LoadReportCard({lines}) {
  const theme = useTheme()
  const layout = useMemo(() => loadReportLayout(lines), [lines])
  const reportText = lines.join('\n')
  const [isFullShown, setIsFullShown] = useState(false)
  const [isCopied, setIsCopied] = useState(false)
  const fullId = useId()

  useEffect(() => {
    if (!isCopied) {
      return undefined
    }
    const timer = setTimeout(() => setIsCopied(false), COPY_CONFIRM_MS)
    return () => clearTimeout(timer)
  }, [isCopied])

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(reportText)
      setIsCopied(true)
    } catch {
      // Clipboard unavailable (permissions, insecure context): the full
      // report's text can still be selected by hand.
    }
  }

  const summaryRows = [
    ['Model', layout.model],
    ['Location', layout.location],
    ['Units', layout.units],
  ].filter(([, value]) => value)
  const separator = (
    <Box role='separator' sx={{flex: '0 0 auto', height: '1px', backgroundColor: theme.palette.secondary.workspaceEdge}}/>
  )
  const textButtonSx = {
    'height': theme.spacing(3),
    'px': 1,
    'borderRadius': `${theme.shape.borderRadius}px`,
    ...theme.typography.body2,
    '&:hover': {backgroundColor: theme.palette.action.hover},
    '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-2px'},
  }
  return (
    <Box
      sx={{display: 'flex', flexDirection: 'column', gap: 0.75, p: 1, minHeight: 0, overflowY: 'auto'}}
      data-testid='LoadReportCard'
    >
      <Typography variant='body2' component='h2' sx={{fontWeight: WEIGHT_MEDIUM}}>Load report</Typography>
      {summaryRows.length > 0 && (
        <LabelledRows rows={summaryRows} testId='LoadReportCard-Summary'/>
      )}
      {layout.geometry && (
        <>
          {separator}
          <LabelledRows rows={[['Geometry', layout.geometry]]} testId='LoadReportCard-Geometry'/>
        </>
      )}
      {(layout.stages.length > 0 || layout.total) && (
        <>
          {separator}
          <Box sx={{display: 'flex', flexDirection: 'column'}} data-testid='LoadReportCard-Stages'>
            {layout.stages.map((stage, i) => (
              <StageRow key={i} label={stage.label} value={stage.time} title={stage.line}/>
            ))}
            {layout.total && (
              <StageRow label='Total' value={layout.total.time} title={layout.total.line} isTotal/>
            )}
            {layout.total?.memory && (
              <StageRow label='Memory' value={layout.total.memory} title={layout.total.line}/>
            )}
          </Box>
        </>
      )}
      {layout.notes.length > 0 && (
        <>
          {separator}
          <Box sx={{display: 'flex', flexDirection: 'column'}} data-testid='LoadReportCard-Notes'>
            {layout.notes.map((note, i) => (
              <Typography key={i} variant='body2' color='text.secondary' sx={{overflowWrap: 'anywhere'}}>
                {note}
              </Typography>
            ))}
          </Box>
        </>
      )}
      {separator}
      <Box sx={{display: 'flex', alignItems: 'center', gap: 0.5}}>
        <ButtonBase
          aria-expanded={isFullShown}
          aria-controls={isFullShown ? fullId : undefined}
          onClick={() => setIsFullShown(!isFullShown)}
          sx={{...textButtonSx, pl: 0.25, gap: 0.25}}
          data-testid='LoadReportCard-FullToggle'
        >
          <ArrowDropDownIcon
            aria-hidden='true'
            sx={{
              fontSize: theme.typography.body1.fontSize,
              color: theme.palette.action.active,
              transform: isFullShown ? 'none' : 'rotate(-90deg)',
            }}
          />
          Full report
        </ButtonBase>
        <Box sx={{flex: '1 1 auto'}}/>
        <ButtonBase
          onClick={onCopy}
          sx={{...textButtonSx, color: theme.palette.accent.main}}
          data-testid='LoadReportCard-Copy'
        >
          <span aria-live='polite'>{isCopied ? 'Report copied' : 'Copy report'}</span>
        </ButtonBase>
      </Box>
      {isFullShown && (
        <Box
          id={fullId}
          component='pre'
          role='region'
          aria-label='Full load report'
          tabIndex={0}
          data-testid='LoadReportText'
          sx={{
            'flex': '0 0 auto',
            'maxHeight': LOAD_REPORT_LOG_MAX_HEIGHT,
            'overflow': 'auto',
            'm': 0,
            'px': 1,
            'py': 0.75,
            'borderRadius': `${theme.shape.borderRadius}px`,
            'backgroundColor': theme.palette.action.hover,
            // The old dialog's report text (LoadReportControl#LoadReportDialog).
            'fontFamily': 'monospace',
            'fontSize': '0.8rem',
            'whiteSpace': 'pre',
            'userSelect': 'text',
            '&:focus-visible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-2px'},
          }}
        >
          {reportText}
        </Box>
      )}
    </Box>
  )
}


/**
 * Label-and-value rows, the label in a fixed column (the mocks' 72px).
 *
 * @property {Array<Array<string>>} rows `[label, value]` pairs
 * @property {string} testId The list's test id
 * @return {ReactElement}
 */
function LabelledRows({rows, testId}) {
  return (
    <Box component='dl' sx={{display: 'flex', flexDirection: 'column', m: 0}} data-testid={testId}>
      {rows.map(([label, value]) => (
        <Box key={label} sx={{display: 'flex', gap: 1}}>
          <Typography
            component='dt'
            variant='body2'
            color='text.secondary'
            sx={{flex: `0 0 ${LOAD_REPORT_LABEL_WIDTH}px`}}
          >
            {label}
          </Typography>
          <Typography component='dd' variant='body2' sx={{flex: '1 1 auto', minWidth: 0, m: 0, overflowWrap: 'anywhere'}}>
            {value}
          </Typography>
        </Box>
      ))}
    </Box>
  )
}


/**
 * A stage, Total or Memory: the label on the left, the value right-aligned
 * in the report's monospace, so the times line up. Total's value is medium
 * weight with a short rule above it, the mocks' sum line; Total is not the
 * stages' sum (load-log-format.md line 5), the rule only sets it apart.
 *
 * @property {string} label The stage's name, Total or Memory
 * @property {string} value Its time or heap, the report's own text
 * @property {string} title The whole line, as a tooltip
 * @property {boolean} [isTotal] Whether it is the Total row
 * @return {ReactElement}
 */
function StageRow({label, value, title, isTotal = false}) {
  const theme = useTheme()
  return (
    <Box
      title={title}
      sx={{display: 'flex', alignItems: 'baseline', gap: 1, mt: isTotal ? TOTAL_RULE_GAP : 0}}
      data-testid={isTotal ? 'LoadReportCard-Total' : 'LoadReportCard-Stage'}
    >
      <Typography
        variant='body2'
        color={isTotal ? 'text.primary' : 'text.secondary'}
        sx={{flex: '0 0 auto', fontWeight: isTotal ? WEIGHT_MEDIUM : undefined}}
      >
        {label}
      </Typography>
      <Typography
        variant='body2'
        sx={{
          // The label keeps its width; a long value (Memory's) wraps, still
          // against the right edge the times end at.
          flex: '0 1 auto',
          minWidth: 0,
          ml: 'auto',
          pl: 1,
          textAlign: 'right',
          overflowWrap: 'anywhere',
          fontFamily: 'monospace',
          fontWeight: isTotal ? WEIGHT_MEDIUM : undefined,
          borderTop: `1px solid ${isTotal ? theme.palette.action.active : 'transparent'}`,
        }}
      >
        {value}
      </Typography>
    </Box>
  )
}
