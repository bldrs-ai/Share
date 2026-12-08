import {useCallback, useSyncExternalStore} from 'react'
import useStore from '../../store/useStore'


const NO_EARTH = {available: false, shown: true, credits: []}
const unsubscribeNothing = () => undefined


/**
 * The viewer's Earth (ShareViewer#earthState): whether the grounded model has
 * one, whether it's drawn, and the guest's credits. Follows the store's
 * viewer, and the viewer's changes (ShareViewer#onEarthChange).
 *
 * @return {{state: {available: boolean, shown: boolean, credits: Array<object>}, viewer: ?object}}
 */
export default function useEarthState() {
  const viewer = useStore((state) => state.viewer)
  const hasEarth = typeof viewer?.earthState === 'function'
  const subscribe = useCallback((onChange) => (hasEarth ? viewer.onEarthChange(onChange) : unsubscribeNothing), [viewer, hasEarth])
  const getSnapshot = useCallback(() => (hasEarth ? viewer.earthState() : NO_EARTH), [viewer, hasEarth])
  const state = useSyncExternalStore(subscribe, getSnapshot)
  return {state, viewer: hasEarth ? viewer : null}
}
