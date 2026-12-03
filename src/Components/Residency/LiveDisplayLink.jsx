import {useEffect} from 'react'
import {modelFileInPath} from '../../Containers/SelectionHashWriter'
import {modelScope} from '../../store/modelSwitch'
import useStore from '../../store/useStore'
import {resolvedAppearance} from '../../viewer/display/DisplayController'
import {createLiveTerm, setDisplayTerm} from '../Share/viewLink'
import {writeModelDisplayHash} from './displayHash'
import {writeVisibilityHash} from './visibilityHash'


/**
 * The display term of the live view link (Share/viewLink.js) for the model on
 * screen: once the user has changed the display themselves
 * (`viewLink.js#noteUserDisplayChange` — a Display menu choice, a hide or
 * unhide, isolation), the `#d:` token follows every change of the Display
 * menu's state and of what's hidden or isolated, in place, while the Share
 * dialog's "Display settings" switch (store `isDisplayInUrl`) is on.
 *
 * Mounted once, in CadView, rather than in a control: the user's display
 * actions are spread across the toolbar, the NavTree, the keyboard and the
 * Display menu, and the link has to follow all of them. A component of its
 * own, rendering nothing, so a hide re-renders this rather than all of
 * CadView. It replaces the VisibilityHashWriter, which wrote hide / isolate
 * from the moment the model was ready, whoever changed them, as history
 * entries, and regardless of the Share dialog's switch.
 *
 * Changes are read off the store (`displayOverrides`, `hiddenElements`,
 * `isolatedElements`, `isTempIsolationModeOn`), so the term sees every
 * change, its own user's or not, and writes nothing until the user's first.
 * A link's own `#d:` being applied on load (the Display menu seeding itself,
 * CadView's applyVisibilityHash) is therefore never written back, and an
 * Assist or widget-API hide is only followed once the user has made one.
 *
 * Nothing is written before `isModelReady`, which CadView raises only after
 * applying the incoming link's hide / isolate terms (as VisibilityHashWriter
 * waited for it): on a big model the user can change the display while the
 * tree is still being walked, and a write then would describe an isolator
 * with nothing hidden yet, dropping the link's terms before they were
 * applied. A change made in that window is written once the model is ready.
 *
 * Liveness is kept per model route for the session ({@link livePaths}), so a
 * re-init of the same model (a theme toggle builds a new viewer) keeps
 * following, and CadView's re-init reapply finds the terms current.
 *
 * @return {null}
 */
export default function LiveDisplayLink() {
  const model = useStore((state) => state.model)
  const viewer = useStore((state) => state.viewer)
  useEffect(() => {
    if (!model) {
      return undefined
    }
    // The model's route, not the element path below it: a selection changes
    // the path, and a return to a model kept in the background (open-t200
    // slice 3b) opens it at its route with none.
    const path = modelFileInPath(window.location.pathname) ?? window.location.pathname
    // The session the store shows now, this term's (store/modelSwitch.js,
    // "Effects across a model switch").
    const scope = modelScope()
    const term = createLiveTerm({
      write: () => writeLiveDisplay(model, viewer),
      // Only while the store shows THIS term's session. A switch writes the
      // next model's state into the store synchronously, and this
      // subscriber hears it before React re-renders and this effect's cleanup
      // drops the term: a return to a model kept in the background (open-t200
      // slice 3b) binds its session already ready, so a live term of the left
      // model saw the rise and wrote the kept model's display over the
      // incoming link's `#d:` before ResidencyControl and CadView's view-terms
      // step had read it (codex on #2445, round 4). Read when a write is
      // scheduled and when it fires, as every live term's switch is
      // (viewLink.js#createLiveTerm).
      isEnabled: () => scope.isCurrent() && useStore.getState().isModelReady && useStore.getState().isDisplayInUrl,
    })
    // Either way the user makes it live, the route stays live for the session.
    const {start, commit} = term
    term.start = () => {
      livePaths.add(path)
      start()
    }
    term.commit = () => {
      livePaths.add(path)
      commit()
    }
    setDisplayTerm(term)
    if (livePaths.has(path)) {
      term.start()
    }
    const unsubscribe = useStore.subscribe((state, prev) => {
      // A live term is written at once when the model becomes ready, not
      // once it settles: that write is the model's display as it now is (a
      // return to a model kept in the background, open-t200 slice 3b), and
      // the `#sel:` writer can add a history entry at the same rise, which a
      // debounced write would then be dropped for (debounceInHistoryEntry).
      if (state.isModelReady && !prev.isModelReady && term.isLive()) {
        term.commit()
        return
      }
      if (state.displayOverrides !== prev.displayOverrides ||
          state.hiddenElements !== prev.hiddenElements ||
          state.isolatedElements !== prev.isolatedElements ||
          state.isTempIsolationModeOn !== prev.isTempIsolationModeOn ||
          // Ready: a change the user made while the model loaded lands now.
          (state.isModelReady && !prev.isModelReady)) {
        term.changed()
      }
    })
    return () => {
      unsubscribe()
      // Cancelled, not flushed: by the time a model swap's cleanup runs, the
      // page's location is already the next model's, and the old model's
      // terms (its overrides, its hidden ids) would be written into it.
      setDisplayTerm(null)
    }
  }, [model, viewer])
  return null
}


/**
 * The model routes whose display term the user has made live this session,
 * so a new term for the same route (a viewer re-init, a return to a model
 * kept in the background) starts live. Keyed by the model's part of the path
 * (SelectionHashWriter.jsx#modelFileInPath), whatever element is selected.
 */
export const livePaths = new Set()


/**
 * Write the whole `#d:` token from the current state, in place: the Display
 * menu's appearance, resolved off the override stack (the same source the
 * Share dialog writes from), then hide / isolate.
 *
 * @param {object} model
 * @param {object} viewer
 */
export function writeLiveDisplay(model, viewer) {
  const {displayOverrides} = useStore.getState()
  writeModelDisplayHash(window.location, resolvedAppearance(model, Object.values(displayOverrides)), {inPlace: true})
  writeVisibilityHash(window.location, viewer, {inPlace: true})
}
