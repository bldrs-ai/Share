import PropTypes from 'prop-types'
import React, {ReactElement, useEffect, useLayoutEffect, useMemo, useState, useRef, useCallback} from 'react'
import {FixedSizeList, VariableSizeList} from 'react-window'
import {reifyName} from '@bldrs-ai/ifclib'
import {AccountTree as AccountTreeIcon, List as ListIcon} from '@mui/icons-material'
import {Box, ToggleButton, ToggleButtonGroup, Tooltip} from '@mui/material'
import {styled} from '@mui/material/styles'
import useStore from '../../store/useStore'
import {assertDefined} from '../../utils/assert'
import {prettyType} from '../../utils/ifc'
import {labelForGeometryId} from '../../utils/geometryLabels'
import {isNodeInOccurrenceRows, occurrencePathKey, occurrenceRowKeySet} from '../../utils/occurrencePaths'
import Panel from '../SideDrawer/Panel'
import NavTreeNode from './NavTreeNode'
import {removeHashParams} from './hashState'
import {PagedTree, ROW_ALLOTMENT} from './pagedTree'
import {rowPreviewKey} from './rowHoverPreview'
import {findTreePath} from './treeRoot'
import {compareNodeLabels, spatialChildren, spatialExtraRows, spatialRowFields} from './treeRows'


// Transient rows materialized per "N more…" click (conway#387). Large
// anonymous sets (an ECAD board's hundreds of pieces) arrive in chunks the
// virtualized list absorbs without a hitch; the row retires when the
// advisory remaining count reaches zero.
const MORE_ROW_BATCH_SIZE = 250


/** The spatial tree; the other mode is 'element-types' */
export const NAV_MODE_SPATIAL = 'spatial-tree'


/** The element-types tree */
export const NAV_MODE_TYPES = 'element-types'


/**
 * Nav tree panel component
 *
 * The old shell's drawer and phone tab use it as it always was: a Panel with
 * its title, Close and its own Structure / Types toggle, rooted at the
 * model's root. The new shell's path dropdown (design/new/interface-shell.md
 * §2.2, Slice 5) hosts it with the three optional props below, and draws the
 * title, Close and the Structure / Type tabs itself.
 *
 * @property {object} model The model, for row names
 * @property {string} pathPrefix App path prefix
 * @property {Function} selectWithShiftClickEvents CadView's row selection
 * @property {string} [rootId] Root the spatial tree at the node this
 *   treeRoot.js#treeNodeKey names, instead of the model's root. A key no
 *   node has (the selection moved to another model, or isn't in the tree)
 *   falls back to the model's root. The types tree ignores it.
 * @property {boolean} [isHosted] Draw only the tree, without the Panel's
 *   title, Close and mode toggle; prettify the types tree's type names
 *   (§2.2); and move between rows with the arrow keys: Up and Down move,
 *   Right expands (then steps into the first child), Left collapses (then
 *   steps out to the parent). Enter and Space on a row act as they always
 *   did (NavTreeNode).
 *   Hosted, it is also an ARIA tree: the list is `tree`, each row a
 *   `treeitem` with its level, selection and (where it has children)
 *   expansion.
 * @property {string} [navigationMode] The host's choice of NAV_MODE_SPATIAL
 *   or NAV_MODE_TYPES; without it the panel's own toggle chooses
 * @property {number} [rowMinHeight] Hosted only: the least a row is tall,
 *   in px (a phone's touch target). It is the list's item size too, not
 *   only the row's CSS, so the virtualized list places and scrolls to rows
 *   where they are drawn.
 * @property {object} [rowLayout] Hosted only: draw the rows as the new
 *   shell's mocks draw them (NavTreeNode's `layout`: `{indent, caretWidth,
 *   iconSize}` in px; Follow-up C, #2486), each with its kind after the
 *   name (getVisibleNodes' `hasKinds`). Without it a hosted row is drawn as
 *   the old tree's.
 * @property {object|null} [filter] Hosted only: what typing in the host's
 *   search field leaves of the tree (the path dropdown's live search,
 *   Follow-up Q, #2522; Shell/pathDropdownState.js#treeFilter):
 *   `{root, types, expandedIds}`, drawn in place of the spatial root and
 *   the types, with exactly `expandedIds` opened, so every hit shows. Rows
 *   act as the unfiltered tree's; opening and closing one writes the
 *   tree's own expansion, which shows again once the filter goes. (Paged,
 *   below, a filtered tree's carets are its own instead.)
 * @property {boolean} [isPaged] Hosted only: the new shell's tree as an
 *   outline you scroll through (the owner, Follow-up T, #2533;
 *   pagedTree.js). It opens expanded, every node open unless the user
 *   collapsed it (store `collapsedElements` / `collapsedTypes`, beside the
 *   opened `expandedElements` / `expandedTypes`; a filter's tree opens
 *   whole, its carets its own until the query changes), with
 *   two windows of rows built, and builds the rest a page at a time as it
 *   is scrolled to, dropping the pages farthest away past `rowAllotment`.
 *   Its rows are one line at `rowMinHeight`, so the list is a fixed-size
 *   one whose height is the whole tree's. Without it a hosted tree opens
 *   and flattens as the old one does.
 * @property {number} [rowAllotment] Paged only: rows held built before far
 *   pages are dropped (pagedTree.js#ROW_ALLOTMENT; tests pass a small one)
 * @property {{enter: Function, leave: Function}|null} [rowHover] Hosted
 *   only: preview a row's element in the scene while a mouse rests on it
 *   (#2555, interface-shell.md Follow-up Y; rowHoverPreview.js). The host
 *   passes it where there is hover (Shell/useTreeRowHover.js); without it,
 *   as in the old shell, a row does nothing on hover.
 * @property {Function} [onRowCount] Hosted only: called with the list's
 *   row count whenever it changes (the path dropdown fits its box to its
 *   rows, Follow-up V, #2543). Paged, it is the whole outline's count as
 *   the user's expansion and the filter leave it (pagedTree.js#total, kept
 *   by counts, not built rows), so a long tree reports its full length,
 *   not the pages built so far. Called in a layout effect, so a host that
 *   sizes itself from it does so before the first paint.
 * @return {ReactElement}
 */
