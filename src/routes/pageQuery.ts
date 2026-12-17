/**
 * The page's query string, as an open carries it from one model to the next
 * (app/navigate.js#withCurrentSearch, #homeModelPath), and the terms in it
 * that are not the page's but the model's.
 *
 * Most of the query is the page's: feature flags (`?feature=workspace`),
 * the theme, an install's settings. An open built from path segments alone
 * carries it forward, so the user stays in the flags they were running
 * (isFeatureEnabled reads them from the URL it lands on).
 *
 * The search query (`?q=`), with its scope (`&in=`), is not: it is a view
 * term of the model shown, as the hash's `#c:`, `#sel:`, `#d:` and `#cp:`
 * are, applied to that model's own index by the one restore step
 * (Containers/CadView.jsx#applyViewTerms).
 * Carried to the next model, it read as that model's link term, so B
 * opened with A's search (#2453). A view term reaches a model only from a
 * link that names it, then from what the model was left with, then the
 * defaults (link > kept > defaults): the next model's own link may carry a
 * `?q=` (a path given with its own query is taken whole), but the left
 * model's never rides along.
 */


/** The search box's query parameter (Components/Search/SearchBar.jsx). */
export const SEARCH_QUERY_PARAM = 'q'


/**
 * The search's scope (#2519): the element a search was made in, as the new
 * shell's element crumb names it (a NavTree/treeRoot.js key: an IFC
 * expressID, or `o:` and a STEP occurrence path), so `?q=Wall&in=154`
 * selects the walls under element 154 only. Absent, the search is the
 * whole model's, as every `?q=` link before it. It means something only
 * beside a query, and goes with it: written by SearchBar's Enter in an
 * element's scope, applied by the one restore step
 * (Components/Search/searchActions.js#applySearchQuery, through {@link readSearchTerms}).
 */
export const SEARCH_SCOPE_PARAM = 'in'


/** The query's terms that belong to the model shown, never carried to another. */
export const MODEL_QUERY_TERMS: ReadonlyArray<string> = [SEARCH_QUERY_PARAM, SEARCH_SCOPE_PARAM]


/**
 * The search a URL carries, read in one place for the restore step and the
 * path dropdown, so the selection and the list are made from the same terms.
 *
 * @param search a location's search, `''` or starting with `?`, or its params
 * @return `{query, scopeKey}`: the query, trimmed, or null when there is none
 *   (absent, empty or blank); the scope's key, or null for the whole model,
 *   and always null without a query
 */
export function readSearchTerms(search: string | URLSearchParams): {query: string | null, scopeKey: string | null} {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search
  const query = (params.get(SEARCH_QUERY_PARAM) ?? '').trim()
  if (query === '') {
    return {query: null, scopeKey: null}
  }
  const scopeKey = params.get(SEARCH_SCOPE_PARAM)
  return {query, scopeKey: (scopeKey === null || scopeKey === '') ? null : scopeKey}
}


/**
 * The page's part of `search`: its model terms dropped, the rest as written
 * (not re-encoded: a flag list keeps its commas).
 *
 * @param search a location's search, `''` or starting with `?`
 * @return the same, without {@link MODEL_QUERY_TERMS}; `''` when nothing is left
 */
export function pageSearch(search: string): string {
  if (search === '' || search === '?') {
    return ''
  }
  const kept = search.slice(1).split('&').filter((pair) => {
    return pair !== '' && !MODEL_QUERY_TERMS.includes(queryKey(pair))
  })
  return kept.length === 0 ? '' : `?${kept.join('&')}`
}


/**
 * A pair's key, decoded as URLSearchParams would. A malformed escape in some
 * other key (`?%FF=1`, a bare `%`) is one browsers accept and URLSearchParams
 * passes through, but decodeURIComponent throws on it, and every in-app open
 * goes through pageSearch: such a key is kept as written instead.
 *
 * @param pair one `key=value` of a query
 * @return its key, decoded where it can be
 */
function queryKey(pair: string): string {
  const raw = pair.split('=')[0].replace(/\+/g, ' ')
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}
