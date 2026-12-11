import React, {ReactElement, useEffect, useId, useRef, useState} from 'react'
import {Accordion, AccordionDetails, AccordionSummary, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {KeyboardArrowDown as PsetOpenIcon} from '@mui/icons-material'
import {useIsMobile} from '../Hooks'
import {PATH_ROW_HEIGHT, TOUCH_TARGET} from '../../Containers/Shell/shellLayout'
import {panelText} from '../../Containers/Shell/panelText'


/**
 * Expansion panels are used to package property sets
 *
 * @property {string} summary Title of the panel
 * @property {string} detail Content of the panel
 * @property {boolean} expandState global control of the panel
 * @property {boolean} [isHosted] The new shell's look (`?feature=shell2`,
 *   interface-shell.md "Follow-up AE: Properties in the new look", #2583): a
 *   flat section under a small uppercase label, not a rounded card
 * @property {boolean} [isInitiallyOpen] Open on first draw though
 *   `expandState` is off (the hosted body opens its first set)
 * @return {ReactElement}
 */
export default function ExpansionPanel({summary, detail, expandState, isHosted = false, isInitiallyOpen = false}) {
  const [expanded, setExpanded] = useState(expandState || isInitiallyOpen)
  // One id per set. Every set used to carry the same literal pair, so a page
  // with two sets had duplicate ids and each summary's aria-controls named the
  // first set's region (#2583). MUI's Accordion gives its region the
  // summary's aria-controls as id and its id as aria-labelledby.
  const id = useId()
  const theme = useTheme()
  const isMobile = useIsMobile()

  // Follow the global toggle when it changes, not on mount: on mount it
  // would close the set `isInitiallyOpen` opened.
  const lastExpandState = useRef(expandState)
  useEffect(() => {
    if (lastExpandState.current !== expandState) {
      lastExpandState.current = expandState
      setExpanded(expandState)
    }
  }, [expandState])

  const text = panelText(isMobile)
  const summaryHeight = isMobile ? TOUCH_TARGET : PATH_ROW_HEIGHT
  const accordionSx = isHosted ? {
    // Flat on the panel's surface; sets are told apart by a divider hairline
    // (the redesign README's rule 2), not by a card or a fill.
    'backgroundColor': 'transparent',
    'borderTop': `1px solid ${theme.palette.divider}`,
    '&:before': {display: 'none'},
    '& .MuiAccordionSummary-root': {
      minHeight: summaryHeight,
      px: 0,
    },
    '& .MuiAccordionSummary-content': {
      margin: 0,
      minWidth: 0,
    },
    '& .MuiAccordionDetails-root': {
      px: 0,
      pt: 0,
      pb: 1,
    },
  } : {
    'marginBottom': '10px',
    'borderRadius': '10px',
    'border': 'none',
    '& .MuiAccordionSummary-root': {
      width: '100%',
    },
    '& .MuiAccordionSummary-root.Mui-expanded': {
      marginBottom: '0.5em',
    },
    '&:before': {
      backgroundColor: 'transparent',
    },
  }
  const summarySx = isHosted ? {
    // A section label: small, uppercase, secondary (README rule 3). Truncated
    // to the panel's own width; the full name is the title.
    fontSize: text.smallTextSize,
    lineHeight: `${text.lineHeight}px`,
    textTransform: 'uppercase',
    letterSpacing: '0.06em',
    color: 'text.secondary',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  } : {
    'maxWidth': '260px',
    'whiteSpace': 'nowrap',
    'overflow': 'hidden',
    'textOverflow': 'ellipsis',
    '@media (max-width: 900px)': {
      maxWidth: '320px',
    },
  }

  return (
    <Accordion
      elevation={0}
      disableGutters={isHosted}
      square={isHosted}
      sx={accordionSx}
      expanded={expanded}
      onChange={() => setExpanded(!expanded)}
      data-testid={isHosted ? 'PropertySet' : undefined}
    >
      <AccordionSummary
        expandIcon={<PsetOpenIcon className='icon-share' sx={isHosted ? {fontSize: text.textSize} : undefined}/>}
        aria-controls={`${id}-content`}
        id={`${id}-header`}
      >
        <Typography sx={summarySx} title={isHosted ? summary : undefined}>
          {summary}
        </Typography>
      </AccordionSummary>
      <AccordionDetails>
        {detail}
      </AccordionDetails>
    </Accordion>
  )
}
