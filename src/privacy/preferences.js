import Cookies from 'js-cookie'
import {assertDefined} from '../utils/assert'
import Expires from './Expires'


const COOKIE_NAME_THEME = 'preferences.theme'


/** @return {string|undefined} */
export function getTheme() {
  return Cookies.get(COOKIE_NAME_THEME)
}


/** @param {string} value */
export function setTheme(value) {
  assertDefined(value)
  Cookies.set(COOKIE_NAME_THEME, value, {expires: Expires.DAYS})
}


const COOKIE_NAME_RENDER_MODE = 'preferences.renderMode'


/**
 * Persisted §6e render-mode look key (see src/model/looks.js). Undefined
 * until the user picks one; callers default to DEFAULT_LOOK.
 *
 * @return {string|undefined}
 */
export function getRenderMode() {
  return Cookies.get(COOKIE_NAME_RENDER_MODE)
}


/** @param {string} value a LOOKS key ('neutral' | 'flat') */
export function setRenderMode(value) {
  assertDefined(value)
  Cookies.set(COOKIE_NAME_RENDER_MODE, value, {expires: Expires.DAYS})
}


const COOKIE_NAME_ANTIALIASING = 'preferences.antialiasing'


/**
 * Persisted antialiasing setting (viewer/display/antialiasMode.js), as that
 * module encodes it. A device preference beside the theme and the render
 * mode: never in a link (`#d:`), so a link recipient sees their own.
 * Undefined until the user picks one; antialiasMode.js reads the default then.
 *
 * @return {string|undefined}
 */
export function getAntialiasing() {
  return Cookies.get(COOKIE_NAME_ANTIALIASING)
}


/** @param {string} value antialiasMode.js#encodeAntialiasing's string */
export function setAntialiasing(value) {
  assertDefined(value)
  Cookies.set(COOKIE_NAME_ANTIALIASING, value, {expires: Expires.DAYS})
}
