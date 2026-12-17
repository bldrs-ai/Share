import {gtagEvent} from '../../privacy/analytics'
import {SEARCH_QUERY_PARAM, readSearchTerms} from '../../routes/pageQuery'
import useStore from '../../store/useStore'
import {isPrefixSearch, searchSelection} from '../../Containers/Shell/pathDropdownState'


/**
 * The search query's actions (DESIGN.md §"Controllers are not components"):
 * what the URL's `?q=` does to the selection, with no React. Moved as they
 * were from CadView (#2645), which passes in the funnel and the index it
 * owns. `useSearchQueryFollow` is the one connector that calls
 * {@link followSearchParams} as the URL changes; the restore step
 * (CadView#applyViewTerms) calls {@link applySearchQuery} for a load and a
 * return.
 */


/**
 * Select the URL's search query's matches (`?q=`), if it has one: the
 * whole model's, or with a scope (`&in=`, the new shell's element crumb,
 * #2519) only those under that element, as the path dropdown lists them
 * (Shell/pathDropdownState.js#searchSelection, whose `scopeKey`
 * defaults to the whole model). Both terms are read here, the one place
 * a load, a return and a search within the model all reach
 * (applyViewTerms, followSearchParams), so no path applies one without the
 * other.
 *
 * @param {object} args
 * @param {object} args.searchIndex the model's search index
 * @param {Function} args.selectItemsInScene CadView's selection funnel
 * @param {Function} args.setDefaultExpandedElements
 * @param {Function} args.setDefaultExpandedTypes
 * @return {boolean} whether the URL had a query
 */
export function applySearchQuery({
  searchIndex, selectItemsInScene, setDefaultExpandedElements, setDefaultExpandedTypes,
}) {
  const sp = new URLSearchParams(window.location.search)
  let query = sp.get(SEARCH_QUERY_PARAM)
  if (!query) {
    return false
  }
  query = query.trim()
  if (query === '') {
    throw new Error('IllegalState: empty search query')
  }
  const {scopeKey} = readSearchTerms(sp)
  const {ids: resultIDs, occurrenceRows} = searchSelection({
    searchIndex,
    query,
    rootElement: useStore.getState().rootElement,
    scopeKey,
    // The new shell's search matches by prefix (#2532), and its list and
    // filtered tree ask the same isPrefixSearch, so Enter and a link
    // select what they showed. The old shell's stays exact, as before,
    // until the owner flips it. Read from this URL, as the query is.
    isPrefix: isPrefixSearch(window.location.search),
  })
  // In an element's scope on a STEP tree, the hits' own occurrences: a
  // reused part's id also names its occurrences outside the scope, which
  // the list doesn't show and Enter must not select (#2531).
  selectItemsInScene(resultIDs, false, [], null, null, null, false, {occurrenceRows})
  setDefaultExpandedElements(resultIDs.map((id) => `${id}`))
  // The store's, not this render's: a load's end and a return run from a
  // render before the model's types went up. A Set, not `includes`: a
  // prefix search's one letter can match most of a model (#2532), and
  // the list scan made this elements × hits.
  const resultIdSet = new Set(resultIDs)
  const types = useStore.getState().elementTypesMap
    .filter((t) => t.elements.some((e) => resultIdSet.has(e.expressID)))
    .map((t) => t.name)
  if (types.length > 0) {
    setDefaultExpandedTypes(types)
  }
  gtagEvent('search', {
    search_term: query,
  })
  return true
}


/**
 * Clear the current selection.
 *
 * @param {object} args
 * @param {Array} [args.selectedElements] the selection as this render shows it
 * @param {Function} args.selectItemsInScene CadView's selection funnel
 */
export function clearSelection({selectedElements, selectItemsInScene}) {
  if (selectedElements?.length !== 0) {
    selectItemsInScene([])
  }
}


/**
 * Whether the URL's search terms are to be followed, for one change of them.
 * Not on a model switch: a query that comes or goes with one is the incoming
 * model's restore step's to apply, over its own index (see
 * useSearchQueryFollow). Not when the query went with the selection
 * funnel's own element link (#2476): that selection replaced the search's,
 * and following the missing query would clear it.
 *
 * @param {object} args
 * @param {boolean} args.isSwitch the commit is a model switch's
 * @param {boolean} args.isQueryDropped the funnel dropped the query itself
 * @param {boolean} args.hasQuery the URL carries a query now
 * @return {boolean}
 */
export function isSearchFollowed({isSwitch, isQueryDropped, hasQuery}) {
  if (isSwitch) {
    return false
  }
  return !(isQueryDropped && !hasQuery)
}


/**
 * Search for the URL's query and select the matches; with no query, clear the
 * selection.
 *
 * @param {object} args applySearchQuery's, and clearSelection's
 */
export function followSearchParams(args) {
  if (!applySearchQuery(args)) {
    clearSelection(args)
  }
}


/**
 * @param {string} search `window.location.search`
 * @return {boolean} whether it carries a query
 */
export function hasSearchQuery(search) {
  return new URLSearchParams(search).has(SEARCH_QUERY_PARAM)
}
