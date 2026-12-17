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
import {toggleTool, turnToolOff} from './viewToolsActions'
import {
  TOOL_CUT,
  TOOL_HIDE,
  TOOL_ISOLATE,
  TOOL_WALK,
  isSwitchable,
  useViewTools,
} from './viewToolsState'
import {TOOL_CHIPS_GAP} from './shellLayout'


/**
 * Each chip's text, its remove's accessible name, and for a chip whose
 * press switches its tool off and on (#2609) what that press does, by
 * whether the tool is on now. Every name says what a press does.
 */
const CHIPS = {
  [TOOL_ISOLATE]: {
    text: 'Isolate', label: 'Leave isolation', Icon: IsolateIcon,
    toggleLabel: (isOff) => (isOff ? 'Turn isolation on' : 'Turn isolation off'),
  },
  [TOOL_HIDE]: {
    text: 'Hidden', label: 'Show hidden elements', Icon: HideIcon,
    toggleLabel: (isOff) => (isOff ? 'Turn hiding on' : 'Turn hiding off'),
  },
  [TOOL_CUT]: {text: 'Cut', label: 'Clear cut planes', Icon: CutIcon},
  [TOOL_WALK]: {text: 'Walk', label: 'Stop walking', Icon: WalkIcon},
}


/**
 * The bottom bar's tool chips (design/new/interface-shell.md §2.3, Slice
 * 4; Follow-up AM, #2609): one per view tool that is on or kept off
 * (viewToolsState.js#onTools), left of the Vision eye in its capsule.
 *
 * A chip is two sibling buttons in one chip-shaped group (a button inside a
 * button is invalid HTML), each reachable by Tab with the accent focus ring:
 *
 * - Its **body** (icon and name). For Isolate and Hidden a toggle
 *   (`aria-pressed`): a press switches the tool off, keeping it, and the next
 *   switches it on as it was (viewToolsActions.js#toggleTool). While off the
 *   chip stays, in the Enabled stage (no Active wash) with a muted name.
 *   Cut and Walk have no state that is off but kept, so their body stops the
 *   tool, as their remove does. The Cut chip shows how many planes are up.
 * - Its **×**, which removes the tool as the old shell's own control does
 *   (viewToolsActions.js#turnToolOff). For Cut and Walk it repeats the body,
 *   so it is a pointer target only (out of the tab order and hidden from
 *   assistive tech), and the body carries the name.
 *
 * A desktop only: a phone has no room, and the eye's badge counts them
 * instead (VisionMenu.jsx). Draws nothing while no tool is on.
 *
 * The chips are capsule controls (Capsule.jsx, Follow-up J, #2507): the
 * group carries the class, so its wash is inset from the hairline as the
 * eye's is, and the first chip starts at the capsule's edge.
 *
 * @property {number} height The capsule's inner height
 * @return {ReactElement|null}
 */
export default function ToolChips({height}) {
  const theme = useTheme()
  const {tools, off} = useViewTools()
  const cutCount = useStore((state) => state.cutPlanes.length)
  if (tools.length === 0) {
    return null
  }
  const partSx = {
    'height': '100%',
    'display': 'inline-flex',
    'alignItems': 'center',
    'borderRadius': `${theme.shape.borderRadius}px`,
    'color': 'inherit',
    ...theme.typography.caption,
    '&.Mui-focusVisible': {
      outline: `2px solid ${theme.palette.accent.main}`,
      outlineOffset: '-2px',
    },
  }
  return (
    <Box sx={{display: 'flex', alignItems: 'center', gap: TOOL_CHIPS_GAP}} role='group' aria-label='Tools that are on'>
      {tools.map((tool) => {
        const {text, label, Icon, toggleLabel} = CHIPS[tool]
        const switchable = isSwitchable(tool)
        const isOff = off.has(tool)
        const bodyLabel = switchable ? toggleLabel(isOff) : label
        return (
          <Box
            key={tool}
            role='group'
            aria-label={isOff ? `${text}, off` : text}
            className={CAPSULE_CONTROL_CLASS}
            sx={{
              height: height,
              boxSizing: 'border-box',
              display: 'inline-flex',
              alignItems: 'center',
              whiteSpace: 'nowrap',
              borderRadius: `${theme.shape.borderRadius}px`,
              // The Active stage's wash while on; the Enabled stage's none,
              // and a muted name, while kept off (§3.1).
              backgroundColor: isOff ? 'transparent' : theme.palette.secondary.selected,
              color: isOff ? theme.palette.text.secondary : theme.palette.text.primary,
            }}
            data-testid={`ToolChip-${tool}`}
            data-off={isOff ? 'true' : 'false'}
          >
            <ButtonBase
              aria-label={bodyLabel}
              title={bodyLabel}
              aria-pressed={switchable ? !isOff : undefined}
              onClick={() => toggleTool(tool)}
              sx={{...partSx, pl: 0.75, pr: 0.25, gap: 0.5}}
              data-testid={`ToolChip-${tool}-toggle`}
            >
              <Icon sx={{fontSize: theme.typography.body1.fontSize}}/>
              {text}
              {tool === TOOL_CUT && <Box component='span' sx={{fontVariantNumeric: 'tabular-nums'}}>{cutCount}</Box>}
            </ButtonBase>
            <ButtonBase
              aria-label={switchable ? label : undefined}
              aria-hidden={switchable ? undefined : true}
              tabIndex={switchable ? 0 : -1}
              title={label}
              onClick={() => turnToolOff(tool)}
              sx={{...partSx, pl: 0.25, pr: 0.75}}
              data-testid={`ToolChip-${tool}-remove`}
            >
              <CloseIcon sx={{fontSize: theme.typography.caption.fontSize}}/>
            </ButtonBase>
          </Box>
        )
      })}
    </Box>
  )
}
