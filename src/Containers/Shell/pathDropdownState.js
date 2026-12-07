import {reifyName} from '@bldrs-ai/ifclib'
import {findTreePath, selectionRootKey, treeNodeKey} from '../../Components/NavTree/treeRoot'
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
 *
 * Which crumb it hangs from is its scope (Follow-up M, #2515): the model
 * crumb opens it on the whole model, the element crumb on the selected
 * element (its sub-tree, and the search's hits inside it). The scope is
 * ShellSlice's `pathScope`, per page and not in links: a `#s:` or `#n:`
 * link, which carries no scope, opens on the model's (pathScopeOf).
 */


/** The dropdown's id, for the path button's `aria-controls` */
export const PATH_DROPDOWN_ID = 'PathDropdown'


/** The results list (search) */
export const PATH_MODE_LIST = 'list'


/** The model tree */
export const PATH_MODE_TREE = 'tree'


/**
 * On each crumb's button (PathCapsule.jsx): a pointer down on another crumb is not a
 * click-away for the dropdown (PathDropdown.jsx), so the crumb's own click
 * switches the scope with the dropdown kept open, in its mode.
 */
export const PATH_CRUMB_ATTR = 'data-path-crumb'


/** The model crumb's scope: the whole model */
export const PATH_SCOPE_MODEL = 'model'


/** The element crumb's scope: the selected element and what it holds */
export const PATH_SCOPE_ELEMENT = 'element'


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
  if (mode === null && state.setPathScope) {
    state.setPathScope(null)
  }
}


/**
 * The dropdown's scope: `{kind, key}`. `kind` is the crumb it hangs from;
 * `key` is the tree node (a treeRoot.js key) the tree starts at, null for
 * the model's root, and in the element's scope also the node the search's
 * hits are kept under (searchHits).
 *
 * - A crumb's choice (togglePathScope): the model crumb starts at the
 *   model's root. The element crumb keeps the element it was opened on: a
 *   search's Enter selects its matches (CadView#applySearchQuery), so
 *   following the selection would move the scope to the first match.
 * - No choice: a `#s:` or `#n:` link, which carries no scope, or a choice
 *   made in another tree (an in-app switch to another model) or left set
 *   while closed. It is the model's scope, whole-model results as a shared
 *   search has always had, with the tree starting at the selection and
 *   following it, as a cold `/<element>#n:` link needs: its selection
 *   lands after the dropdown opens.
 *
 * @param {object} state Store state
 * @return {object} `{kind, key}`
 */
export function pathScopeOf(state) {
  const scope = state.pathScope
  if (scope && pathDropdownMode(state) !== null) {
    if (scope.kind === PATH_SCOPE_MODEL) {
      return {kind: PATH_SCOPE_MODEL, key: null}
    }
    if (scope.tree === state.rootElement && scope.key !== null) {
      return {kind: PATH_SCOPE_ELEMENT, key: scope.key}
    }
  }
  // The same node the element crumb would root at (selectionRootKey: the
  // last anchor, the one the crumb names), so a link's tree and the crumb
  // agree on where "the selection" is.
  return {kind: PATH_SCOPE_MODEL, key: selectionRootKey(state)}
}


/**
 * A crumb was used (§2.1, Follow-up M): open the dropdown on that crumb's
 * scope, switch to it if the other crumb's is open (keeping the mode, so a
 * tree stays a tree), or close it if it is already that crumb's.
 *
 * @param {object} state Store state, for its setters
 * @param {string} kind PATH_SCOPE_MODEL or PATH_SCOPE_ELEMENT
 * @param {boolean} isMobile For the opening mode (openingPathMode)
 */
export function togglePathScope(state, kind, isMobile) {
  const mode = pathDropdownMode(state)
  if (mode !== null && pathScopeOf(state).kind === kind) {
    setPathMode(state, null)
    return
  }
  // The element the crumb names: the selected occurrence, else the last
  // anchor (selectionRootKey; CadView's `selectedElement` is the last).
  const key = kind === PATH_SCOPE_ELEMENT ? selectionRootKey(state) : null
  state.setPathScope({kind, key, tree: state.rootElement})
  if (mode === null) {
    setPathMode(state, openingPathMode(state, isMobile))
  }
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
 * @param {string|null} [args.scopeKey] The element scope's node (a
 *   treeRoot.js key; pathScopeOf): only hits under it, itself included,
 *   are kept, and an id the tree doesn't hold is dropped. Null (the model's
 *   scope) keeps every hit.
 * @return {Array<object>} `{key, id, node, type}` per hit, in the index's
 *   order and, for an id with several nodes, the tree's; `key` is unique
 */
export function searchHits({searchIndex, query, rootElement, elementTypesMap, scopeKey = null}) {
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
  if (scopeKey !== null) {
    const scopePath = findTreePath(rootElement, scopeKey)
    if (!scopePath) {
      return []
    }
    visit(scopePath[scopePath.length - 1])
  } else if (rootElement) {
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
      if (scopeKey !== null) {
        continue
      }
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
 * The tree's root (a treeRoot.js key; null is the model's root). It is the
 * scope's (pathScopeOf: the model's root or the element for a crumb's
 * choice, the selection, followed, for a link's) until the user moves it ("Up to parent", or a shift-click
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
 * @param {string|null} args.scopeKey pathScopeOf's key
 * @return {string|null}
 */
export function pathTreeRoot({userRoot, rootElement, scopeKey}) {
  if (userRoot && userRoot.tree === rootElement) {
    return userRoot.key
  }
  return scopeKey
}
