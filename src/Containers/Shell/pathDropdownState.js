import {reifyName} from '@bldrs-ai/ifclib'
import {treeNodeKey} from '../../Components/NavTree/treeRoot'
import {prettyType} from '../../utils/ifc'
import {occurrencePathKey} from '../../utils/occurrencePaths'


/**
 * The path dropdown's state (design/new/interface-shell.md §2.2, Slice 5),
 * held in the two flags the old shell's search bar and nav tree already
 * have, so their hashes keep their meaning in both shells (§3.5):
 *
 * - `isSearchBarVisible` (SearchSlice, hash `s`): open on the results list.
 * - `isNavTreeVisible` (NavTreeSlice, hash `n`): open on the tree.
 *
 * The dropdown shows one at a time, so the shell's own actions set one and
 * clear the other. A link can carry both (`#s:;n:`); the tree wins then and
 * both hashes stay until the user switches or closes. Each flag counts only
 * where its feature is enabled (`isSearchEnabled`, `isNavTreeEnabled`), as
 * the old shell mounts SearchControl and NavTreeControl only then (§3.1).
 * CadView#resetState clears both on a model change or Clear, which closes
 * the dropdown, as it closed the old shell's search bar and drawer.
 *
 * The flags' hash writers are in ShellMounts (SearchSync, NavTreeSync), not
 * in the dropdown, which is drawn only while open.
 */


/** The dropdown's id, for the path button's `aria-controls` */
export const PATH_DROPDOWN_ID = 'PathDropdown'


/** The results list (search) */
export const PATH_MODE_LIST = 'list'


/** The model tree */
export const PATH_MODE_TREE = 'tree'


/**
 * @param {object} state Store state
 * @return {string|null} PATH_MODE_TREE, PATH_MODE_LIST, or null while closed
 */
export function pathDropdownMode(state) {
  if (state.isNavTreeEnabled && state.isNavTreeVisible) {
    return PATH_MODE_TREE
  }
  if (state.isSearchEnabled && state.isSearchBarVisible) {
    return PATH_MODE_LIST
  }
  return null
}


/**
 * Which mode the path opens in (§2.2): a phone opens the tree, since a
 * focused field's keyboard would cover it; a desktop opens the search
 * field. Either falls back to the other where its own feature is off.
 *
 * @param {object} state Store state
 * @param {boolean} isMobile
 * @return {string|null} the mode, or null if neither feature is enabled
 */
export function openingPathMode(state, isMobile) {
  const preferred = isMobile ? PATH_MODE_TREE : PATH_MODE_LIST
  const other = isMobile ? PATH_MODE_LIST : PATH_MODE_TREE
  if (isModeEnabled(state, preferred)) {
    return preferred
  }
  return isModeEnabled(state, other) ? other : null
}


/**
 * @param {object} state Store state
 * @param {string} mode
 * @return {boolean} whether that mode's feature is enabled
 */
export function isModeEnabled(state, mode) {
  return mode === PATH_MODE_TREE ? state.isNavTreeEnabled : state.isSearchEnabled
}


/**
 * Show the dropdown in `mode`, or close it with null.
 *
 * @param {object} state Store state, for its setters
 * @param {string|null} mode
 */
export function setPathMode(state, mode) {
  state.setIsNavTreeVisible(mode === PATH_MODE_TREE)
  state.setIsSearchBarVisible(mode === PATH_MODE_LIST)
}


/**
 * The search's results, for the list (§2.2, "whole-model results"): the
 * same `searchIndex.search` CadView#applySearchQuery selects from, so the
 * list holds exactly what a search selects, with the type prettified (§2.2).
 *
 * One hit per tree node, not per id. The index knows ids only, but a STEP
 * tree repeats a reused part's NAUO ids under each occurrence of the
 * sub-assembly that holds it (design/new/step-occurrence-selection.md), so
 * an id is looked up in the tree and each node that has it is a hit of its
 * own, in display order, carrying its occurrence path for the selection
 * funnel, as that occurrence's tree row would. An IFC id has one node.
 * Labels are left to hitLabel, for the hits that are drawn.
 *
 * @param {object} args
 * @param {object} args.searchIndex Store `searchIndex`
 * @param {string|null} args.query The URL's `q`, as SearchBar wrote it
 * @param {object|null} args.rootElement The spatial tree
 * @param {Array} args.elementTypesMap Store `elementTypesMap`
 * @return {Array<object>} `{key, id, node, type}` per hit, in the index's
 *   order and, for an id with several nodes, the tree's; `key` is unique
 */
