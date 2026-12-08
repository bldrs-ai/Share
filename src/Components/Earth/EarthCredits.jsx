import React, {ReactElement} from 'react'
import {Link, Typography} from '@mui/material'
import useEarthState from './useEarthState'


/**
 * The Earth's credits over the canvas, while it's drawn: OpenStreetMap's
 * tile policy (and every other provider's terms) asks for its attribution
 * on the map itself, not only behind a button.
 *
 * @property {object} [sx] placement over the default's
 * @return {?ReactElement}
 */
export default function EarthCredits({sx = {}}) {
  const {state} = useEarthState()
  if (!state.available || !state.shown || state.credits.length === 0) {
    return null
  }
  return (
    <Typography
      variant='caption'
      noWrap
      data-testid='earth-credits'
      title={state.credits.map((credit) => credit?.text).filter(Boolean).join(' · ')}
      // Flat in the bottom right corner, 1px above the window's edge, under
      // the bar's right-end controls ("i" and "?"): BottomBar.jsx, or the
      // new shell's BottomBar2, is its positioned parent, and both bars sit
      // on the window's bottom edge. One short line, cut off with an
      // ellipsis, so it stays below the controls and takes no room in the
      // bar's row.
      sx={{
        position: 'absolute', right: 0, bottom: '1px', lineHeight: 1.2,
        pointerEvents: 'auto', opacity: 0.8, display: 'block', maxWidth: {xs: '80vw', sm: '40vw'},
        ...sx,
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
 * One credit from the guest: its text, or its logo (Cesium's comes as
 * `{img, href}` with no text, celestiary#416), as a link when it has one.
 *
 * @property {object} credit {text?, img?, href?} from the guest
 * @return {ReactElement}
 */
export function CreditText({credit}) {
  const href = safeHref(credit?.href)
  const img = credit?.text ? null : safeImageSrc(credit?.img)
  const content = img ?
    <img src={img} alt={href ? new URL(href).hostname : 'credit'} style={{height: '1em', verticalAlign: 'middle'}}/> :
    String(credit?.text ?? '')
  return href ?
    <Link href={href} target='_blank' rel='noopener noreferrer' color='inherit'>{content}</Link> :
    <>{content}</>
}


/**
 * A logo's source from the guest: an https image or a data-URI image, nothing
 * else (no script-bearing scheme, no plain-http mixed content).
 *
 * @param {*} src
 * @return {?string}
 */
export function safeImageSrc(src) {
  if (typeof src !== 'string') {
    return null
  }
  if (/^data:image\/(png|jpeg|gif|webp|svg\+xml)[;,]/.test(src)) {
    return src
  }
  try {
    const url = new URL(src)
    return url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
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
