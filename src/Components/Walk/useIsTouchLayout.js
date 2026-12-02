import {useIsMobile} from '../Hooks'


/**
 * The touch layout: the mobile layout, or any screen whose main pointer is
 * coarse (a tablet), where there are no keys to walk with.
 *
 * @return {boolean}
 */
export function useIsTouchLayout() {
  const isMobile = useIsMobile()
  let isCoarse = false
  try {
    isCoarse = window.matchMedia?.('(pointer: coarse)')?.matches === true
  } catch {
    isCoarse = false
  }
  return isMobile || isCoarse
}
