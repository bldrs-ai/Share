import {useCallback, useEffect, useRef} from 'react'
import {followSearchParams, hasSearchQuery, isSearchFollowed} from './searchActions'


/**
 * Connects the URL's search query to the selection: as the search params
 * change within a model, selects the query's matches or, with none, clears
 * the selection. The actions are in searchActions.js; this holds only the
 * effect and the one flag it needs. Moved as it was from CadView (#2645).
 *
 * Only within a model: a query that comes or goes with a switch is the
 * incoming model's restore step's to apply (applyViewTerms), over its own
 * index. The effect runs first in the commit the URL becomes the next
 * model's, with the left model's session still shown (Share sets
 * `modelPath` after it): a query gone then cleared the selection the left
 * model was being left with, so a return to it showed none (codex on #2445,
 * round 5); a query arriving searched the left model's index.
 *
 * Mounted once by CadView as a hook, not a child component, and BEFORE
 * `modelSwitch.record()`: a child's effects run first and would reverse the
 * order store/modelSwitch.js documents.
 *
 * @param {object} args
 * @param {URLSearchParams} args.searchParams the router's, the effect's trigger
 * @param {{isSwitch: Function}} args.modelSwitch store/modelSwitch.js
 * @param {object} args.actionArgs what searchActions need: `searchIndex`,
 *   `selectItemsInScene`, `selectedElements`, `setDefaultExpandedElements`,
 *   `setDefaultExpandedTypes`
 * @return {{markQueryDropped: Function}} the selection funnel calls it just
 *   before the element-path navigation that drops `?q=`
 */
export function useSearchQueryFollow({searchParams, modelSwitch, actionArgs}) {
  // Set by the funnel when the navigation it is about to make drops the
  // URL's `?q=`; consumed here, which must not read that as the user taking
  // the query away (#2476).
  const isQueryDroppedRef = useRef(false)
  const markQueryDropped = useCallback(() => {
    isQueryDroppedRef.current = true
  }, [])

  // Cleared on every run, a switch's too, so a flag never outlives the
  // navigation that set it and swallows a later removal the user makes.
  useEffect(() => {
    const isSwitch = modelSwitch.isSwitch()
    const isQueryDropped = isQueryDroppedRef.current
    isQueryDroppedRef.current = false
    if (!isSearchFollowed({isSwitch, isQueryDropped, hasQuery: hasSearchQuery(window.location.search)})) {
      return
    }
    followSearchParams(actionArgs)
    // Keyed on the URL's change alone, as the effect was in CadView: the
    // other inputs are read fresh each run, and re-running on them would
    // re-select a query's matches on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams])

  return {markQueryDropped}
}
