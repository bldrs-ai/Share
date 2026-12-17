import {reifyName} from '@bldrs-ai/ifclib'
import {findTreePath, selectionRootKey, treeNodeKey} from '../../Components/NavTree/treeRoot'
import {prettyType} from '../../utils/ifc'
import {isNodeInOccurrenceRows, occurrencePathKey, occurrenceRowKeySet, occurrenceRowOfNode} from '../../utils/occurrencePaths'
import {isShell2On} from '../../utils/shell2Mode'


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
 * ShellSlice's `pathScope`, per page: a `#s:` or `#n:` link carries none and
 * opens on the model's (pathScopeOf), unless the search it carries has one
 * (`&in=`, #2519; routes/pageQuery.ts), which the dropdown takes as the
 * element crumb's choice (PathDropdown.jsx#useLinkSearchScope), so its list
 * shows what the link's search selected.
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
 * Which mode the path opens in (§2.2): the structure tree, on a desktop as
 * on a phone (the owner, Follow-up Q, #2522; a desktop opened on the
 * results list until then). The field above it is live in either mode, so
 * typing filters the tree without a switch. Falls back to the list where
 * the tree's feature is off. `isMobile` is kept for callers and for a
 * form factor that may open differently again; it changes nothing today.
 *
 * @param {object} state Store state
 * @param {boolean} isMobile
 * @return {string|null} the mode, or null if neither feature is enabled
 */
export function openingPathMode(state, isMobile) {
  if (isModeEnabled(state, PATH_MODE_TREE)) {
    return PATH_MODE_TREE
  }
  return isModeEnabled(state, PATH_MODE_LIST) ? PATH_MODE_LIST : null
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
 * The pinned tree's panel id (Follow-up X, #2552): in ShellSlice's
 * `openPanels` and `pinnedPanels` while the tree is pinned on a desktop,
 * as Properties is while pinned. The panel registry (panels.jsx) draws it
 * in the left column (LeftPanelHost.jsx), never in the right-hand stack or
 * a phone's sheet. Here rather than in panels.jsx, which imports the
 * dropdown for the tree's body.
 */
export const PANEL_TREE = 'tree'


/**
 * The dropdown's Pin, in tree mode on a desktop: the tree moves into the
 * left column as a pinned panel and the dropdown closes. Open, then pin, as
 * PropertiesButton#onPin does: pinPanel ignores a panel that isn't open,
 * and both are synchronous store writes, so the host never draws it
 * unpinned.
 *
 * @param {object} state Store state, for its setters
 */
export function pinTree(state) {
  state.openPanel(PANEL_TREE)
  state.pinPanel(PANEL_TREE)
  setPathMode(state, null)
}


/**
 * @param {object} state Store state
 * @return {boolean} whether the tree is pinned (open and in the pinned
 *   list; the left column draws it only on a desktop)
 */
export function isTreePinned(state) {
  return state.openPanels.includes(PANEL_TREE) && state.pinnedPanels.includes(PANEL_TREE)
}


/**
 * The dropdown's scope: `{kind, key}`. `kind` is the crumb it hangs from;
 * `key` is the tree node (a treeRoot.js key) the tree starts at, null for
 * the model's root, and in the element's scope also the node the search's
 * hits are kept under (searchHits).
 *
 * - A crumb's choice (togglePathScope): the model crumb starts at the
 *   model's root. The element crumb keeps the element it was opened on: a
 *   search's Enter selects its matches under it (Search/searchActions.js#applySearchQuery,
 *   searchSelectionIds), so following the selection would move the scope
 *   to the last match. A link's search scope is taken as this choice.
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
 * Whether a search on this page matches by prefix (#2532,
 * SearchIndex#search's `prefix`). The new shell's does, as the owner asked;
 * the old shell's stays exact, as it is on main, until the owner flips it
 * (its SearchBar, and a `?q=` link opened without `shell2`). One answer for
 * the path dropdown's list and filtered tree and for
 * Search/searchActions.js#applySearchQuery's Enter and links, so they cannot disagree.
 *
 * @param {string} [search] The query string; `window.location.search` when
 *   omitted
 * @return {boolean}
 */
export function isPrefixSearch(search) {
  return isShell2On(search)
}


/**
 * The search's results, for the list (§2.2): the same `searchIndex.search`
 * Search/searchActions.js#applySearchQuery selects from, through searchSelectionIds, so the
 * list holds exactly what a search's Enter in the same scope selects, with
 * the type prettified (§2.2).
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
 * @param {boolean} [args.isPrefix] Match keys that start with the query
 *   (SearchIndex#search's `prefix`; the new shell's search, #2532). The
 *   list, the filtered tree and Enter (searchSelectionIds, through
 *   Search/searchActions.js#applySearchQuery) must all pass the same, or Enter selects
 *   something other than what was shown.
 * @return {Array<object>} `{key, id, node, type}` per hit (key and type
 *   read through getters, SearchHit), in the index's
 *   order and, for an id with several nodes, the tree's; `key` is unique
 */
export function searchHits({searchIndex, query, rootElement, elementTypesMap, scopeKey = null, isPrefix = false}) {
  const trimmed = typeof query === 'string' ? query.trim() : ''
  if (trimmed === '' || !searchIndex) {
    return []
  }
  const ids = searchIndex.search(trimmed, {prefix: isPrefix})
  if (ids.length === 0) {
    return []
  }
  const wanted = new Set(ids)
  // An id's node, or its nodes in display order when the tree repeats it
  // (STEP): an array only then, as one per hit was a large part of a broad
  // prefix query's cost (#2532).
  const nodes = new Map()
  const visit = (node) => {
    if (wanted.has(node.expressID)) {
      const seen = nodes.get(node.expressID)
      if (seen === undefined) {
        nodes.set(node.expressID, node)
      } else if (Array.isArray(seen)) {
        seen.push(node)
      } else {
        nodes.set(node.expressID, [seen, node])
      }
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
  const types = typeNamesById(elementTypesMap)
  const hits = []
  for (const id of wanted) {
    const found = nodes.get(id)
    if (found === undefined) {
      if (scopeKey !== null) {
        continue
      }
      hits.push(new SearchHit(id, null, types))
    } else if (Array.isArray(found)) {
      for (const node of found) {
        hits.push(new SearchHit(id, node, types))
      }
    } else {
      hits.push(new SearchHit(id, found, types))
    }
  }
  return hits
}


/**
 * One hit: `id` and `node` held, `key` and `type` worked out when read. A
 * prefix search's one letter can match most of a model (#2532) and the
 * list draws at most PATH_RESULTS_MAX of the hits, so their keys and
 * prettified types are made only for the rows drawn; made for every hit,
 * they were most of a broad keystroke's cost on a large model.
 */
class SearchHit {
  /**
   * @param {number} id The element's id
   * @param {object|null} node Its tree node, or null for one the tree doesn't hold
   * @param {Map<number, string>} types typeNamesById's
   */
  constructor(id, node, types) {
    this.id = id
    this.node = node
    this.types = types
  }

  /** @return {string} Unique among the hits */
  get key() {
    // A path key alone isn't unique: an ephemeral solid row shares its
    // part's occurrence path (treeRoot.js#findTreePath), so the id joins it.
    return this.node === null ? `#${this.id}` : `${treeNodeKey(this.node)}|${this.id}`
  }

  /** @return {string} The element's type, prettified, or '' */
  get type() {
    const typeName = this.types.get(this.id) ?? this.node?.type ?? ''
    return typeName ? prettyType(typeName) : ''
  }
}


// Per store `elementTypesMap` (replaced, not changed in place, when a model
// loads), so a keystroke doesn't walk every element of every type.
const typeNamesCache = new WeakMap()


/**
 * @param {Array|null} elementTypesMap Store `elementTypesMap`
 * @return {Map<number, string>} each element's type name, by id
 */
function typeNamesById(elementTypesMap) {
  if (!Array.isArray(elementTypesMap)) {
    return new Map()
  }
  let types = typeNamesCache.get(elementTypesMap)
  if (types === undefined) {
    types = new Map()
    for (const type of elementTypesMap) {
      for (const elt of type.elements) {
        types.set(elt.expressID, type.name)
      }
    }
    typeNamesCache.set(elementTypesMap, types)
  }
  return types
}


/**
 * What a search's Enter selects (Search/searchActions.js#applySearchQuery, #2519): the ids
 * of the hits the list shows for the same query and scope (searchHits), so
 * the selection and the list come from one rule and cannot drift. The ids
 * alone; searchSelection has the occurrences too, which is what Enter uses.
 *
 * - The model's scope (`scopeKey` null, the default, and every search but
 *   the new shell's element scope: the old shell's SearchBar, a `?q=` link
 *   without `&in=`) is the index's own result, unchanged: the same ids as
 *   the list's hits, in the index's order, ids the tree doesn't hold
 *   included.
 * - An element's scope is the ids of the hits under the element, itself
 *   included, in the list's order, each once (a STEP id repeated under
 *   several occurrences of the scope is one id). A key the tree doesn't
 *   hold selects nothing, as its list shows nothing: a link's scope from
 *   another version of the model is not widened to the whole model.
 *
 * @param {object} args
 * @param {object} args.searchIndex Store `searchIndex`
 * @param {string} args.query The query, trimmed and not empty
 * @param {object|null} args.rootElement The spatial tree
 * @param {string|null} [args.scopeKey] The element scope's key, or null for
 *   the whole model
 * @param {boolean} [args.isPrefix] As for searchHits: the new shell's
 *   prefix match (#2532), off for the old shell
 * @return {Array<number>} the ids to select
 */
export function searchSelectionIds({searchIndex, query, rootElement, scopeKey = null, isPrefix = false}) {
  return searchSelection({searchIndex, query, rootElement, scopeKey, isPrefix}).ids
}


/**
 * What a search's Enter selects, as the selection funnel takes it
 * (Search/searchActions.js#applySearchQuery): searchSelectionIds' ids, and in an element's
 * scope on a STEP tree the hits' own occurrences (#2531).
 *
 * The ids can't say which occurrence of a reused part a scoped hit is: a
 * STEP tree repeats the part's ids under each occurrence of the
 * sub-assembly that holds it, so a nut listed once under `o:20` has the
 * same id as its twin under `o:21`, and the funnel, resolving ids over the
 * whole tree, selected both. The rows are the hits' nodes as occurrences
 * (occurrencePaths.js#occurrenceRowOfNode), so Enter, a cold `?q=…&in=…`
 * link and the list agree: the funnel resolves the highlight from them, and
 * the tree rows, hide, isolate and `#sel:` read them from the store.
 *
 * The model's scope gives no rows: its hits are every node with each id,
 * which is what resolving the ids over the tree already selects, and a
 * broad prefix query would pay a tree walk for nothing (#2532). An IFC or
 * scene-graph tree gives none either: its nodes have no path.
 *
 * @param {object} args As for searchSelectionIds
 * @return {object} `{ids, occurrenceRows}`: the ids to select, and the
 *   hits' occurrences or null
 */
export function searchSelection({searchIndex, query, rootElement, scopeKey = null, isPrefix = false}) {
  if (scopeKey === null) {
    return {ids: searchIndex.search(query, {prefix: isPrefix}), occurrenceRows: null}
  }
  const hits = searchHits({searchIndex, query, rootElement, elementTypesMap: [], scopeKey, isPrefix})
  const rows = hits.map((hit) => occurrenceRowOfNode(hit.node)).filter(Boolean)
  return {ids: [...new Set(hits.map((hit) => hit.id))], occurrenceRows: rows.length > 0 ? rows : null}
}


/**
 * The tree as typing filters it (Follow-up Q, #2522; the mocks: "Typing
 * filters it to matches and their ancestors"): the search's hits under the
 * tree's root and the nodes on the way down to them, opened, for the
 * Structure tab, and the types holding a hit with only those hits, for the
 * Type tab. Made from the hits searchHits gives for the same query and root,
 * so the filtered tree, the list and a search's Enter in it show and select
 * the same elements.
 *
 * A filtered node is a copy with only its kept children (the tree is
 * shared: the store's, CadView's index's); everything else on it is the
 * node's own, so a row's name, selection and click are the unfiltered
 * row's.
 *
 * @param {object} args
 * @param {Array<object>} args.hits From searchHits, for the tree's root
 * @param {object|null} args.treeRoot The node the tree is rooted at
 * @param {Array} args.elementTypesMap Store `elementTypesMap`
 * @return {object|null} `{root, types, expandedIds}`: the Structure tree
 *   (null with no hit under the root), the Type tab's types, and the
 *   node ids (NavTreePanel's: expressIDs and type names, as strings) to
 *   show opened; null without hits
 */
export function treeFilter({hits, treeRoot, elementTypesMap}) {
  if (hits.length === 0 || !treeRoot) {
    return null
  }
  const hitNodes = new Set(hits.map((hit) => hit.node).filter(Boolean))
  const expandedIds = new Set()
  // A loop, not filter/map/filter: three arrays per node, most of them
  // leaves, were most of a broad prefix query's cost (#2532).
  const prune = (node) => {
    const children = []
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        if (child && child.expressID !== undefined) {
          const kept = prune(child)
          if (kept !== null) {
            children.push(kept)
          }
        }
      }
    }
    if (children.length === 0 && !hitNodes.has(node)) {
      return null
    }
    if (children.length > 0) {
      expandedIds.add(String(node.expressID))
    }
    return {...node, children}
  }
  const root = prune(treeRoot)
  // The Type tab lists what the hits are, without the spatial containers
  // a search can match too; a hit outside the tree's root is not a hit here.
  const hitIds = new Set([...hitNodes].map((node) => node.expressID))
  const types = []
  for (const type of (elementTypesMap ?? [])) {
    const elements = type.elements.filter((elt) => hitIds.has(elt.expressID))
    if (elements.length > 0) {
      types.push({...type, elements})
      expandedIds.add(type.name)
    }
  }
  return {root, types, expandedIds: [...expandedIds]}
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
  // A multi-selection's own occurrences (#2531), so a scoped search's hit
  // under one parent doesn't show as selected under the other.
  const rowKeys = occurrenceRowKeySet(state.selectedOccurrenceRows)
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
    return isNodeInOccurrenceRows(node, rowKeys) ?? ids.has(String(hit.id))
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
