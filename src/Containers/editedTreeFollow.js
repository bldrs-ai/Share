import {useEffect} from 'react'
import {editedSpatialTree} from '../session/edit/editedTree'
import useStore from '../store/useStore'
import {linkParents} from '../utils/TreeUtils'
import {groupElementsByTypes} from '../utils/ifc'


/**
 * The tree follows the edit log (create-300 L2, #1917; model-edit.md §6e): a
 * deleted element's row goes, a created element gets one, and an undo puts
 * the source's tree back. The element lookup follows by itself
 * (utils/TreeUtils.js#lookupFor); the parent links are rewritten here, on
 * every install, because an undo returns the source tree whose cached lookup
 * is right but whose shared subtrees point at the clones.
 *
 * With no edit context (the flag off, a model that can't be edited) or no
 * change in the log it does nothing.
 *
 * @param {object} state the store's state after the change
 * @param {object} prev the store's state before it
 * @return {boolean} whether a tree was installed
 */
export function followEditedTree(state, prev) {
  const {editContext} = state
  if (!editContext?.sourceTree || (state.editLog === prev.editLog && editContext === prev.editContext)) {
    return false
  }
  const tree = editedSpatialTree(editContext.sourceTree, editContext.backend)
  if (tree === state.rootElement) {
    return false
  }
  linkParents(tree)
  state.setRootElement(tree)
  state.setElementTypesMap(groupElementsByTypes(tree))
  return true
}


/**
 * Connects the store to `followEditedTree`, once per mount. A store
 * subscription, not a selector, so an edit doesn't re-render the view.
 */
export function useEditedTreeFollow() {
  useEffect(() => useStore.subscribe(followEditedTree), [])
}
