import useStore from '../store/useStore'
import {lookupFor} from '../utils/TreeUtils'


/**
 * The elements of the model on screen by expressID: the lookup of the store's
 * `rootElement` (utils/TreeUtils.js#lookupFor). Read at the point of use, so
 * it is always the current tree's (a load, a return to a kept model, an edited
 * tree) with nothing for a view to fill or clear; empty while no tree is up.
 *
 * @return {object} elements by expressID, read-only
 */
export function currentElementLookup() {
  return lookupFor(useStore.getState().rootElement)
}
