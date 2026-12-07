import React, {ReactElement, useId} from 'react'
import {Stack, ToggleButton, ToggleButtonGroup, Typography} from '@mui/material'
import {AntialiasMode, AntialiasingOffReason} from '../../viewer/display/antialiasMode'
import {TOUCH_TARGET} from '../../Containers/Shell/shellLayout'


/** The three choices each method offers, in the order they are drawn. */
const CHOICES = Object.freeze([
  {value: AntialiasMode.OFF, label: 'Off'},
  {value: AntialiasMode.REST, label: 'At rest'},
  {value: AntialiasMode.ALWAYS, label: 'Always'},
])


/** Why the whole section is disabled, as the user reads it. */
const OFF_REASON_TEXT = Object.freeze({
  [AntialiasingOffReason.ROLLBACK]: 'Turned off for everyone for now.',
  [AntialiasingOffReason.KILL_SWITCH]: 'Turned off for this session (disableAntialiasing).',
})


/**
 * The Display menu's Antialiasing section (#2525): Multisampling and Edge
 * smoothing, each Off, At rest or Always. A device preference
 * (viewer/display/antialiasMode.js), not a view term: nothing here reaches
 * `#d:`.
 *
 * Each row is a single-choice toggle group: one Tab stop per choice, Enter or
 * Space picks it, and the group is named by its row's label for a screen
 * reader (`aria-labelledby`), with `aria-pressed` on the chosen one. On a
 * phone each choice is a 44px target (shellLayout.js#TOUCH_TARGET).
 *
 * @property {{multisample: string, post: string}} setting the device's setting
 * @property {Function} onChange `(patch) => void`, e.g. `{post: 'always'}`
 * @property {string|null} offReason an AntialiasingOffReason: both rows disabled
 * @property {string|null} multisampleUnavailable why this device can't
 *   multisample (viewer/antialiasing.js#MultisampleUnavailable): that row
 *   disabled and Off
 * @property {boolean} [isMobile] 44px targets
 * @return {ReactElement}
 */
export default function AntialiasingSection({setting, onChange, offReason, multisampleUnavailable, isMobile = false}) {
  const isOff = offReason !== null
  return (
    <>
      <Typography variant='subtitle2'>Antialiasing</Typography>
      <MethodRow
        label='Multisampling'
        testId='antialiasing-multisample'
        value={isOff || multisampleUnavailable ? AntialiasMode.OFF : setting.multisample}
        disabled={isOff || multisampleUnavailable !== null}
        onChange={(mode) => onChange({multisample: mode})}
        isMobile={isMobile}
      />
      {!isOff && multisampleUnavailable !== null &&
        <Typography variant='caption' data-testid='antialiasing-multisample-unavailable'>
          This device&apos;s graphics can&apos;t multisample.
        </Typography>}
      <MethodRow
        label='Edge smoothing'
        testId='antialiasing-post'
        value={isOff ? AntialiasMode.OFF : setting.post}
        disabled={isOff}
        onChange={(mode) => onChange({post: mode})}
        isMobile={isMobile}
      />
      {isOff &&
        <Typography variant='caption' data-testid='antialiasing-off-reason'>
          {OFF_REASON_TEXT[offReason] ?? 'Turned off.'}
        </Typography>}
    </>
  )
}


/**
 * One method's row: its label over an Off / At rest / Always group.
 *
 * @property {string} label the row's name, which names the group
 * @property {string} testId the group's `data-testid`; each choice is
 *   `<testId>-<mode>`
 * @property {string} value an AntialiasMode
 * @property {boolean} disabled no choice can be made
 * @property {Function} onChange `(mode) => void`
 * @property {boolean} isMobile 44px targets
 * @return {ReactElement}
 */
function MethodRow({label, testId, value, disabled, onChange, isMobile}) {
  const labelId = useId()
  return (
    <Stack spacing={0.5}>
      <Typography variant='caption' id={labelId}>{label}</Typography>
      <ToggleButtonGroup
        value={value}
        exclusive
        size='small'
        fullWidth
        disabled={disabled}
        // Exclusive groups hand back null when the chosen button is pressed
        // again; the setting always has one of the three.
        onChange={(event, mode) => {
          if (mode !== null) {
            onChange(mode)
          }
        }}
        aria-labelledby={labelId}
        data-testid={testId}
      >
        {CHOICES.map(({value: mode, label: text}) => (
          <ToggleButton
            key={mode}
            value={mode}
            sx={{
              textTransform: 'none',
              ...(isMobile ? {minHeight: TOUCH_TARGET} : {}),
            }}
            data-testid={`${testId}-${mode}`}
          >
            {text}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
    </Stack>
  )
}
