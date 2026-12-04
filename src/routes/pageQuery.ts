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
 * The search query (`?q=`) is not: it is a view term of the model shown, as
 * the hash's `#c:`, `#sel:`, `#d:` and `#cp:` are, applied to that model's
 * own index by the one restore step (Containers/CadView.jsx#applyViewTerms).
 * Carried to the next model, it read as that model's link term, so B
 * opened with A's search (#2453). A view term reaches a model only from a
 * link that names it, then from what the model was left with, then the
 * defaults (link > kept > defaults): the next model's own link may carry a
 * `?q=` (a path given with its own query is taken whole), but the left
 * model's never rides along.
 */


/** The search box's query parameter (Components/Search/SearchBar.jsx). */
export const SEARCH_QUERY_PARAM = 'q'


/** The query's terms that belong to the model shown, never carried to another. */
export const MODEL_QUERY_TERMS: ReadonlyArray<string> = [SEARCH_QUERY_PARAM]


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
