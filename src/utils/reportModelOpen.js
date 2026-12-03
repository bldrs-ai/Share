// Says, on every Sentry event and on the GA events that count a load, whether
// the model was the page's first open or one switched to in-app, and which
// mode the page opens models in (open-205 step F, in-app-model-switch.md
// §4.8). With the in-app switch on for everyone, a bug that only shows on a
// second open in one document (state left over from the previous model, an
// engine not freed, a listener bound to a disposed viewer) is otherwise
// indistinguishable from the same failure on a fresh page.
//
// Closed values only, never anything about the model:
//   - `model_open`: `page` for the page's first open (the one a page load
//     makes, kill switch or not), `in_app` for every later open in the same
//     document. A theme or view-settings reload keeps its open's kind, since
//     it is the same open (routes/modelOpen.ts).
//   - `model_nav`: `in-app`, or `page-load:<reason>` with the kill switch or
//     the rollback on (utils/spaModelNavMode.js#modelNavMode).
//   - `model_viewer` (open-t200 slice 2e): which viewer the model loaded into.
//     With one viewer for the page (utils/singleViewerMode.js, on by default)
//     `kept` when that viewer had shown an earlier open's model, `built` when
//     it had not: the page's first open, and an open whose kept viewer was
//     given up for a lost WebGL context (Containers/viewer.js#keptViewer).
//     With a viewer per open, `per-open:<reason>`, the kill switch or the
//     rollback (singleViewerMode.js#viewerMode). A bug the kept viewer
//     carries from one model to the next (a helper still holding the left
//     model, a cut plane or overlay not taken down at detach) shows as
//     `kept`, where a viewer per open would have hidden it.
// Sentry gets all three as sticky scope tags, set at the start of each load, so a
// failed load's capture (CadView) and any later exception on that model carry
// them; no event of their own. GA gets `open_kind` as a param of the events
// that already count opens and failures (`real_model_open`, `load_failed`,
// `model_load_aborted`), so the failure rate splits by it without a new event.
import {setTag} from '@sentry/react'
import {modelOpenId} from '../routes/modelOpen'
import {viewerMode} from './singleViewerMode'
import {modelNavMode} from './spaModelNavMode'


/** The `model_open` tag and `open_kind` param values. */
export const OpenKind = Object.freeze({
  PAGE: 'page',
  IN_APP: 'in_app',
})


// The page's first open, by its number (routes/modelOpen.ts). What `page`
// means is "the first model this document loads": the first route result
// asked about HERE, which only CadView's load runs do, starting with the
// page's first load. Other consumers of `modelOpenId` may number route
// results before that; that changes which number is first, not which open.
// Module state for the life of the document, so a page load starts it over,
// and a CadView remount (a route-family change, ShareRoutes.jsx) keeps it.
let firstOpenId = null


/**
 * @param {object} routeResult the store's modelPath for the load
 * @return {string|undefined} an `OpenKind`, or undefined with no route
 */
export function modelOpenKind(routeResult) {
  const openId = modelOpenId(routeResult)
  if (openId === 0) {
    return undefined
  }
  if (firstOpenId === null) {
    firstOpenId = openId
  }
  return openId === firstOpenId ? OpenKind.PAGE : OpenKind.IN_APP
}


/**
 * The `model_viewer` tag's value: `kept`, `built`, or `per-open:<reason>`.
 *
 * @param {boolean} isViewerKept whether the load's viewer showed an earlier
 *   open's model (ShareViewer#isKeptFor)
 * @return {string}
 */
export function modelViewerKind(isViewerKept) {
  const mode = viewerMode()
  if (mode !== 'single') {
    return mode
  }
  return isViewerKept ? 'kept' : 'built'
}


/**
 * Tag Sentry with this load's open kind, the page's nav mode and the viewer
 * the load is shown in. Best-effort: nothing here may throw into a load.
 *
 * @param {object} routeResult the store's modelPath for the load
 * @param {object} [options]
 * @param {boolean} [options.isViewerKept] see {@link modelViewerKind}
 * @return {string|undefined} the open kind, for the GA params
 */
export function tagModelOpen(routeResult, {isViewerKept = false} = {}) {
  let openKind
  try {
    openKind = modelOpenKind(routeResult)
    setTag('model_open', openKind)
    setTag('model_nav', modelNavMode())
    setTag('model_viewer', modelViewerKind(isViewerKept))
  } catch (e) {
    // Reporting is best-effort.
  }
  return openKind
}


/** Test seam: forget the page's first open. */
export function resetModelOpenReportForTest() {
  firstOpenId = null
}