export default function NavTreePanel({
  model,
  pathPrefix,
  selectWithShiftClickEvents,
  rootId,
  isHosted = false,
  navigationMode: hostNavigationMode,
  rowMinHeight: hostRowMinHeight,
  rowLayout: hostRowLayout,
  filter: hostFilter = null,
  isPaged: hostIsPaged = false,
  rowAllotment = ROW_ALLOTMENT,
  rowHover: hostRowHover = null,
  onRowCount: hostOnRowCount,
}) {
  assertDefined(model, pathPrefix, selectWithShiftClickEvents)

  // State hooks and store selectors
  const elementTypesMap = useStore((state) => state.elementTypesMap)
  const expandedElements = useStore((state) => state.expandedElements)
  const expandedTypes = useStore((state) => state.expandedTypes)
  const setIsNavTreeVisible = useStore((state) => state.setIsNavTreeVisible)
  const rootElement = useStore((state) => state.rootElement)
  const selectedElements = useStore((state) => state.selectedElements)
  // Row highlight follows what the user picked, not the descendants
  // added so a container's geometry highlights in the scene — without
  // this, selecting a storey lit up every child row too.
  const selectedAnchorIds = useStore((state) => state.selectedAnchorIds)
  const selectedRowIds = (selectedAnchorIds && selectedAnchorIds.length > 0) ?
    selectedAnchorIds : selectedElements
  const selectedOccurrencePath = useStore((state) => state.selectedOccurrencePath)
  const selectedSolidExpressId = useStore((state) => state.selectedSolidExpressId)
  const transientTreeNodes = useStore((state) => state.transientTreeNodes)
  const addTransientTreeNodes = useStore((state) => state.addTransientTreeNodes)
  const setExpandedElements = useStore((state) => state.setExpandedElements)
  const setExpandedTypes = useStore((state) => state.setExpandedTypes)
  const collapsedElements = useStore((state) => state.collapsedElements)
  const collapsedTypes = useStore((state) => state.collapsedTypes)
  const viewer = useStore((state) => state.viewer)
  const itemDefaultHeight = 24
  const rowMinHeight = isHosted ? hostRowMinHeight : undefined
  const rowLayout = isHosted ? hostRowLayout : undefined
  const filter = isHosted ? hostFilter : null
  const isPaged = isHosted && hostIsPaged
  const rowHover = isHosted ? hostRowHover : null
  const hasKinds = rowLayout !== undefined

  // Canonical key of the selected occurrence path, computed once per render and
  // threaded to every row — the per-row `isSelected` check and the scroll
  // effect both compare against it, so joining it here avoids re-joining the
  // (invariant) selected path for each of the many visible rows.
  const selectedOccurrencePathKey =
    selectedOccurrencePath && selectedOccurrencePath.length > 0 ?
      occurrencePathKey(selectedOccurrencePath) : null
  // A STEP multi-selection's own occurrences (#2531), keyed once per change
  // like the path above: each row asks whether it is one of them, so a
  // reused part selected under one parent doesn't light its twin under the
  // other. Null without rows: rows are then selected by id.
  const selectedOccurrenceRows = useStore((state) => state.selectedOccurrenceRows)
  const selectedOccurrenceRowKeys = useMemo(
    () => occurrenceRowKeySet(selectedOccurrenceRows), [selectedOccurrenceRows])
  // What the list scrolls to: the single selection's occurrence, else a
  // multi-selection's first row, by the same (path, solid) rule.
  const firstRow = selectedOccurrenceRows?.[0] ?? null
  const scrollPathKey = selectedOccurrencePathKey ??
    (firstRow ? occurrencePathKey(firstRow.occurrencePath) : null)
  const scrollSolidId = selectedOccurrencePathKey !== null ? selectedSolidExpressId :
    (firstRow ? (firstRow.solidExpressId ?? null) : null)

  const [ownNavigationMode, setNavigationMode] = useState(NAV_MODE_SPATIAL)
  const navigationMode = hostNavigationMode ?? ownNavigationMode
  const isNavTree = navigationMode === NAV_MODE_SPATIAL

  const containerRef = useRef(null)
  const [containerWidth, setContainerWidth] = useState(0)
  // Hosted only: the box's height as state, not read from the DOM in
  // render. The path dropdown sizes the box from the row count (Follow-up
  // V, #2543), so the box changes height in the same commit as the rows;
  // a height read during that render is the old one. The layout effect
  // below catches a change made by a render, the observer one made from
  // outside (a phone's viewport).
  const [boxHeight, setBoxHeight] = useState(0)

  useEffect(() => {
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const {width, height} = entry.contentRect
        setContainerWidth(width)
        if (isHosted) {
          setBoxHeight(height)
        }
      }
    })

    if (containerRef.current) {
      resizeObserver.observe(containerRef.current)
    }

    return () => {
      if (containerRef.current) {
        // eslint-disable-next-line react-hooks/exhaustive-deps
        resizeObserver.unobserve(containerRef.current)
      }
    }
    // isHosted is fixed for a panel's life (each host passes it or not).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Every commit, no deps on purpose: the host resizes the box in a render
  // of its own that changes none of this panel's values (it answers this
  // panel's onRowCount), and the check is one read; the guard stops it there.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (isHosted && containerRef.current && containerRef.current.clientHeight !== boxHeight) {
      setBoxHeight(containerRef.current.clientHeight)
    }
  })


  /** Hide panel and remove hash state */
  function onClose() {
    setIsNavTreeVisible(false)
    removeHashParams()
  }

  const listRef = useRef(null)

  const expandedNodeIds = filter ? filter.expandedIds : (isNavTree ? expandedElements : expandedTypes)
  const setExpandedNodeIds = isNavTree ? setExpandedElements : setExpandedTypes
  // Without a rootId this is rootElement itself, as it always was.
  const spatialRoot = useMemo(() => {
    const path = findTreePath(rootElement, rootId)
    return path ? path[path.length - 1] : rootElement
  }, [rootElement, rootId])
  const treeData = filter ? (isNavTree ? filter.root : filter.types) : (isNavTree ? spatialRoot : elementTypesMap)

  const [visibleNodes, setVisibleNodes] = useState([])

  // Map to store item heights
  const itemHeights = useRef({})

  // Flatten the tree into a list of visible nodes (not when paged: the
  // paged tree builds its rows a page at a time, below)
  useEffect(() => {
    if (isPaged) {
      return
    }
    const nodes = getVisibleNodes(
      treeData, expandedNodeIds, isNavTree, model, transientTreeNodes, isHosted ? prettyType : undefined, hasKinds)
    setVisibleNodes(nodes)
  }, [treeData, expandedNodeIds, isNavTree, model, transientTreeNodes, isHosted, hasKinds, isPaged])

  // Paged (Follow-up T): the tree's skeleton, built once per tree, and its
  // counts brought up to the user's expansion and the transient rows on
  // every change of them (pagedTree.js#sync, #setTransient: the changed
  // ids' ancestors only). Both are idempotent, so running them in render
  // keeps the list's length right in the same render as the change.
  // Under a filter the pruned tree opens whole, so every hit shows,
  // whatever the user closed in the tree itself; its carets close and open
  // rows of that filtered view only, held here and dropped with the filter
  // (a new query), and the tree's own expansion is untouched.
  const [filterClosed, setFilterClosed] = useState({filter: null, ids: NONE})
  const filterClosedIds = filter && filterClosed.filter === filter ? filterClosed.ids : NONE
  const openIds = filter ? NONE : (isNavTree ? expandedElements : expandedTypes)
  const closedIds = filter ? filterClosedIds : (isNavTree ? collapsedElements : collapsedTypes)
  const pagedTree = useMemo(() => (isPaged && treeData ? new PagedTree({
    treeData,
    isNavTree,
    model,
    typeLabel: prettyType,
    hasKinds,
    allotment: rowAllotment,
  }) : null), [isPaged, treeData, isNavTree, model, hasKinds, rowAllotment])
  const pagedVersion = useMemo(() => {
    if (!pagedTree) {
      return 0
    }
    pagedTree.sync(openIds, closedIds)
    pagedTree.setTransient(transientTreeNodes)
    return pagedTree.version
  }, [pagedTree, openIds, closedIds, transientTreeNodes])
  const rowCount = pagedTree ? pagedTree.total : visibleNodes.length
  const onRowCount = isHosted ? hostOnRowCount : undefined
  useLayoutEffect(() => {
    onRowCount?.(rowCount)
  }, [rowCount, onRowCount])
  const rowAt = (index) => (pagedTree ? pagedTree.rowAt(index) : visibleNodes[index])
  // A paged row's caret: open writes the id into the opened list and out
  // of the closed one, close the other way round (store/NavTreeSlice.js).
  const isOpenId = (nodeId) => (pagedTree ?
    (openIds.includes(nodeId) || !closedIds.includes(nodeId)) :
    expandedNodeIds.includes(nodeId))
  const setOpen = (nodeId, isOpen) => {
    if (filter) {
      setFilterClosed({filter, ids: isOpen ?
        filterClosedIds.filter((id) => id !== nodeId) :
        [...filterClosedIds, nodeId]})
      return
    }
    const state = useStore.getState()
    const opened = isNavTree ? state.expandedElements : state.expandedTypes
    const closed = isNavTree ? state.collapsedElements : state.collapsedTypes
    const setOpened = isNavTree ? state.setExpandedElements : state.setExpandedTypes
    const setClosed = isNavTree ? state.setCollapsedElements : state.setCollapsedTypes
    if (isOpen) {
      if (!opened.includes(nodeId)) {
        setOpened([...opened, nodeId])
      }
      setClosed(closed.filter((id) => id !== nodeId))
    } else {
      setOpened(opened.filter((id) => id !== nodeId))
      if (!closed.includes(nodeId)) {
        setClosed([...closed, nodeId])
      }
    }
  }
  const toggleNode = (nodeId, isOpen) => {
    if (pagedTree) {
      setOpen(nodeId, isOpen)
    } else if (isOpen) {
      setExpandedNodeIds([...expandedNodeIds, nodeId])
    } else {
      setExpandedNodeIds(expandedNodeIds.filter((id) => id !== nodeId))
    }
  }

  const isListDrawn = containerWidth > 0
  // Scroll to selected element
  useEffect(() => {
    if (pagedTree) {
      // The same rule, by the paged tree's lookups: the row needn't be built.
      const index = pagedTree.selectedIndex({
        pathKey: scrollPathKey,
        solidId: scrollSolidId,
        expressId: selectedElements[0],
      })
      if (index >= 0 && listRef.current) {
        listRef.current.scrollToItem(index, 'center')
      }
      return
    }
    let index = -1
    // STEP: a scene pick reports the geometry's owner id
    // (product_definition_shape), which never equals a tree node's id (its NAUO
    // express id) — the shared occurrence path is the only reliable join, so
    // prefer it. Within a path match the solid id decides: a solid selection
    // scrolls to its own row, a part selection to the (non-ephemeral) part
    // row. That tie-break is what a pre-conway#628 solid row needs (it shares
    // its part's path) and what a transient anonymous-piece row still needs
    // today. Falls back to expressID for IFC and when no occurrence is set.
    if (scrollPathKey !== null) {
      index = visibleNodes.findIndex(
        ({node}) => Array.isArray(node.occurrencePath) &&
          occurrencePathKey(node.occurrencePath) === scrollPathKey &&
          (scrollSolidId !== null ?
            (node.ephemeral === true && node.expressID === scrollSolidId) :
            node.ephemeral !== true),
      )
    }
    if (index < 0) {
      const nodeId = selectedElements[0]
      if (nodeId) {
        index = visibleNodes.findIndex(
          ({node}) => node.expressID && node.expressID.toString() === nodeId,
        )
      }
    }
    if (index >= 0 && listRef.current) {
      listRef.current.scrollToItem(index, 'center')
    }
    // The list is drawn once the panel has a width: a selection made before
    // that (a cold link) scrolls when it is. The old tree gets the same rerun
    // from its rows, which are set after the first render.
  }, [selectedElements, scrollPathKey, scrollSolidId, visibleNodes, pagedTree, pagedVersion,
    isListDrawn])

  // Function to get item size
  const getItemSize = useCallback(
    (index) => {
      // Return the height for this item from the itemHeights map
      return itemHeights.current[index] || rowMinHeight || itemDefaultHeight
    },
    [rowMinHeight],
  )

  // Hosted only: a new least height (the host crossed the phone breakpoint)
  // makes every measured size stale; the rows measure again as they draw.
  const lastRowMinHeight = useRef(rowMinHeight)
  useEffect(() => {
    if (lastRowMinHeight.current === rowMinHeight) {
      return
    }
    lastRowMinHeight.current = rowMinHeight
    itemHeights.current = {}
    // A paged tree's list is fixed-size (no measured sizes to reset).
    listRef.current?.resetAfterIndex?.(0)
  }, [rowMinHeight])

  // Function to set item size after measuring
  const setItemSize = (index, size) => {
    if (itemHeights.current[index] !== size) {
      itemHeights.current = {...itemHeights.current, [index]: size}
      listRef.current.resetAfterIndex(index)
    }
  }

  // Hosted only: arrow keys move focus between rows (§2.2). The list is
  // virtualized, so the row to focus may not be drawn until it has been
  // scrolled to; focusRow scrolls first and then looks for it over the next
  // few frames.
  const focusRow = (index) => {
    if (index < 0 || index >= rowCount || !listRef.current) {
      return
    }
    listRef.current.scrollToItem(index)
    let framesLeft = FOCUS_ROW_FRAMES
    const tryFocus = () => {
      const target = containerRef.current?.querySelector(
        `[data-row-index="${index}"] [data-testid="NavTreeNodeLabel"], ` +
        `[data-row-index="${index}"] [data-testid="NavTreeMoreRow"]`)
      if (target) {
        target.focus()
      } else if (--framesLeft > 0) {
        requestAnimationFrame(tryFocus)
      }
    }
    tryFocus()
  }
  const onHostedKeyDown = (event) => {
    if (!ROW_KEYS.includes(event.key)) {
      return
    }
    const rowEl = event.target.closest?.('[data-row-index]')
    if (!rowEl) {
      return
    }
    const index = Number(rowEl.dataset.rowIndex)
    const entry = rowAt(index)
    if (!entry) {
      return
    }
    event.preventDefault()
    const {node, depth} = entry
    const isExpanded = isOpenId(node.nodeId)
    switch (event.key) {
      case 'ArrowDown':
        focusRow(index + 1)
        break
      case 'ArrowUp':
        focusRow(index - 1)
        break
      case 'ArrowRight':
        if (node.hasChildren && !isExpanded) {
          toggleNode(node.nodeId, true)
        } else if (node.hasChildren) {
          focusRow(index + 1)
        }
        break
      case 'ArrowLeft':
        if (node.hasChildren && isExpanded) {
          toggleNode(node.nodeId, false)
        } else if (pagedTree) {
          // The parent's row, wherever it is: it may be pages away.
          focusRow(pagedTree.parentIndex(index))
        } else {
          for (let i = index - 1; i >= 0; i--) {
            if (visibleNodes[i].depth < depth) {
              focusRow(i)
              break
            }
          }
        }
        break
      default:
        break
    }
  }

  const itemData = {
    visibleNodes,
    rowAt,
    isOpenId,
    toggleNode,
    expandedNodeIds,
    setExpandedNodeIds,
    selectedNodeIds: selectedRowIds,
    selectedOccurrencePathKey,
    selectedSolidExpressId,
    selectedOccurrenceRowKeys,
    selectWithShiftClickEvents,
    addTransientTreeNodes,
    model,
    viewer,
    // Paged rows are one line at a fixed height: nothing to measure.
    setItemSize: pagedTree ? noItemSize : setItemSize,
    isNavTree,
    isHosted,
    rowMinHeight,
    rowLayout,
    pagedVersion,
    rowHover,
  }
  const pagedRowHeight = rowMinHeight || itemDefaultHeight
  const listHeight = containerWidth > 0 ? (isHosted ? boxHeight : containerRef.current.clientHeight) : 0
  // Paged: hold the viewport's rows and a window either side, so the first
  // draw holds two windows and a scroll finds the next rows built in either
  // direction (pagedTree.js#ensure drops far pages past the allotment).
  const windowRows = Math.max(1, Math.ceil(listHeight / pagedRowHeight))
  const onItemsRendered = pagedTree ? ({visibleStartIndex, visibleStopIndex}) => {
    pagedTree.ensure(visibleStartIndex - windowRows, visibleStopIndex + windowRows)
    // The rows held, for the E2E checks and the measurements (Follow-up
    // T); written here, since holding them redraws nothing.
    if (containerRef.current) {
      containerRef.current.dataset.heldRows = String(pagedTree.heldRows)
    }
  } : undefined
  const list = containerWidth > 0 && (pagedTree ? (
    <FixedSizeList
      ref={listRef}
      height={listHeight}
      width={containerWidth}
      itemCount={rowCount}
      itemSize={pagedRowHeight}
      itemData={itemData}
      onItemsRendered={onItemsRendered}
    >
      {RenderRow}
    </FixedSizeList>
  ) : (
    <VariableSizeList
      ref={listRef}
      height={listHeight} // Dynamically set height
      width={containerWidth} // Dynamically set width
      itemCount={rowCount}
      itemSize={getItemSize}
      itemData={itemData}
    >
      {RenderRow}
    </VariableSizeList>
  ))

  if (isHosted) {
    return (
      <Box
        ref={containerRef}
        role='tree'
        aria-label={isNavTree ? 'Model structure' : 'Element types'}
        onKeyDown={onHostedKeyDown}
        sx={{
          'flexGrow': 1,
          'height': '100%',
          'overflowX': 'hidden',
          // Rows are divs with role button; give them the shell's visible
          // focus ring (interface-shell.md §3.4).
          '& [role="button"]:focus-visible': {
            outline: (theme) => `2px solid ${theme.palette.accent.main}`,
            outlineOffset: '-2px',
          },
        }}
        data-testid='NavTreePanel'
        // Paged: the whole tree's rows, for the E2E checks (Follow-up T);
        // `data-held-rows` is written by onItemsRendered.
        {...(pagedTree ? {'data-row-count': rowCount} : {})}
      >
        {list}
      </Box>
    )
  }

  return (
    <Panel
      title={TITLE}
      actions={
        <Actions
          navigationMode={navigationMode}
          setNavigationMode={setNavigationMode}
        />
      }
      onClose={onClose}
      data-testid="NavTreePanel"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%', // Allow the panel to fill its parent container
      }}
    >
      <div
        ref={containerRef}
        style={{
          flexGrow: 1,
          overflowY: 'visible', // Allow vertical scrolling for overflow
          overflowX: 'hidden', // Keep horizontal overflow hidden if needed
          height: '100%',
        }}
      >
        {list}
      </div>
    </Panel>
  )
}

