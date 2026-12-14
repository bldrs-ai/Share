import {isVisibleInitially} from '../Components/NavTree/hashState'
import {navTreeModelState, selectionModelState} from '../session/modelStateFields'


/**
 * NavTree store.
 *
 * @param {Function} set
 * @param {Function} get
 * @return {object} Zustand slice.
 */
export default function createNavTreeSlice(set, get) {
  return {
    isNavTreeEnabled: true,
    setNavTreeEnabled: (isEnabled) => set(() => ({isNavTreeEnabled: isEnabled})),

    ...navTreeModelState(),

    setDefaultExpandedElements: (elts) => set(() => ({defaultExpandedElements: elts})),

    setDefaultExpandedTypes: (types) => set(() => ({defaultExpandedTypes: types})),

    setExpandedElements: (elts) => set(() => ({expandedElements: elts})),

    setExpandedTypes: (types) => set(() => ({expandedTypes: types})),

    // The new shell's tree (Follow-up T, #2533; NavTreePanel's hosted
    // `isPaged`) opens expanded: a node is open unless the user collapsed
    // it, and one in both lists (a selection's ancestor CadView opened after
    // the collapse) is open. Its caret writes both lists, so the old shell's
    // `expandedElements` / `expandedTypes` keep meaning "opened", and the
    // old tree, which reads only those, is unchanged.
    setCollapsedElements: (elts) => set(() => ({collapsedElements: elts})),

    setCollapsedTypes: (types) => set(() => ({collapsedTypes: types})),

    isNavTreeVisible: isVisibleInitially(),
    setIsNavTreeVisible: (isVisible) => set(() => ({isNavTreeVisible: isVisible})),
    toggleIsNavTreeVisible: () =>
      set((state) => ({isNavTreeVisible: !state.isNavTreeVisible})),

    // The selection's fields are per model (session/modelStateFields.js
    // #selectionModelState), declared there; what each one is, here.
    ...selectionModelState(),
    setSelectedElement: (elt) => set(() => ({selectedElement: elt})),

    setSelectedElements: (elts) => set(() => ({selectedElements: elts})),
    // The ids the user actually picked, without the descendants that
    // `elementSelection` adds so a parent's geometry highlights in the
    // scene. Surfaces that answer "what is selected?" — NavTree row
    // highlight, Properties, the TopBar crumb — read this; the scene
    // reads `selectedElements`.
    setSelectedAnchorIds: (ids) => set(() => ({selectedAnchorIds: ids})),

    // Synthetic IfcInstanceMap instance IDs (one per Conway
    // PlacedGeometry). Populated alongside `selectedElements` on the
    // Conway-direct path (`?feature=conwayDirectIfc`) when the user
    // clicks a specific visible placement of an IfcMappedItem-style
    // shared shape: `selectedElements` still carries the parent IFC
    // expressID so the properties panel / nav tree / search behave
    // normally, but the highlight is restricted to just the clicked
    // instance's triangles. Empty when the per-instance map is not
    // available (today's web-ifc-three path) or when Shift-click
    // selects the whole IFC element.
    setSelectedInstanceIds: (ids) => set(() => ({selectedInstanceIds: ids})),

    // Whether `selectedInstanceIds` are a scene pick's exact instances, as
    // opposed to ones resolved from a selected occurrence or row. Only the
    // pick funnel (CadView#selectFromInstancePick) sets it; every selection
    // through `selectItemsInScene` clears it. The streaming paint and the
    // end-of-load repaint read it, so a pick of one body keeps to that body
    // while a selected occurrence takes rows that arrive later
    // (streamingBatchPick.js; codex rounds 2 and 3 on #2084).
    setSelectedInstancesExact: (isExact) => set(() => ({selectedInstancesExact: isExact})),

    // The geometry (shell) express id a ROOT-LEVEL STEP scene pick hit, or
    // null. A root-level placement's path is `[]`, so the selection carries
    // no path, and its owner (the product_definition_shape) is shared by the
    // product's every root shell: this is what tells the clicked shell from
    // its siblings in the load-time paint of the preview meshes and the
    // streaming rows (previewSelection.js#paintPreviewSelection,
    // IncrementalBatchedBuilder#isLoadSelected_; codex on #2088), which a
    // preview pick before its shell has streamed in has nothing else to go
    // on. Set by the pick funnels, cleared by every `selectItemsInScene`.
    setSelectedRootGeometryId: (id) => set(() => ({selectedRootGeometryId: id})),

    // STEP occurrence path (NAUO express ids) of the selected occurrence, or
    // null. A reused part's occurrences share one `selectedElements` expressID,
    // so this is what lets the NavTree highlight the one clicked/picked node
    // instead of every reuse. Null for IFC and single-occurrence parts.
    setSelectedOccurrencePath: (path) => set(() => ({selectedOccurrencePath: path})),

    // Express id of the selected ephemeral solid (a multibody STEP part's
    // named body — the NavTree's `type:'solid'` nodes), or null when the
    // selection is a whole product/occurrence. Solid nodes share their
    // parent's occurrence path, so the path alone can't say whether the
    // selection is the part or one body inside it — this is the second half
    // of the (occurrencePath, solid expressID) identity. Consumers: NavTree
    // row highlight/scroll, per-solid hide (H), permalink round-trip.
    setSelectedSolidExpressId: (id) => set(() => ({selectedSolidExpressId: id})),

    // A STEP multi-selection's own occurrences, `{nodeId, occurrencePath,
    // solidExpressId}` per row (utils/occurrencePaths.js#selectedOccurrences
    // has the identity; `occurrenceKey` the key), or null. The multi-row twin
    // of the two fields above, and beside them for that reason: a single
    // selection names its occurrence with `selectedOccurrencePath` /
    // `selectedSolidExpressId`, and a multi-selection with these, since its
    // ids (`selectedElements`, `selectedAnchorIds`) can't say which of a
    // reused part's occurrences was meant, all sharing one id (#2531: a
    // scoped search's hits, a shift-click). Every reader of a multi-selection
    // that resolves it to occurrences (scene highlight, NavTree and path
    // dropdown rows, hide, isolate, `#sel:`, the assistant's selection)
    // takes these when present, so they agree. Null when the selection's
    // source had none (IFC, scene graphs, a single selection, a model-wide
    // search, an old `#sel:e…` link): readers then resolve the ids over the
    // whole tree, as before. Set and cleared by every `selectItemsInScene`.
    setSelectedOccurrenceRows: (rows) => set(() => ({selectedOccurrenceRows: rows})),

    // The react-router location whose link terms the selection holds: the
    // one CadView last applied (its location effect, or applyViewTerms at
    // the end of a load or a return). SelectionHashWriter writes `#sel:`
    // only while this is the page's location. A Back or Forward lands with
    // the last entry's selection still in the store, and writing it then
    // put that selection into the entry just reached (#2479). The location
    // object, not its `key`: an entry made by setting `location.hash`
    // carries no history state, so every such entry reads as key
    // 'default'. Page-wide, not per model: a switch's apply step sets it.
    selectionLocation: null,
    setSelectionLocation: (location) => set(() => ({selectionLocation: location})),

    // Transient NavTree rows for anonymous below-product geometry
    // (conway#387): parent occurrence-path key → [{expressID, label}].
    // Session-only by design — rows materialize from a scene pick, a
    // permalink, or a "N more…" expansion and are reconstructed on the fly;
    // they are never persisted to the GLB cache, so a reload only recreates
    // the one a permalink names. Keyed additively with per-id dedup because
    // the same piece can arrive from several sources (pick then permalink).
    // Per model (session/modelStateFields.js#navTreeModelState), so its
    // initial value is spread in above.
    addTransientTreeNodes: (pathKey, nodes) => set((state) => {
      const existing = state.transientTreeNodes[pathKey] ?? []
      const incomingById = new Map(nodes.map((node) => [node.expressID, node]))
      let upgraded = false
      // A row that first arrived without a resolvable identity carries the
      // degraded "Item #<id>" label; a later arrival with a real label (the
      // properties surface came up, or a pick followed a permalink) upgrades
      // it in place — the id, not the label, is the row's identity.
      const merged = existing.map((node) => {
        const incoming = incomingById.get(node.expressID)
        if (incoming && incoming.label !== node.label &&
            node.label === `Item #${node.expressID}`) {
          upgraded = true
          return {...node, label: incoming.label}
        }
        return node
      })
      const known = new Set(existing.map((node) => node.expressID))
      const fresh = nodes.filter((node) => !known.has(node.expressID))
      if (fresh.length === 0 && !upgraded) {
        return {}
      }
      return {
        transientTreeNodes: {
          ...state.transientTreeNodes,
          [pathKey]: [...merged, ...fresh],
        },
      }
    }),
    // New model load: ids are only unique within one file, so stale rows
    // from the previous model must not leak into the next tree.
    clearTransientTreeNodes: () => set(() => ({transientTreeNodes: {}})),
  }
}
