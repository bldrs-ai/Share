import {useRef} from 'react'
import {modelPathFromPathname} from '../workspace/modelPath'
import {boundSession} from './modelProjection'


/**
 * Effects across a model switch (open-t200 slice 3b; design/tracks/open-t200/
 * layering.md §7 "3b", codex on #2445 rounds 4 and 5).
 *
 * The rule: an effect or a store subscriber that reacts to a change of the
 * URL or of the store acts only on a change WITHIN the model it belongs to.
 * A change that comes with a model switch is not the user's within either
 * model, whatever it looks like (a query gone from the URL, a ready flag
 * rising, another model's overrides in the store): it does nothing, and the
 * switch's own step decides what the incoming model shows
 * (CadView#applyViewTerms, which a load and a return both end with, and the
 * root attach for the camera).
 *
 * A switch spans two commits, and each needs telling apart:
 *
 * 1. The URL becomes the next model's. Share's route effect sets the new
 *    `modelPath` only after this commit's effects, children's first, have
 *    run, so CadView's URL effects run once with the LEFT model's session
 *    still shown: a query gone from the URL cleared the left model's
 *    selection, in its session, as it was left. The URL's model route
 *    (`workspace/modelPath.js#modelPathFromPathname`, the path with any
 *    element segments stripped) is no longer the one the last commit had.
 * 2. CadView's `[modelPath]` effect binds the next model's session
 *    (modelProjection.js#boundSession): a kept session on a return to a
 *    model in the background, a new one on a load, synchronously. The
 *    session is no longer the one the last commit ended with.
 *
 * Nothing within a model changes either: a selection's element path, a hash
 * term, a query of the user's, a viewer rebuilt for a theme.
 */


/**
 * A scope for something scheduled now and run later (a live link's term):
 * whether the store still shows the session it showed when the scope was
 * taken.
 *
 * @return {{isCurrent: function(): boolean}}
 */
export function modelScope() {
  const session = boundSession()
  return {isCurrent: () => boundSession() === session}
}


/**
 * For a component's effects keyed on the URL or the store: whether this
 * commit came with a model switch, against where the LAST commit ended.
 *
 * `isSwitch` is for CadView, whose `[modelPath]` effect binds the next
 * session before the effects that check. A component below CadView runs its
 * effects before CadView's in every commit, so it never sees the bind in the
 * commit that makes it, and its own record would keep the left session until
 * it next renders. It takes `isUrlSwitch`, the URL half: the commit the URL
 * became another model's (or a mount), while the left model is still
 * attached. The incoming model's terms are then the switch step's, which
 * runs after the left model's leave (CadView#bindRoot for the camera).
 *
 * `record` must run as the component's last effect, every commit
 * (`useEffect(() => modelSwitch.record())`, no deps), so each commit ends
 * with the session and route it leaves the page on. An effect that only
 * runs on some commits can't keep that itself: a switch made on a commit it
 * skipped would be read as one at its next run, within the next model.
 *
 * @return {{isSwitch: function(): boolean, isUrlSwitch: function(): boolean, record: function(): void}}
 *   `isSwitch` is true on mount too: a view's first open is a switch, whose
 *   step applies the URL
 */
export function useModelSwitch() {
  const ref = useRef(null)
  if (ref.current === null) {
    let last = null
    ref.current = {
      isSwitch: () => last === null || last.session !== boundSession() || last.route !== shownRoute(),
      isUrlSwitch: () => last === null || last.route !== shownRoute(),
      record: () => {
        last = {session: boundSession(), route: shownRoute()}
      },
    }
  }
  return ref.current
}


/** @return {string} the model route of the page's URL, element path stripped */
function shownRoute() {
  return modelPathFromPathname(window.location.pathname)
}