/**
 * Get visible nodes
 *
 * @param {Array} treeData - The tree data
 * @param {Array} expandedNodeIds - IDs of expanded nodes
 * @param {boolean} isNavTree - Whether this is a nav tree
 * @param {object} model - The model object
 * @param {object} [transientTreeNodes] - Session-only anonymous-geometry rows
 *   (conway#387), keyed by parent occurrence-path key
 * @param {Function} [typeLabel] - The types tree's label for a type name
 * @param {boolean} [hasKinds] - Give each node a `kind`, the text the new
 *   shell's tree draws after its name (Follow-up C): an IFC element's
 *   prettified type, a type group's element count, else none. A STEP or
 *   scene-graph node's `type`, where it has one, is not a name a user knows,
 *   so it gets none.
 * @return {Array} nodes
 */
function getVisibleNodes(
  treeData, expandedNodeIds, isNavTree, model, transientTreeNodes = {}, typeLabel = (name) => name,
  hasKinds = false) {
  const visibleNodes = []

  // Ordering policy discriminant. An IFC / STEP spatial structure (live
  // parse, Conway-direct, or BLDRS_spatial_tree cache-hit) arrives as
  // plain JS objects whose sibling order is meaningful — storeys in
  // elevation order, STEP occurrence order — so it renders as-is. A
  // raw scenegraph tree (plain GLB / OBJ / FBX: `convertToShareModel`
  // hands the Object3D hierarchy itself to the NavTree) carries only
  // authoring-tool insertion order, so its siblings sort by label via
  // `compareNodeLabels` instead. `isObject3D` is three.js's own marker
  // and never appears on the IFC-shaped trees.
  const isSceneGraphTree = treeData?.isObject3D === true

  /**
   * traverse nodes
   *
   * @param {object} node - The node to traverse
   * @param {number} depth - Current depth
   */
  function traverse(node, depth) {
    visibleNodes.push({node, depth})

    if (expandedNodeIds.includes(node.nodeId) && node.children) {
      for (const child of node.children) {
        traverse(child, depth + 1)
      }
    }
  }

  /**
   * map the spatial nodes (treeRows.js: a row's fields, its children the
   * tree draws, and a STEP part's transient and "N more…" rows)
   *
   * @param {object} node - The node to map
   * @return {object} node
   */
  function mapSpatialNode(node) {
    const childArray = spatialChildren(node)
    const mappedChildren = childArray.map(mapSpatialNode)
    if (isSceneGraphTree) {
      // Stable sort: unnamed siblings (shared 'Object' placeholder
      // label) keep their scenegraph order relative to each other.
      mappedChildren.sort(compareNodeLabels)
    }
    const mapped = {
      ...spatialRowFields(node, model, hasKinds),
      hasChildren: childArray.length > 0,
      children: mappedChildren,
    }
    const extraRows = spatialExtraRows(node, mappedChildren.map((child) => child.expressID), transientTreeNodes)
    if (extraRows.length > 0) {
      mapped.children = [...mapped.children, ...extraRows]
      mapped.hasChildren = true
    }
    return mapped
  }

  if (isNavTree) {
    const mappedTreeData = mapSpatialNode(treeData)
    traverse(mappedTreeData, 0)
  } else {
    // Types tree
    const mappedTreeData = treeData.map((type) => ({
      nodeId: type.name,
      label: typeLabel(type.name),
      ...(hasKinds ? {kind: String(type.elements.length)} : {}),
      hasChildren: true,
      children: type.elements.map((elt) => ({
        nodeId: elt.expressID.toString(),
        label: reifyName({properties: model}, elt),
        expressID: elt.expressID,
        hasChildren: false,
        children: [],
      })),
    }))
    mappedTreeData.forEach((node) => traverse(node, 0))
  }

  return visibleNodes
}

