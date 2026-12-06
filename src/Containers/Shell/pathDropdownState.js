import {reifyName} from '@bldrs-ai/ifclib'
import {prettyType} from '../../utils/ifc'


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
 * list holds exactly what a search selects, labelled as the tree labels
 * the same nodes, with the type prettified (§2.2).
 *
 * @param {object} args
 * @param {object} args.searchIndex Store `searchIndex`
 * @param {string|null} args.query The URL's `q`, as SearchBar wrote it
 * @param {object|null} args.rootElement The spatial tree
 * @param {Array} args.elementTypesMap Store `elementTypesMap`
 * @param {object} args.model The model, for names (reifyName)
 * @return {Array<object>} `{id, node, label, type}` per hit, in the index's order
 */
export function searchHits({searchIndex, query, rootElement, elementTypesMap, model}) {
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
    if (wanted.has(node.expressID) && !nodes.has(node.expressID)) {
      nodes.set(node.expressID, node)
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
  return ids.map((id) => {
    const node = nodes.get(id) ?? null
    const typeName = types.get(id) ?? node?.type ?? ''
    return {
      id,
      node,
      label: node ? reifyName({properties: model}, node) : `#${id}`,
      type: typeName ? prettyType(typeName) : '',
    }
  })
}
