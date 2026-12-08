import React, {ReactElement, useId, useState} from 'react'
import {FormControlLabel, Radio, RadioGroup, Typography} from '@mui/material'
import {TOUCH_TARGET} from '../../Containers/Shell/shellLayout'
import {DEFAULT_LOOK, LOOKS} from '../../model/looks'
import {getRenderMode, setRenderMode} from '../../privacy/preferences'
import useStore from '../../store/useStore'
import {useIsMobile} from '../Hooks'


/** The looks offered, in the order the Profile menu listed them. */
const OFFERED_LOOKS = ['neutral', 'flat']


/**
 * @return {string} the stored look (the `renderMode` cookie), or the default
 *   when none is stored or it names no look
 */
function storedLook() {
  const stored = getRenderMode()
  return LOOKS[stored] ? stored : DEFAULT_LOOK
}


/**
 * The §6e render look's choice, Neutral or Flat (design/new/
 * viewer-replacement.md §6e), as a section of the Display menu beside its
 * Render... item (#2535: the owner moved it here from the Profile menu, in
 * both shells). Drawn as the menu's other two-way choices are (Shading's
 * Shaded / Wireframe).
 *
 * Unchanged from the Profile items it replaces: a per-device preference,
 * the same `renderMode` cookie and default (privacy/preferences.js,
 * model/looks.js#DEFAULT_LOOK), applied live to the viewer, which repaints
 * (ShareViewer#applyLook). Not a view term: it is not in links and not per
 * model. The caller draws it only while the look is on (`isLookOn()`), as
 * the Profile items were: with `disableLook` there is no look to choose.
 *
 * @return {ReactElement}
 */
export default function LookChoice() {
  const viewer = useStore((state) => state.viewer)
  const isMobile = useIsMobile()
  const [look, setLook] = useState(storedLook)
  const labelId = useId()
  const onChange = (event) => {
    const next = event.target.value
    setLook(next)
    setRenderMode(next)
    viewer?.applyLook?.(next)
  }
  return (
    <>
      <Typography variant='subtitle2' id={labelId}>Render</Typography>
      <RadioGroup
        value={look}
        onChange={onChange}
        aria-labelledby={labelId}
        data-testid='look-group'
      >
        {OFFERED_LOOKS.map((key) => (
          <FormControlLabel
            key={key}
            value={key}
            control={<Radio size='small'/>}
            label={LOOKS[key].label}
            // A phone's rows are touch targets (the shell's 44px).
            sx={isMobile ? {minHeight: TOUCH_TARGET} : undefined}
            data-testid={`look-${key}`}
          />
        ))}
      </RadioGroup>
    </>
  )
}