// Row renderer for VariableSizeList
const RenderRow = ({index, style, data}) => {
  const {
    rowAt,
    isOpenId,
    toggleNode,
    selectedNodeIds,
    selectedOccurrencePathKey,
    selectedSolidExpressId,
    selectedOccurrenceRowKeys,
    selectWithShiftClickEvents,
    addTransientTreeNodes,
    model,
    viewer,
    setItemSize,
    isNavTree,
    isHosted,
    rowMinHeight,
    rowLayout,
    rowHover,
  } = data

  const {node, depth, rec} = rowAt(index)
  const nodeId = node.nodeId
  const isExpanded = isOpenId(nodeId)

  // The scene preview while a mouse rests on the row (hosted, where the
  // host passes `rowHover`; rowHoverPreview.js). Pointer events, not mouse
  // events: a touch's tap emulates mouseenter, and a phone has no hover. The
  // cleanup is what keeps a preview from outliving its row: the list
  // unmounts a row scrolled away, closing the dropdown unmounts them all,
  // and a recycled row that now draws another node leaves the old one.
  const previewKey = rowHover ? rowPreviewKey(node, isNavTree) : null
  useEffect(() => {
    if (!rowHover || previewKey === null) {
      return undefined
    }
    return () => rowHover.leave(previewKey)
  }, [rowHover, previewKey])
  const previewHandlers = (rowHover && previewKey !== null) ? {
    onPointerEnter: (event) => {
      if (event.pointerType === 'mouse') {
        rowHover.enter(previewKey, {node, raw: rec?.raw, isNavTree})
      }
    },
    onPointerLeave: () => rowHover.leave(previewKey),
  } : {}

  // "N more…" expansion row for anonymous below-product geometry
  // (conway#387): clicking materializes the next batch of pieces from the
  // instance map as transient rows. Labels resolve through Conway's
  // arbitrary-id lookup asynchronously; the store dedups against pieces
  // that already arrived from a pick or permalink.
  const handleMoreClick = () => {
    if (typeof viewer?.getGeometryIdsForOccurrencePath !== 'function') {
      return
    }
    const known = new Set(node.knownIds)
    const fresh = viewer.getGeometryIdsForOccurrencePath(0, node.parentPath)
      .filter((geometryExpressId) => !known.has(geometryExpressId))
      .slice(0, MORE_ROW_BATCH_SIZE)
    if (fresh.length === 0) {
      return
    }
    const pathKey = occurrencePathKey(node.parentPath)
    Promise.all(fresh.map((geometryExpressId) =>
      labelForGeometryId(model, geometryExpressId)
        .then((label) => ({expressID: geometryExpressId, label})),
    )).then((rows) => addTransientTreeNodes(pathKey, rows))
  }

  const hasChildren = node.hasChildren
  // Assembly rows highlight like leaves — a selected assembly (NavTree click,
  // scene pick, permalink) must mark its own row, not just its descendants
  // (an old `!hasChildren` guard here left assembly selections invisible in
  // the tree). Only the types tree's group rows stay unhighlighted: they have
  // no expressID (the guard below), and their member elements highlight
  // individually.
  let isSelected = false
  // STEP: match on the occurrence path when one is selected — it's the only
  // key shared with the geometry side (a scene pick reports the part-type's
  // product_definition_shape id, which never equals this node's NAUO express
  // id), and it uniquely identifies one occurrence so a reused part lights up
  // only the clicked/picked node, not every reuse. Falls back to expressID for
  // IFC and when no occurrence is selected (selectedOccurrencePathKey is null).
  if (selectedOccurrencePathKey !== null && Array.isArray(node.occurrencePath)) {
    // Rows that share their part's occurrence path — a pre-conway#628 solid
    // row, a transient anonymous-piece row — would otherwise light up
    // together with the part on a path match alone. The solid id splits them:
    // a solid selection highlights only its own row; a part selection only
    // the (non-ephemeral) part row.
    const pathMatches = occurrencePathKey(node.occurrencePath) === selectedOccurrencePathKey
    isSelected = pathMatches && (selectedSolidExpressId !== null ?
      (node.ephemeral === true && node.expressID === selectedSolidExpressId) :
      node.ephemeral !== true)
  } else if (node.expressID !== undefined) {
    // A multi-selection that carries its occurrences (#2531) answers for a
    // row with a path; anything else (IFC, a top-level product's row, a
    // selection made by id) by the row's id.
    isSelected = isNodeInOccurrenceRows(node, selectedOccurrenceRowKeys ?? null) ??
      selectedNodeIds.includes(node.expressID.toString())
  }

  // Hosted only: the row's ARIA tree item (levels are 1-based), and its
  // index for the arrow keys to find it (NavTreePanel#focusRow).
  const rowAttrs = isHosted ? {
    'role': 'treeitem',
    'aria-level': depth + 1,
    'aria-selected': isSelected,
    ...(node.hasChildren ? {'aria-expanded': isExpanded} : {}),
    'data-row-index': index,
  } : {}

  const rowRef = useRef(null)
  const itemDefaultHeight = 24

  useEffect(() => {
    if (rowRef.current) {
      const labelElement = rowRef.current.querySelector('[id="NavTreeNodeLabelId"]')
      if (labelElement) {
        const computedStyle = window.getComputedStyle(labelElement)
        const lineHeight = parseFloat(computedStyle.lineHeight) || itemDefaultHeight

        // Measure actual height
        const actualHeight = labelElement.getBoundingClientRect().height

        // Calculate number of lines
        const numberOfLines = Math.ceil(actualHeight / lineHeight)

        // Calculate new height
        const newHeight = numberOfLines * lineHeight

        // Update the item size. With a least height the label is stretched
        // to the row (NavTreeNode), so its lines are counted from its text.
        setItemSize(index, rowMinHeight ?
          Math.max(rowMinHeight, Math.ceil(textHeight(labelElement) / lineHeight) * lineHeight) :
          newHeight)
      }
    }
  }, [index, setItemSize, node.label, model, rowMinHeight])

  if (node.isMoreRow === true) {
    const moreIndent = 20
    // The new shell's rows (rowLayout): the "more" text lines up with the
    // labels, past the caret column.
    const morePadding = rowLayout ?
      (depth * rowLayout.indent) + rowLayout.caretWidth :
      depth * moreIndent
    return (
      <div style={{...style}} {...rowAttrs}>
        <div
          data-testid='NavTreeMoreRow'
          onClick={handleMoreClick}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              handleMoreClick()
            }
          }}
          role='button'
          tabIndex={0}
          style={{
            paddingLeft: morePadding,
            cursor: 'pointer',
            fontStyle: 'italic',
            opacity: 0.7,
          }}
        >
          {`${node.remaining} more…`}
        </div>
      </div>
    )
  }


  const handleToggle = (event) => {
    event.stopPropagation()
    toggleNode(nodeId, !isExpanded)
  }

  const handleSelect = (event) => {
    if (hasChildren && !isNavTree) {
      // Selecting a type node in the types tree
      const elementIds = node.children.map((child) => child.expressID.toString())
      selectWithShiftClickEvents(event.shiftKey, elementIds)
    } else if (node.expressID) {
      // Pass the STEP occurrence path so clicking one occurrence of a reused
      // part highlights only that node, not every node sharing the expressID.
      // Undefined for IFC — selection stays keyed on the expressID alone.
      // `hasChildren` lets the scene-highlight resolver pick its lookup: a leaf
      // takes the O(1) exact path, an assembly needs the descendant scan. The
      // ephemeral flag marks a multibody solid node, whose own express id then
      // narrows the scene highlight to the one clicked body.
      selectWithShiftClickEvents(
        event.shiftKey, node.expressID.toString(), node.occurrencePath, hasChildren,
        node.ephemeral === true)
    }
  }

  let hasHideIcon = false
  if (node.transient === true) {
    // Transient anonymous-geometry rows hide through their
    // (occurrencePath, geometry id) identity — the isolator's canBeHidden
    // list is built from the spatial tree, which never contains them.
    hasHideIcon = true
  } else if (Array.isArray(node.occurrencePath) && node.occurrencePath.length > 0 &&
      typeof viewer.isolator.canHideOccurrence === 'function') {
    // STEP occurrence rows hide through their path (HideToggleButton), so the
    // eye goes wherever that resolves to geometry. `canBeHidden` reads element
    // ids, which a NAUO row id never is, and left every leaf part eyeless.
    hasHideIcon = viewer.isolator.canHideOccurrence(
      node.occurrencePath, node.ephemeral === true ? Number(node.expressID) : null)
  } else if (node.expressID) {
    hasHideIcon = viewer.isolator.canBeHidden(node.expressID)
  }

  return (
    <div ref={rowRef} style={{...style}} {...rowAttrs} {...previewHandlers}>
      <NavTreeNode
        node={node}
        depth={depth}
        isExpanded={isExpanded}
        isSelected={isSelected}
        hasChildren={hasChildren}
        handleToggle={handleToggle}
        handleSelect={handleSelect}
        hasHideIcon={hasHideIcon}
        model={model}
        style={{}}
        isNavTree={isNavTree}
        minHeight={rowMinHeight}
        layout={rowLayout}
      />
    </div>
  )
}