export function searchHits({searchIndex, query, rootElement, elementTypesMap}) {
  const trimmed = typeof query === 'string' ? query.trim() : ''
  if (trimmed === '' || !searchIndex) {
    return []
  }
  const ids = searchIndex.search(trimmed)
  if (ids.length === 0) {
    return []
  }
  const wanted = new Set(ids)
  const nodes = new Map()
  const visit = (node) => {
    if (wanted.has(node.expressID)) {
      if (!nodes.has(node.expressID)) {
        nodes.set(node.expressID, [])
      }
      nodes.get(node.expressID).push(node)
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        if (child && child.expressID !== undefined) {
          visit(child)
        }
      }
    }
  }
  if (rootElement) {
    visit(rootElement)
  }
  const types = new Map()
  for (const type of (elementTypesMap ?? [])) {
    for (const elt of type.elements) {
      if (wanted.has(elt.expressID)) {
        types.set(elt.expressID, type.name)
      }
    }
  }
  const hits = []
  for (const id of new Set(ids)) {
    const typeOf = (node) => {
      const typeName = types.get(id) ?? node?.type ?? ''
      return typeName ? prettyType(typeName) : ''
    }
    const found = nodes.get(id)
    if (!found) {
      hits.push({key: `#${id}`, id, node: null, type: typeOf(null)})
      continue
    }
    for (const node of found) {
      // A path key alone isn't unique: an ephemeral solid row shares its
      // part's occurrence path (treeRoot.js#findTreePath), so the id joins it.
      hits.push({key: `${treeNodeKey(node)}|${id}`, id, node, type: typeOf(node)})
    }
  }
  return hits
}


/**
 * @param {object} hit From searchHits
 * @param {object} model The model, for names (reifyName)
 * @return {string} The hit's label, as the tree labels the same node
 */
export function hitLabel(hit, model) {
  return hit.node ? reifyName({properties: model}, hit.node) : `#${hit.id}`
}


/**
 * Which hits show as selected, decided as NavTreePanel's rows decide it,
 * so a hit and its tree row agree: a selected STEP occurrence selects only
 * the hits on its path (and, for a body, only that body's), anything else
 * by the picked ids.
 *
 * @param {object} state Store state
 * @return {Function} `(hit) => boolean`
 */
export function hitSelection(state) {
  const {selectedAnchorIds, selectedElements, selectedOccurrencePath, selectedSolidExpressId} = state
  const ids = new Set((selectedAnchorIds && selectedAnchorIds.length > 0) ? selectedAnchorIds : (selectedElements ?? []))
  const pathKey = (Array.isArray(selectedOccurrencePath) && selectedOccurrencePath.length > 0) ?
    occurrencePathKey(selectedOccurrencePath) : null
  return (hit) => {
    const node = hit.node
    if (pathKey !== null && Array.isArray(node?.occurrencePath)) {
      if (occurrencePathKey(node.occurrencePath) !== pathKey) {
        return false
      }
      const isSolid = node.ephemeral === true
      return (selectedSolidExpressId ?? null) !== null ?
        (isSolid && node.expressID === selectedSolidExpressId) : !isSolid
    }
    return ids.has(String(hit.id))
  }
}


/**
 * The tree's root (a treeRoot.js key; null is the model's root). It follows
 * the selection until the user moves it ("Up to parent", or a shift-click
 * that keeps the dropdown open on that root), so a cold `/<element>#n:`
 * link, which opens the tree before the selection is made, ends rooted at
 * the element as an in-app open does. The user's root holds only for the
 * tree it was chosen in: a model change resets it to following.
 *
 * @param {object} args
 * @param {object|null} args.userRoot `{key, tree}`: the root the user chose
 *   (a key, or null for the model's root) and the tree (store
 *   `rootElement`) it was chosen in; null while the root follows the
 *   selection
 * @param {object|null} args.rootElement The current tree
 * @param {string|null} args.selectionKey treeRoot.js#selectionRootKey
 * @return {string|null}
 */
export function pathTreeRoot({userRoot, rootElement, selectionKey}) {
  if (userRoot && userRoot.tree === rootElement) {
    return userRoot.key
  }
  return selectionKey
}
