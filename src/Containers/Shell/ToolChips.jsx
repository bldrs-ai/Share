import React, {ReactElement} from 'react'
import {Box, ButtonBase} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  Close as CloseIcon,
  CropOutlined as CutIcon,
  DirectionsWalk as WalkIcon,
  FilterCenterFocus as IsolateIcon,
  HideSourceOutlined as HideIcon,
} from '@mui/icons-material'
import useStore from '../../store/useStore'
import {CAPSULE_CONTROL_CLASS} from './Capsule'
import {TOOL_CUT, TOOL_HIDE, TOOL_ISOLATE, TOOL_WALK, turnToolOff, useOnTools} from './viewToolsState'
import {TOOL_CHIPS_GAP} from './shellLayout'


/**
 * Each chip's text and its accessible name, which says what a press does:
 * the mocks' chip carries the tool's name, and its clear is the action.
 */
const CHIPS = {
  [TOOL_ISOLATE]: {text: 'Isolate', label: 'Leave isolation', Icon: IsolateIcon},
  [TOOL_HIDE]: {text: 'Hidden', label: 'Show hidden elements', Icon: HideIcon},
  [TOOL_CUT]: {text: 'Cut', label: 'Clear cut planes', Icon: CutIcon},
  [TOOL_WALK]: {text: 'Walk', label: 'Stop walking', Icon: WalkIcon},
}


/**
 * The bottom bar's tool chips (design/new/interface-shell.md §2.3, Slice
 * 4): one per view tool that is on (viewToolsState.js#onTools), left of
 * the Vision eye in its capsule, in the Active stage's wash (§3.1). A press
 * turns that tool off, as the old shell's own control does
 * (viewToolsState.js#turnToolOff). The Cut chip shows how many planes are
 * up.
 *
 * A desktop only: a phone has no room, and the eye's badge counts them
 * instead (VisionMenu.jsx). Draws nothing while no tool is on.
 *
 * The chips are capsule controls (Capsule.jsx, Follow-up J, #2507): their
 * wash is inset from the hairline as the eye's is, so the first chip starts
 * at the capsule's edge with no padding of its own before it.
 *
 * @property {number} height The capsule's inner height
 * @return {ReactElement|null}
 */
export default function ToolChips({height}) {
  const theme = useTheme()
  const tools = useOnTools()
  const cutCount = useStore((state) => state.cutPlanes.length)
  if (tools.length === 0) {
    return null
  }
  return (
    <Box sx={{display: 'flex', alignItems: 'center', gap: TOOL_CHIPS_GAP}} role='group' aria-label='Tools that are on'>
      {tools.map((tool) => {
        const {text, label, Icon} = CHIPS[tool]
        return (
          <ButtonBase
            key={tool}
            aria-label={label}
            title={label}
            onClick={() => turnToolOff(tool)}
            className={CAPSULE_CONTROL_CLASS}
            sx={{
              'height': height,
              'boxSizing': 'border-box',
              'px': 0.75,
              'gap': 0.5,
              'display': 'inline-flex',
              'alignItems': 'center',
              'whiteSpace': 'nowrap',
              'borderRadius': `${theme.shape.borderRadius}px`,
              'backgroundColor': theme.palette.secondary.selected,
              'color': theme.palette.text.primary,
              ...theme.typography.caption,
              '&.Mui-focusVisible': {
                outline: `2px solid ${theme.palette.accent.main}`,
                outlineOffset: '-2px',
              },
            }}
            data-testid={`ToolChip-${tool}`}
          >
            <Icon sx={{fontSize: theme.typography.body1.fontSize}}/>
            {text}
            {tool === TOOL_CUT && <Box component='span' sx={{fontVariantNumeric: 'tabular-nums'}}>{cutCount}</Box>}
            <CloseIcon sx={{fontSize: theme.typography.caption.fontSize}}/>
          </ButtonBase>
        )
      })}
    </Box>
  )
}