/**
 * Actions component
 *
 * @return {ReactElement}
 */
function Actions({navigationMode, setNavigationMode}) {
  const StyledToggleButtonGroup = styled(ToggleButtonGroup)(() => ({
    '& .MuiToggleButtonGroup-grouped': {
      'border': 0,
      'borderRadius': 0,
      '&.Mui-disabled': {
        border: 0,
      },
    },
  }))


  return (
    <StyledToggleButtonGroup
      value={navigationMode}
      onChange={(event, value) => {
        if (value !== null) {
          setNavigationMode(value)
        }
      }}
      exclusive
      size="small"
    >
      <ToggleButton value="spatial-tree" aria-label="spatial-tree" size="small">
        <Tooltip title="Spatial Structure" placement="top" describeChild>
          <AccountTreeIcon className="icon-share"/>
        </Tooltip>
      </ToggleButton>
      <ToggleButton value="element-types" aria-label="element-types" size="small">
        <Tooltip title="Element Types" placement="top" describeChild>
          <ListIcon className="icon-share"/>
        </Tooltip>
      </ToggleButton>
    </StyledToggleButtonGroup>
  )
}


export const TITLE = 'Navigation'


// The keys a hosted tree moves by (NavTreePanel#onHostedKeyDown).
const ROW_KEYS = ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']


