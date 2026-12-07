import React, {ReactElement} from 'react'
import {Link, Typography} from '@mui/material'
import useEarthState from './useEarthState'


/**
 * The Earth's credits over the canvas, while it's drawn: OpenStreetMap's
 * tile policy (and every other provider's terms) asks for its attribution
 * on the map itself, not only behind a button.
 *
 * @return {?ReactElement}
 */
export default function EarthCredits() {
  const {state} = useEarthState()
  if (!state.available || !state.shown || state.credits.length === 0) {
    return null
  }
  return (
    <Typography
      variant='caption'
      noWrap
      data-testid='earth-credits'
      title={state.credits.map((credit) => String(credit?.text ?? '')).join(' · ')}
      // Just above the bottom bar's right end (BottomBar.jsx is its
      // positioned parent), on one line cut short: the bar's own controls
      // keep their room and its height on a phone.
      sx={{
        position: 'absolute', right: 0, bottom: '100%',
        pointerEvents: 'auto', opacity: 0.8, display: 'block', maxWidth: {xs: '80vw', sm: '40vw'},
      }}
    >
      {state.credits.map((credit, i) => (
        <span key={i}>
          {i > 0 && ' · '}
          <CreditText credit={credit}/>
        </span>
      ))}
    </Typography>
  )
}


/**
 * @property {object} credit {text?, href?} from the guest
 * @return {ReactElement}
 */
export function CreditText({credit}) {
  const text = String(credit?.text ?? credit?.href ?? '')
  const href = safeHref(credit?.href)
  return href ?
    <Link href={href} target='_blank' rel='noopener noreferrer' color='inherit'>{text}</Link> :
    <>{text}</>
}


/**
 * The guest is another origin: only an http(s) link from it is followed.
 *
 * @param {*} href
 * @return {?string}
 */
export function safeHref(href) {
  try {
    const url = new URL(String(href))
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}
