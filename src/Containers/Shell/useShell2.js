import {useSearchParams} from 'react-router-dom'
import {isShell2On} from '../../utils/shell2Mode'


/**
 * Whether this page shows the new app shell (`?feature=shell2`,
 * design/new/interface-shell.md §5).
 *
 * Computed during render from the router's query, not through
 * `useExistInFeature`: that hook starts `false` and sets the flag in an
 * effect, so a flag-on page would mount RootLandscape for its first render
 * and flash the old shell (and run its mount effects, e.g. hash writes)
 * before the new one replaced it. `useSearchParams` also re-renders the
 * caller when the query changes, which an in-app open that drops or adds
 * the flag does.
 *
 * @return {boolean}
 */
export default function useShell2() {
  const [searchParams] = useSearchParams()
  return isShell2On(`?${searchParams.toString()}`)
}