// No ids: a stable empty list, so the paged tree's sync sees no change.
const NONE = []


/**
 * A paged row's setItemSize: its rows are a fixed height, so it keeps none.
 *
 * @return {undefined}
 */
function noItemSize() {
  return undefined
}


// How many frames focusRow waits for a scrolled-to row to be drawn.
const FOCUS_ROW_FRAMES = 5


/**
 * The height of an element's text, whatever the element's own box: a
 * stretched label is taller than its lines.
 *
 * @param {HTMLElement} element
 * @return {number} px
 */
function textHeight(element) {
  const range = document.createRange()
  range.selectNodeContents(element)
  return typeof range.getBoundingClientRect === 'function' ?
    range.getBoundingClientRect().height :
    element.getBoundingClientRect().height
}

// Exported for tests: exercising the flatten + ordering policy
// directly beats rendering the whole virtualized panel.
export {getVisibleNodes as __getVisibleNodesForTest}
// Moved to treeRows.js, shared with the paged tree; exported here as before.
export {compareNodeLabels}

NavTreePanel.propTypes = {
  model: PropTypes.object.isRequired,
  pathPrefix: PropTypes.string,
  selectWithShiftClickEvents: PropTypes.func.isRequired,
  rootId: PropTypes.string,
  isHosted: PropTypes.bool,
  navigationMode: PropTypes.oneOf([NAV_MODE_SPATIAL, NAV_MODE_TYPES]),
  rowMinHeight: PropTypes.number,
  rowLayout: PropTypes.shape({
    indent: PropTypes.number.isRequired,
    caretWidth: PropTypes.number.isRequired,
    iconSize: PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired,
  }),
  filter: PropTypes.shape({
    root: PropTypes.object,
    types: PropTypes.array.isRequired,
    expandedIds: PropTypes.arrayOf(PropTypes.string).isRequired,
  }),
  isPaged: PropTypes.bool,
  rowAllotment: PropTypes.number,
  rowHover: PropTypes.object,
  onRowCount: PropTypes.func,
}
