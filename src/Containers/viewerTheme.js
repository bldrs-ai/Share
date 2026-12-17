// The viewer's colours that come from the day/night theme (theme/Palette.js
// `primary.sceneBackground` and `primary.sceneHighlight`), for the two ways a
// theme reaches the viewer (CadView#onModelPath):
//   - a viewer build (Containers/viewer.js#initViewer), which takes the
//     background, and each load's start, which puts the highlight on the
//     selector's materials (applySelectionMaterials). With a viewer per open
//     and per theme change (utils/singleViewerMode.js's kill switch or
//     rollback, `disableSingleViewer`) that is every way: a theme change
//     rebuilds the viewer and reloads the model into it;
//   - a theme change under one viewer for the page (slice 2c of
//     design/tracks/open-t200/layering.md, engine-worker.md §5.2a; the
//     default since slice 2e), which builds nothing and starts no load, and
//     sets both in place (applyThemeInPlace).
// Nothing else the viewer draws is the theme's. The render look (model/looks.js:
// tone map, IBL, AO, the contact shadow) is the profile menu's and is kept
// across a theme change; the grid overlay's colour is the theme's grey, handed
// to the model's display upkeep by Residency/useModelDisplaySession.js, which
// redraws it in the same viewer (session/display/modelDisplay.js).
import {captureException} from '@sentry/react'
import {MeshLambertMaterial} from 'three'


// Shown when a theme has no scene background, which is a bug (reported).
const FALLBACK_BACKGROUND = '#abcdef'
const PRESELECTION_OPACITY = 0.5
// Marks the pair applySelectionMaterials made, so a viewer keeps it.
const THEME_HIGHLIGHT_KEY = 'isThemeHighlight'


/**
 * @param {object} theme the MUI theme (theme/Theme.jsx)
 * @return {string} its scene background, or a fallback after reporting the
 *   theme that had none
 */
export function sceneBackgroundOf(theme) {
  const background = theme?.palette?.primary?.sceneBackground
  if (!background) {
    const error = new Error(`Theme sceneBackground is undefined. themeArg: ${JSON.stringify(theme)}`)
    console.error(error.message)
    captureException(error)
    return FALLBACK_BACKGROUND
  }
  return background
}


/**
 * Give the selector the theme's highlight materials, for the selection and
 * the hover. Called at each load's start. One pair per viewer: a viewer that
 * already has the pair this made keeps it, with the theme's colour set on it,
 * because under one viewer for the page (open-t200 slice 2d) a pair per load
 * was never disposed, and the shown selection's subsets draw with the pair
 * there is (#2315).
 *
 * @param {object} viewer the ShareViewer
 * @param {object} theme the MUI theme
 */
export function applySelectionMaterials(viewer, theme) {
  if (!viewer.selector?.hasForkSelector) {
    return
  }
  const color = theme.palette.primary.sceneHighlight
  if (viewer.selector.getSelectionMaterial()?.userData?.[THEME_HIGHLIGHT_KEY] === true) {
    viewer.setHighlightColor(color)
    return
  }
  viewer.selector.setPreselectionMaterial(new MeshLambertMaterial({
    transparent: true,
    opacity: PRESELECTION_OPACITY,
    color,
    depthTest: true,
    userData: {[THEME_HIGHLIGHT_KEY]: true},
  }))
  viewer.selector.setSelectionMaterial(new MeshLambertMaterial({
    transparent: true,
    color,
    depthTest: true,
    userData: {[THEME_HIGHLIGHT_KEY]: true},
  }))
}


/**
 * A theme change under one viewer for the page: set the theme's background
 * and highlight on the live viewer (ShareViewer#setBackground,
 * #setHighlightColor), with no viewer built and no load started or aborted.
 *
 * @param {object|null} viewer the store's ShareViewer
 * @param {object} theme the new MUI theme
 * @return {boolean} false when there is no live viewer to set them on (WebGL
 *   was unavailable, or it was disposed): the caller builds one instead
 */
export function applyThemeInPlace(viewer, theme) {
  if (!viewer || viewer.isDisposed) {
    return false
  }
  viewer.setBackground(sceneBackgroundOf(theme))
  const highlight = theme?.palette?.primary?.sceneHighlight
  if (highlight) {
    viewer.setHighlightColor(highlight)
  }
  return true
}
