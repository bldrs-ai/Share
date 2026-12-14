import {useEffect, useRef} from 'react'
import {useLocation, useNavigationType} from 'react-router-dom'
import {fileSuffixBoundaryRegex} from '../Filetype'
import {SEARCH_QUERY_PARAM} from '../routes/pageQuery'
import useStore from '../store/useStore'
import {selectionCount, writeSelectionHash} from './selectionHash'


/**
 * Keeps the `#sel:` token (selectionHash.js) in step with the selection's
 * rows. Renders nothing, so a selection change re-renders this rather than
 * all of CadView.
 *
 * Gated on `isModelReady`, which `CadView#onViewer` raises only after it has
 * restored the incoming link's selection: writing before then would strip it
 * unread. A search (`?q=`) restores its own results, so its selection isn't
 * written.
 *
 * Gated as well, on a location the page reached by a history step (a Back,
 * a Forward, a hash set in place, react-router's POP), on CadView having
 * applied it to the selection (store `selectionLocation`), for the same
 * reason as on a load: that is the URL speaking, and until it is applied the
 * store holds the entry left's selection (#2479;
 * design/new/model-display-controls.md §6.5). Not on the app's own PUSH or
 * REPLACE: the selection funnel navigates after it has set the store, so
 * there the store is the selection, and this keeps `#sel:` in step before
 * CadView's location effect reads it (a pick after a multi-selection
 * navigates with the old `#sel:` still in the hash).
 *
 * Writes only into a URL of the model this viewer shows (open-205, #2021).
 * The effect re-runs on a path change, and an in-app open or a Back to
 * another model changes the path first, while this viewer, its selection and
 * `isModelReady` are still the left model's for a few renders: it wrote the
 * left model's `#sel:` into the next model's URL as a new history entry, and
 * removed it in another once the selection was reset (two entries per
 * switch, and a Back that stepped through them). A path whose model file is
 * not the one this model became ready at is another model's
 * (`modelFileInPath`).
 *
 * Keyed by the model, not the viewer: with one viewer for the page
 * (utils/singleViewerMode.js, on by default since open-t200 slice 2e) the
 * viewer outlives every switch, so a viewer key kept the page's first model
 * file and no later model's `#sel:` was ever written (its burn-in: a
 * multi-selection in a model opened second fell back to the path's one row
 * at the next hash write). The store's model is a new object per load and
 * null while one runs, and it is still the left model's in the renders
 * where the path already names the next one, which is what the guard needs.
 * Held weakly: this component outlives the switch too, and a strong ref
 * would keep the left model reachable until the next one is ready
 * (singleViewer.spec.ts, "A is collected while B is still loading").
 *
 * @return {null}
 */
export default function SelectionHashWriter() {
  const viewer = useStore((state) => state.viewer)
  const model = useStore((state) => state.model)
  const isModelReady = useStore((state) => state.isModelReady)
  const selectedAnchorIds = useStore((state) => state.selectedAnchorIds)
  const selectedOccurrencePath = useStore((state) => state.selectedOccurrencePath)
  const selectedOccurrenceRows = useStore((state) => state.selectedOccurrenceRows)
  const selectionLocation = useStore((state) => state.selectionLocation)
  // Re-checked when the location changes: a single selection's navigation
  // can land after the selection itself.
  const location = useLocation()
  const navigationType = useNavigationType()
  // The model (weakly), and the model file in the URL when it was first ready
  // here.
  const shownRef = useRef(null)

  useEffect(() => {
    // `!model` too: a WeakRef can't hold null (review of #2438; no path
    // raises `isModelReady` before `model` today).
    if (!isModelReady || !model || !viewer?.isolator?.ifcModel) {
      return
    }
    // After a history step, not until CadView has applied this location's
    // terms to the selection (store `selectionLocation`). This component is
    // CadView's child, so its effects run first in every commit: on a Back
    // or Forward the store still holds the selection of the entry left,
    // which is no change of the user's. Written then, it became the reached
    // entry's `#sel:`, and CadView's location effect restored it from there
    // instead of the path (#2479). CadView sets the location once applied,
    // and this re-runs.
    if (navigationType === NAVIGATION_POP && selectionLocation !== location) {
      return
    }
    const modelFile = modelFileInPath(window.location.pathname)
    // A model since collected is not this one, which the store holds.
    if (shownRef.current?.modelRef.deref() !== model) {
      shownRef.current = {modelRef: new WeakRef(model), modelFile}
    } else if (modelFile !== shownRef.current.modelFile) {
      return
    }
    const isSearch = new URLSearchParams(window.location.search).has(SEARCH_QUERY_PARAM)
    const anchors = isSearch ? [] : (selectedAnchorIds ?? [])
    // Does the path name a single selection's row? A single occurrence
    // selection is written to the path from its occurrence path (and may be
    // keyed by the geometry's product id, which the path doesn't carry), so
    // it always does; otherwise the path's last element must be the row. A
    // multi-selection's one remaining occurrence (store
    // `selectedOccurrenceRows`) never does: the path holds the first pick's,
    // which can be its twin under another parent, so the token is written.
    const rows = isSearch ? null : selectedOccurrenceRows
    const hasRows = Array.isArray(rows) && rows.length > 0
    const pathNamesSelection = selectionCount(anchors, rows) !== 1 ||
      (Array.isArray(selectedOccurrencePath) && selectedOccurrencePath.length > 0) ||
      (!hasRows && pathElementId() === Number(anchors[0]))
    writeSelectionHash(window.location, viewer, anchors, pathNamesSelection, rows)
  }, [viewer, model, isModelReady, selectedAnchorIds, selectedOccurrencePath, selectedOccurrenceRows,
    selectionLocation, location, navigationType])

  return null
}


// react-router's NavigationType.Pop (history's Action.Pop), which
// react-router-dom 6.3 does not re-export.
const NAVIGATION_POP = 'POP'


// A Drive route's model: the id after `/v/g/`, or after a Drive link's `/d/`.
const DRIVE_MODEL_REGEX = /\/v\/g\/(?:.*?\/d\/)?[A-Za-z0-9_-]+/


/**
 * @param {string} pathname
 * @return {string|null} the part of the path that names the model, which an
 *   element path below it leaves the same: through the model file's suffix,
 *   or for a Drive route (no suffix) through the file id, bare
 *   (`/v/g/<id>`) or in a Drive link (`/v/g/https:/drive.google.com/file/d/<id>`);
 *   null for anything else, which is then not guarded
 */
export function modelFileInPath(pathname) {
  const match = fileSuffixBoundaryRegex.exec(pathname) ?? DRIVE_MODEL_REGEX.exec(pathname)
  return match ? pathname.slice(0, match.index + match[0].length) : null
}


/** @return {number|null} the last element id in the URL path below the model file */
function pathElementId() {
  const parts = window.location.pathname.split(fileSuffixBoundaryRegex)
  const last = parts.length === 2 ? parts[1].split('/').filter(Boolean).pop() : undefined
  return last && /^\d+$/.test(last) ? Number(last) : null
}
