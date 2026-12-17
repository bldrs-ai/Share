import {useEffect} from 'react'
import {captureException} from '@sentry/react'
import {createdElementProperties} from '../session/edit/editedTree'
import {selectReadModel} from '../store/IFCSlice'
import useStore from '../store/useStore'
import {expandedIdsForSelection, getParentPathIdsForElement} from '../utils/TreeUtils'
import {currentElementLookup} from './elementLookup'


/**
 * Connects the selection in the store to the scene highlight, Properties and
 * the NavTree's expansion: paints the selection in the viewer, reads the
 * last-clicked element's properties into `selectedElement`, and opens the
 * path to it in the tree. Moved as it was from CadView (#2644), where its
 * element-lookup read changed; the effect, its staleness guard and its
 * dependencies are unchanged.
 *
 * Mounted once by CadView, before `modelSwitch.record()`, as the effect was.
 *
 * @param {object} args
 * @param {object|null} args.viewer the page's viewer
 * @param {{current: (number|null)}} args.pendingPreviewPickRef a preview pick
 *   waiting for the index (CadView's, read here, never written)
 */
export function useSelectionProperties({viewer, pendingPreviewPickRef}) {
  const rootElement = useStore((state) => state.rootElement)
  const elementTypesMap = useStore((state) => state.elementTypesMap)
  const selectedElements = useStore((state) => state.selectedElements)
  const selectedAnchorIds = useStore((state) => state.selectedAnchorIds)
  const selectedInstanceIds = useStore((state) => state.selectedInstanceIds)
  const selectedOccurrencePath = useStore((state) => state.selectedOccurrencePath)
  const expandedTypes = useStore((state) => state.expandedTypes)
  const setSelectedElement = useStore((state) => state.setSelectedElement)
  const setExpandedElements = useStore((state) => state.setExpandedElements)
  const setExpandedTypes = useStore((state) => state.setExpandedTypes)
  // The deps are the selection alone, as before: the tree and expansion the
  // body reads are the render's, not triggers.
  /* eslint-disable react-hooks/exhaustive-deps */
  useEffect(() => {
    // Same staleness guard as the Properties panel: this effect awaits
    // the entity fetch before writing `selectedElement`, so a slow
    // earlier selection could otherwise resolve last and leave every
    // consumer (Properties, the TopBar crumb) showing the previous pick.
    let isStale = false
    ;(async () => {
      if (!Array.isArray(selectedElements) || !viewer) {
        return
      }
      // Update The selection on the scene pick/unpick
      const ids = selectedElements.map((id) => parseInt(id))
      await viewer.setSelection(0, ids)
      // While a Conway load runs there is no model for setSelection to
      // paint, only the preview meshes (open-205 #2043) and the durable
      // batches streaming in (streamingBatchPick.js); a no-op otherwise.
      viewer.setPreviewSelection?.(ids, {
        instanceIds: Array.isArray(selectedInstanceIds) ? selectedInstanceIds : [],
        occurrencePath: useStore.getState().selectedOccurrencePath ?? null,
        solidExpressId: useStore.getState().selectedSolidExpressId ?? null,
        instancesExact: useStore.getState().selectedInstancesExact === true,
        rootGeometryId: useStore.getState().selectedRootGeometryId ?? null,
      })
      // Per-instance highlight (Conway-direct): if the click handler
      // tagged us with a specific PlacedGeometry's synthetic ID,
      // restrict the visible highlight to just that instance. The
      // setSelection call above already rendered the full parent
      // element; setInstanceSelection replaces that with a one-
      // instance subset. Empty array = no override (Shift-click or
      // legacy path).
      //
      // `ids.length > 0` guard: setInstanceSelection re-creates the
      // Conway selection subset from scratch, so calling it when the
      // parent selection is empty would re-add a cyan overlay tied
      // to a stale instanceId — the regression spotted during
      // isolator review. The current hide path preserves selection
      // state (for H-toggle semantics) and clears the cyan visual
      // imperatively, so the dep-change path through this effect
      // doesn't normally hit; this guard still backstops any future
      // path that drops `selectedElements` without
      // `selectedInstanceIds`.
      if (ids.length > 0 &&
          Array.isArray(selectedInstanceIds) && selectedInstanceIds.length > 0 &&
          typeof viewer.setInstanceSelection === 'function') {
        viewer.setInstanceSelection(0, selectedInstanceIds)
      }
      // A pick on the preview before the index (#2043): nothing can say what
      // it is yet — the engine is still parsing, there is no tree to expand —
      // so Properties waits, and resolvePendingPreviewPick re-runs this once
      // the tree is up. Keyed on the index, not on selectReadModel: after an
      // in-app switch `model` is still the previous model, whose answer for
      // this id would be about something else.
      if (pendingPreviewPickRef.current !== null && useStore.getState().indexedModel === null) {
        if (!isStale) {
          setSelectedElement(null)
        }
        return
      }
      // If current selection is not empty
      if (selectedElements.length > 0) {
        // Properties follow the last *clicked* element. Reading
        // `selectedElements` here showed a descendant instead: picking
        // a container adds its whole subtree so the scene highlights,
        // and the deepest child landed last in that array.
        const anchors = (selectedAnchorIds && selectedAnchorIds.length > 0) ?
          selectedAnchorIds : selectedElements
        const lastId = anchors.slice(-1)[0]
        // Prefer the model-level `getItemProperties(id)` when present
        // — for cache-hit GLB it's the closure attached by
        // `Loader.js#convertToShareModel` from the
        // BLDRS_element_properties cache (works without a live IFC
        // parser); for cache-miss IFC it's wit-three's IFCModel
        // prototype method (delegates to the same ifcManager that
        // `viewer.getProperties` would hit). `viewer.getProperties`
        // stays as the fallback for non-IFC models / pre-decoration
        // ticks where the model-level method isn't attached yet.
        let props = null
        // While geometry streams the tree is up but `model` is not this load's
        // yet (open-205 #2029): read from the model at its index then.
        const propsModel = selectReadModel(useStore.getState())
        // An element the edit log created (create-300 L2, #1917): nothing in
        // the source describes it, so the backend's record is its properties.
        const createdElement = useStore.getState().editContext?.backend.createdElement(Number(lastId)) ?? null
        if (createdElement) {
          props = createdElementProperties(Number(lastId), createdElement)
        } else if (propsModel && typeof propsModel.getItemProperties === 'function') {
          props = await propsModel.getItemProperties(Number(lastId))
        }
        if (!props && typeof viewer.getProperties === 'function') {
          props = await viewer.getProperties(0, Number(lastId))
        }
        // STEP scene pick on a cache-hit GLB: `lastId` is the geometry's
        // shared product_definition_shape, which BLDRS_element_properties
        // never captured (it is seeded from spatial-tree nodes only, and a
        // shape is not one) — so both lookups above miss and the panel went
        // blank. The same pick also recorded which occurrence was clicked;
        // its leaf is the part's tree node, which IS captured — so resolve
        // the leaf, and only the leaf. Walking on up to an ancestor when the
        // leaf is missing would put a parent assembly's properties beside a
        // scene and NavTree that still select the part (codex on #1876);
        // the empty state is the honest answer then. A live parse answers
        // the shape id directly, so this only runs on the cached path.
        const occurrenceLeaf = Array.isArray(selectedOccurrencePath) ?
          selectedOccurrencePath[selectedOccurrencePath.length - 1] : undefined
        if (!props && occurrenceLeaf !== undefined && propsModel &&
            typeof propsModel.getItemProperties === 'function') {
          props = await propsModel.getItemProperties(Number(occurrenceLeaf))
        }
        if (isStale) {
          return
        }
        setSelectedElement(props)
        // Reveal the selection in the NavTree by opening the path to it, merged
        // into the current expansion (see `expandedIdsForSelection`). For a STEP
        // occurrence this keys off the occurrence path rather than `lastId` —
        // on a scene pick `lastId` is the geometry's shared
        // product_definition_shape, which isn't a tree node, so the old
        // parent-path lookup missed and deep/reused nodes never expanded.
        const pathIds = (selectedOccurrencePath && selectedOccurrencePath.length > 0) ?
          null : getParentPathIdsForElement(currentElementLookup(), parseInt(lastId))
        const nextExpanded = expandedIdsForSelection({
          prevExpanded: useStore.getState().expandedElements,
          occurrencePath: selectedOccurrencePath,
          rootExpressId: rootElement?.expressID,
          pathIds,
        })
        setExpandedElements(nextExpanded)
        const types = elementTypesMap.filter(
          (t) => t.elements.filter(
            (e) => ids.includes(e.expressID)).length > 0)
          .map((t) => t.name)
        if (types.length > 0) {
          setExpandedTypes([...new Set(types.concat(expandedTypes))])
        }
      } else {
        setSelectedElement(null)
      }
    })().catch((e) => {
      // Captured here, as a handled event, rather than left to reach Sentry
      // as an unhandled rejection: a property read from a spilled source can
      // throw NotReadableError when another tab replaced its OPFS entry
      // (engine/opfsSourceByteStore.js), and index/sentry.js drops unhandled
      // NotReadableErrors as a picked file gone unreadable (SHARE-1PZ). This
      // one may be Share's fault, so it stays in Sentry (codex on #2242).
      if (!isStale) {
        captureException(e, {tags: {subsystem: 'selection_properties'}})
      }
    })
    return () => {
      isStale = true
    }
  }, [selectedElements, selectedAnchorIds, selectedInstanceIds, selectedOccurrencePath])
  /* eslint-enable react-hooks/exhaustive-deps */
}
