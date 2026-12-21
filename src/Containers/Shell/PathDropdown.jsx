import React, {ReactElement, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState} from 'react'
import {useSearchParams} from 'react-router-dom'
import {reifyName} from '@bldrs-ai/ifclib'
import {Box, ButtonBase, MenuItem, MenuList, Tab, Tabs, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  AccountTree as TreeIcon,
  ArrowUpward as UpIcon,
  Close as CloseIcon,
  PushPinOutlined as PinIcon,
} from '@mui/icons-material'
import {useIsMobile} from '../../Components/Hooks'
import NavTreePanel, {NAV_MODE_SPATIAL, NAV_MODE_TYPES} from '../../Components/NavTree/NavTreePanel'
import {findTreePath, treeNodeKey} from '../../Components/NavTree/treeRoot'
import SearchBar from '../../Components/Search/SearchBar'
import {readSearchTerms} from '../../routes/pageQuery'
import {selectReadModel} from '../../store/IFCSlice'
import useStore from '../../store/useStore'
import BarDropdown from './BarDropdown'
import {PhonePathChips} from './PathChips'
import ShellIconButton from './ShellIconButton'
import useTreeRowHover from './useTreeRowHover'
import {
  PATH_CRUMB_ATTR,
  PATH_DROPDOWN_ID,
  PATH_MODE_LIST,
  PATH_MODE_TREE,
  PATH_SCOPE_ELEMENT,
  hitLabel,
  hitSelection,
  isPrefixSearch,
  pathDropdownMode,
  pathScopeOf,
  pathTreeRoot,
  pinTree,
  searchHits,
  setPathMode,
  treeFilter,
} from './pathDropdownState'
import {
  BAR_INSET,
  PATH_DROPDOWN_HEIGHT_PHONE,
  PATH_DROPDOWN_MAX_HEIGHT,
  PATH_DROPDOWN_WIDTH,
  PATH_FIELD_BUTTON,
  PATH_FIELD_HEIGHT,
  PATH_RESULTS_MAX,
  PATH_ROW_HEIGHT,
  PATH_TAB_HEIGHT,
  PATH_TREE_CARET_WIDTH,
  PATH_TREE_CARET_WIDTH_PHONE,
  PATH_TREE_INDENT,
  PATH_TREE_INDENT_PHONE,
  PATH_TREE_PAD,
  TOUCH_TARGET,
} from './shellLayout'


/**
 * The path dropdown (design/new/interface-shell.md §2.2, Slice 5): search
 * and the model's tree, hanging from the path in the top bar.
 *
 * It opens on the scope of the crumb that opened it (Follow-up M, #2515;
 * pathDropdownState.js#pathScopeOf): the whole model, or the selected
 * element.
 *
 * - A header: one white field (the mocks' search row, Follow-up C) holding
 *   the Tree / Results switch (tree first, the owner's order), the search
 *   input (today's SearchBar: its query is the URL's `?q=`, and its Enter
 *   selects the scope's matches: in the element's, with the element as
 *   the query's scope, `&in=`, #2519) and one X, which clears the text
 *   while there is any and otherwise closes (Follow-up M).
 * - Results: the search's hits (pathDropdownState.js#searchHits) in the
 *   scope: the whole model's, or those under the element; what Enter in
 *   the same scope selects (#searchSelectionIds).
 * - Tree: Structure / Type tabs, an "Up to parent" row below the model's
 *   root, then NavTreePanel, hosted (no title bar; arrow keys). Structure
 *   is rooted at the scope's root (pathDropdownState.js#pathTreeRoot), and
 *   steps up from there; typing filters it (#treeFilter, Follow-up Q).
 * - Both modes open on the tree (Follow-up Q, #2522), and the field is live
 *   in both: what is typed is searched as it is typed.
 * - Accepting a row (a click, or Enter) selects it as the old shell's tree
 *   does and closes the dropdown, as the mocks do; a shift-click adds to
 *   the selection and leaves it open.
 * - Closing by the X, Escape or accepting a row gives focus back to the
 *   crumb it hangs from. A pointer down outside leaves focus where it landed: the
 *   user has moved on to whatever they pressed.
 *
 * Whether it is open, and on which, is the store's (pathDropdownState.js),
 * so a `#s:` or `#n:` link opens it, and ShellMounts keeps those hashes.
 * It is mounted at one place in TopBar2 and hangs from whichever path
 * button is drawn, so crossing the phone breakpoint keeps its content (the
 * typed text, the tree's root) rather than remounting it.
 *
 * @property {HTMLElement|null} anchorEl The crumb it hangs from
 * @property {string} pathPrefix App path prefix, for NavTreePanel
 * @property {Function} selectWithShiftClickEvents CadView's tree selection
 * @return {ReactElement}
 */
export default function PathDropdown({anchorEl, pathPrefix, selectWithShiftClickEvents}) {
  const isMobile = useIsMobile()
  const mode = useStore(pathDropdownMode)
  const maxHeight = isMobile ? PATH_DROPDOWN_HEIGHT_PHONE : PATH_DROPDOWN_MAX_HEIGHT
  const onClose = useCallback(() => setPathMode(useStore.getState(), null), [])
  // BarDropdown already returns focus on Escape and calls plain onClose for
  // a pointer down outside; Close and accepting a row use this one.
  const closeToPath = useCallback(() => {
    onClose()
    anchorEl?.focus({preventScroll: true})
  }, [onClose, anchorEl])
  return (
    <BarDropdown
      anchorEl={anchorEl}
      open={mode !== null}
      onClose={onClose}
      id={PATH_DROPDOWN_ID}
      label='Search and the model tree'
      keepOpenOn={`[${PATH_CRUMB_ATTR}]`}
      sx={{
        width: isMobile ? `calc(100vw - ${2 * BAR_INSET}px)` : PATH_DROPDOWN_WIDTH,
        // Both modes fit their content up to the cap (Follow-up V, #2543):
        // results by their own height, the tree by the box TreeBody derives
        // from its row count, which shrinks to the cap and scrolls.
        maxHeight,
      }}
      data-testid='PathDropdown'
    >
      {/* BarDropdown draws its content only while open, so mode is set. */}
      <PathDropdownBody
        mode={mode}
        onClose={closeToPath}
        pathPrefix={pathPrefix}
        selectWithShiftClickEvents={selectWithShiftClickEvents}
      />
    </BarDropdown>
  )
}


/**
 * The dropdown's content. Drawn only while open, so the tree's root starts
 * from the selection on every open. The header stays at one place across
 * the mode switch, so the field keeps what was typed.
 *
 * @property {string} mode PATH_MODE_LIST or PATH_MODE_TREE
 * @property {Function} onClose Closes the dropdown, focusing the path
 * @property {string} pathPrefix App path prefix, for the tree
 * @property {Function} selectWithShiftClickEvents CadView's row selection
 * @return {ReactElement}
 */
function PathDropdownBody({mode, onClose, pathPrefix, selectWithShiftClickEvents}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const isTree = mode === PATH_MODE_TREE
  const isSearchEnabled = useStore((state) => state.isSearchEnabled)
  const isNavTreeEnabled = useStore((state) => state.isNavTreeEnabled)
  const buttonSize = isMobile ? TOUCH_TARGET : PATH_FIELD_BUTTON
  const iconSx = {fontSize: theme.typography.body1.fontSize}
  // The tree's root follows the selection until the user moves it
  // (pathDropdownState.js#pathTreeRoot). Local state, so each open and each
  // switch to the tree starts following again; the body isn't remounted
  // across the phone breakpoint, so a chosen root survives that.
  const [userRoot, setUserRoot] = useState(null)
  // Strings, not pathScopeOf's object, which is new on every read.
  const scopeKind = useStore((state) => pathScopeOf(state).kind)
  const scopeKey = useStore((state) => pathScopeOf(state).key)
  const rootElement = useStore((state) => state.rootElement)
  const rootKey = pathTreeRoot({userRoot, rootElement, scopeKey})
  // A crumb's choice starts the tree at its scope's root, not the
  // selection moving under a link's scope.
  const chosenScope = useStore((state) => state.pathScope)
  useEffect(() => {
    setUserRoot(null)
  }, [chosenScope])
  useLinkSearchScope(chosenScope, rootElement)
  const searchBarRef = useRef(null)
  // Where focus goes, in one place for a fresh open, a switch of scope and
  // a switch of mode (Follow-up M review): on a desktop, the field, in
  // either mode, since it is live in both (Follow-up Q, #2522): a desktop
  // opens on the tree now, and typing must filter it without a click
  // first, as the mocks focus their field on every open and switch.
  // Otherwise, if focus is outside the dropdown (on the crumb just used,
  // after a switch of scope), on the dropdown itself, so Escape, which the
  // dropdown handles, closes it. A phone never focuses the field by
  // itself: its keyboard would cover the tree (§2.2). Focus already inside
  // (the switch button just pressed) stays where it is.
  const focusInside = useCallback((isMoved = false) => {
    if (!isMobile && searchBarRef.current) {
      searchBarRef.current.focus()
      return
    }
    const paper = document.getElementById(PATH_DROPDOWN_ID)
    if (paper && (isMoved || !paper.contains(document.activeElement))) {
      paper.focus({preventScroll: true})
    }
  }, [isMobile])
  useEffect(() => {
    focusInside()
  }, [chosenScope, isTree, focusInside])
  const [searchText, setSearchText] = useState('')
  const isElementScope = scopeKind === PATH_SCOPE_ELEMENT
  const setRootKey = useCallback((key) => setUserRoot({key, tree: rootElement}), [rootElement])
  // Live results (Follow-up Q, #2522): what is typed is searched as it is
  // typed, in the list and in the tree, without Enter. Deferred, so a
  // keystroke draws the field first and the search follows when React has
  // time; nothing typed leaves the page (SearchBar writes the URL's `?q=`
  // on Enter only, and analytics see only that, as before).
  const liveQuery = useDeferredValue(searchText.trim())
  // Where the search looks, the one place the list, the filtered tree and
  // a search's Enter all take it from (#2519): the root the user moved the
  // tree to, else in the tree its root (the scope's, or a link's
  // selection), else in the list the element's scope or the whole model.
  const hasUserRoot = userRoot !== null && userRoot.tree === rootElement
  const searchScopeKey = hasUserRoot ? userRoot.key : (isTree ? rootKey : (isElementScope ? scopeKey : null))
  const searchIndex = useStore((state) => state.searchIndex)
  const elementTypesMap = useStore((state) => state.elementTypesMap)
  const isModelReady = useStore((state) => state.isModelReady)
  // CadView builds the index in place at the end of a load, so the model's
  // tree and readiness are what say it changed.
  // Prefix match (#2532): this dropdown is the new shell's, and Enter's
  // selection (Search/searchActions.js#applySearchQuery) asks the same isPrefixSearch.
  const isPrefix = isPrefixSearch()
  const hits = useMemo(
    () => searchHits({searchIndex, query: liveQuery, rootElement, elementTypesMap, scopeKey: searchScopeKey, isPrefix}),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searchIndex, liveQuery, rootElement, elementTypesMap, isModelReady, searchScopeKey, isPrefix])
  const filter = useMemo(() => {
    if (!isTree || liveQuery === '') {
      return null
    }
    const path = findTreePath(rootElement, searchScopeKey)
    const treeRoot = path ? path[path.length - 1] : rootElement
    return treeFilter({hits, treeRoot, elementTypesMap})
  }, [isTree, liveQuery, hits, rootElement, searchScopeKey, elementTypesMap])
  const [navigationMode, setNavigationMode] = useState(NAV_MODE_SPATIAL)

  const showMode = (next) => {
    if (next === mode) {
      return
    }
    if (next === PATH_MODE_TREE) {
      setUserRoot(null)
    }
    setPathMode(useStore.getState(), next)
  }

  // Accepting a row: select it, as the old shell's tree and SearchBar's hits
  // do, then close (the mocks). Shift adds to the selection; the dropdown
  // stays open for the next one, on the root it shows, so the tree doesn't
  // jump under the pointer when the shift-click is the first pick.
  const acceptSelection = useCallback((isShiftKeyDown, ...rest) => {
    if (isShiftKeyDown && isTree) {
      setRootKey(rootKey)
    }
    selectWithShiftClickEvents(isShiftKeyDown, ...rest)
    if (!isShiftKeyDown) {
      onClose()
    }
  }, [selectWithShiftClickEvents, onClose, isTree, rootKey, setRootKey])

  return (
    <>
      <Box sx={{flex: '0 0 auto', px: 0.5, pt: 0.5, pb: 0.25}} data-testid='PathDropdown-Header'>
        {/* A phone's way to Versions and the load report (Follow-up AG,
            #2595): the desktop path's chips, which its top bar doesn't draw. */}
        {isMobile && <PhonePathChips onLeave={onClose}/>}
        {/* The search row: one field with an inset hairline, holding the
            switch and the input, then the Pin and the X beside it. The mocks
            drew the X inside the field; the owner moved both out (2026-12-08,
            #2552): they act on the dropdown, not on the text being typed. */}
        <Box sx={{display: 'flex', alignItems: 'center', gap: 0.5}} data-testid='PathDropdown-FieldRow'>
          <Box
            sx={{
              flex: '1 1 auto',
              minWidth: 0,
              display: 'flex',
              alignItems: 'center',
              gap: 0.5,
              boxSizing: 'border-box',
              height: isMobile ? TOUCH_TARGET : PATH_FIELD_HEIGHT,
              px: isMobile ? 0 : '3px',
              borderRadius: `${theme.shape.borderRadius}px`,
              backgroundColor: theme.palette.background.default,
              boxShadow: `inset 0 0 0 1px ${theme.palette.secondary.workspaceEdge}`,
            }}
            data-testid='PathDropdown-Field'
          >
            {(isSearchEnabled && isNavTreeEnabled) && (
              <Box
                role='group'
                aria-label='Show as'
                // No outline of its own (the owner, Follow-up Q, #2522): the
                // mocks' segmented outline sat a few pixels inside the field's
                // and the two crossed. The chosen button's fill says which is
                // shown; each button keeps its own focus ring.
                sx={{flex: '0 0 auto', display: 'flex', gap: isMobile ? 0 : '2px'}}
                data-testid='PathDropdown-ShowAs'
              >
                <ShellIconButton
                  label='Model tree'
                  isPressed={isTree}
                  isActive={isTree}
                  onClick={() => showMode(PATH_MODE_TREE)}
                  size={buttonSize}
                  data-testid='PathDropdown-ShowTree'
                >
                  <TreeIcon className='icon-share' sx={iconSx}/>
                </ShellIconButton>
                <ShellIconButton
                  label='Search results'
                  isPressed={!isTree}
                  isActive={!isTree}
                  onClick={() => showMode(PATH_MODE_LIST)}
                  size={buttonSize}
                  data-testid='PathDropdown-ShowList'
                >
                  {/* Text, not a list icon (the owner, Follow-up V, #2543): this
                    mode is the search for typed text and ids. Set as type at
                    the icons' size, since the icon set's own `Abc` draws its
                    letters in a third of its box and can't be read here. The
                    button's label names it; the glyph is decoration. */}
                  <Box
                    component='span'
                    aria-hidden='true'
                    data-testid='PathDropdown-TextGlyph'
                    sx={{
                      fontSize: iconSx.fontSize,
                      fontWeight: theme.typography.fontWeightBold,
                      lineHeight: 1,
                      letterSpacing: '-0.03em',
                      userSelect: 'none',
                    }}
                  >
                  A1
                  </Box>
                </ShellIconButton>
              </Box>
            )}
            <Box
              sx={{
                'flex': '1 1 auto',
                'minWidth': 0,
                // SearchBar is hosted with its own clear button off (the field
                // row's one X does both, below); only its outline and padding
                // give way to the field around it. The outline is off in every
                // state, focused too (Follow-up M): MUI's focused outline is a
                // more specific rule than the plain one, and drew a 2px ring
                // that didn't follow the field's shape. The caret shows focus;
                // the field's buttons keep their focus rings.
                '& .MuiOutlinedInput-root .MuiOutlinedInput-notchedOutline': {border: 0},
                '& .MuiOutlinedInput-root.Mui-focused .MuiOutlinedInput-notchedOutline': {border: 0},
                '& .MuiAutocomplete-root': {p: 0},
                '& .MuiAutocomplete-root .MuiOutlinedInput-root': {py: 0, pl: 0, pr: 0},
                '& .MuiAutocomplete-root .MuiOutlinedInput-root .MuiAutocomplete-input': {py: 0, pl: 0.5},
              }}
            >
              {isSearchEnabled && (
              // Focus is the effect's above, not SearchBar's `takeFocus`.
                <SearchBar
                  ref={searchBarRef}
                  fullWidth
                  placeholder={searchScopeKey !== null ? PLACEHOLDER_ELEMENT : PLACEHOLDER_MODEL}
                  scopeKey={searchScopeKey}
                  isClearable={false}
                  onTextChange={setSearchText}
                />
              )}
            </Box>
          </Box>
          {(isTree && !isMobile) && (
          // Follow-up X (#2552): the tree pins on the left, beside the
          // scene, so elements can be clicked one after another with
          // Properties open. A desktop only; a phone keeps its sheets.
            <ShellIconButton
              label={`Pin ${TREE_PANEL_TITLE}`}
              onClick={() => pinTree(useStore.getState())}
              size={buttonSize}
              data-testid='PathDropdown-Pin'
            >
              <PinIcon sx={iconSx}/>
            </ShellIconButton>
          )}
          <FieldX
            hasText={searchText !== ''}
            onClear={() => searchBarRef.current?.clear()}
            onClose={onClose}
            size={buttonSize}
            iconSx={iconSx}
          />
        </Box>
      </Box>
      {isTree ? (
        <TreeBody
          query={liveQuery}
          filter={filter}
          isScoped={searchScopeKey !== null}
          onRootReached={() => focusInside(true)}
          rootKey={rootKey}
          setRootKey={setRootKey}
          navigationMode={navigationMode}
          setNavigationMode={setNavigationMode}
          pathPrefix={pathPrefix}
          selectWithShiftClickEvents={acceptSelection}
        />
      ) : (
        <ResultsBody
          query={liveQuery}
          hits={hits}
          isScoped={searchScopeKey !== null}
          selectWithShiftClickEvents={acceptSelection}
        />
      )}
    </>
  )
}


/**
 * A link's search scope (`?q=…&in=<key>`, #2519) opens the dropdown as the
 * element crumb's choice would: on that element, so its list shows the
 * hits the link's search selected (Search/searchActions.js#applySearchQuery) rather than
 * the whole model's. Only while no crumb has chosen (a `#s:` or `#n:`
 * link, or a shortcut; a crumb's choice wins) and once the tree holds the
 * key. A key the tree doesn't hold (a link made on another version of the
 * model) selects nothing and leaves the dropdown on the model's scope.
 *
 * @param {object|null} chosenScope Store `pathScope`
 * @param {object|null} rootElement Store `rootElement`
 */
function useLinkSearchScope(chosenScope, rootElement) {
  const [searchParams] = useSearchParams()
  const {scopeKey} = readSearchTerms(searchParams)
  useEffect(() => {
    if (chosenScope !== null || scopeKey === null || !findTreePath(rootElement, scopeKey)) {
      return
    }
    useStore.getState().setPathScope({kind: PATH_SCOPE_ELEMENT, key: scopeKey, tree: rootElement})
  }, [chosenScope, scopeKey, rootElement])
}


/**
 * Tree mode: Structure / Type tabs (NavTreePanel's own toggle, moved to the
 * top), "Up to parent" in Structure while the tree is rooted below the
 * model's root, and the hosted tree, filtered to what is typed (Follow-up
 * Q, #2522; pathDropdownState.js#treeFilter).
 *
 * @property {string} query What is typed, trimmed ('' for nothing)
 * @property {object|null} filter The tree as the query leaves it
 * @property {boolean} isScoped Whether the search is under an element
 * @property {Function} onRootReached Called when "Up to parent" reaches
 *   the model's root and goes away, to put focus back in the dropdown
 * @return {ReactElement}
 */
function TreeBody({
  query, filter, isScoped, onRootReached,
  rootKey, setRootKey, navigationMode, setNavigationMode, pathPrefix, selectWithShiftClickEvents,
  isFill = false,
}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  // The indexed model while geometry still streams (open-205 #2029), as
  // NavTreeAndVersionsDrawer reads it.
  const model = useStore(selectReadModel)
  const rootElement = useStore((state) => state.rootElement)
  const modelPath = useStore((state) => state.modelPath)
  const isStructure = navigationMode === NAV_MODE_SPATIAL
  const path = useMemo(() => findTreePath(rootElement, rootKey), [rootElement, rootKey])
  // A row previews its element in the scene while the pointer rests on it
  // (#2555, Follow-up Y); null on a phone. Held by the tree's body, so
  // closing the dropdown (which unmounts it) takes the preview off.
  const rowHover = useTreeRowHover()

  // The tree opens expanded (Follow-up T, #2533; NavTreePanel's `isPaged`),
  // so a rooted tree shows its children and stepping up shows where the
  // element sat among its siblings, with nothing written to the expansion:
  // a root the user collapsed stays collapsed. (Until Follow-up T this
  // effect added the root to `expandedElements` on every open.)

  const hasTree = Boolean(model && rootElement)
  const rowHeight = isMobile ? TOUCH_TARGET : PATH_ROW_HEIGHT
  // The tree's rows as NavTreePanel counts them (its `onRowCount`, reported
  // in a layout effect, so the box below is fitted before the first paint).
  const [rowCount, setRowCount] = useState(null)
  const isNoMatches = hasTree && query !== '' &&
    (filter === null || (isStructure ? filter.root === null : filter.types.length === 0))
  const isListShown = hasTree && !isNoMatches
  // The tree's box (Follow-up V, #2543). With the list, as tall as its rows
  // (treeBoxHeight): derived from the count, never measured from the list,
  // which measures this box itself. The dropdown's maxHeight caps it, and
  // `flex-shrink` gives it what is left there, so a long tree scrolls in
  // the box as before. Until the first count arrives, the cap (the old
  // fixed height). Without the list (no matches, or no model yet), its text
  // sizes it.
  // Pinned (`isFill`), the panel's height is the column's, so the box takes
  // what the panel leaves it and the tree scrolls in it; nothing is fitted
  // to the rows, which is the dropdown's rule only.
  const treeHeight = (isFill || !isListShown) ? undefined : (rowCount === null ?
    (isMobile ? PATH_DROPDOWN_HEIGHT_PHONE : PATH_DROPDOWN_MAX_HEIGHT) :
    treeBoxHeight(rowCount, rowHeight))
  // The hosted tree's rows (NavTreePanel's `rowLayout`, NavTreeNode's
  // HostedNavTreeNode): the mocks' indent and caret column, and the caret's
  // size (16px, the Mobile board's 20px by its 44px rows).
  const rowLayout = useMemo(() => (isMobile ?
    {indent: PATH_TREE_INDENT_PHONE, caretWidth: PATH_TREE_CARET_WIDTH_PHONE, iconSize: theme.typography.h3.fontSize} :
    {indent: PATH_TREE_INDENT, caretWidth: PATH_TREE_CARET_WIDTH, iconSize: theme.typography.body1.fontSize}),
  [isMobile, theme])
  return (
    <>
      <Tabs
        value={navigationMode}
        onChange={(_, value) => setNavigationMode(value)}
        variant='fullWidth'
        aria-label='Arrange the tree'
        // The mocks' tabs: the chosen one in the primary ink and medium
        // weight over a 2px rule in the same ink, the other secondary.
        TabIndicatorProps={{sx: {backgroundColor: theme.palette.text.primary}}}
        sx={{
          flex: '0 0 auto',
          minHeight: 0,
          px: 0.5,
          borderBottom: `1px solid ${theme.palette.secondary.workspaceEdge}`,
        }}
      >
        {[[NAV_MODE_SPATIAL, 'Structure'], [NAV_MODE_TYPES, 'Type']].map(([value, label]) => (
          <Tab
            key={value}
            value={value}
            label={label}
            disableRipple
            sx={{
              'minHeight': isMobile ? TOUCH_TARGET : PATH_TAB_HEIGHT,
              'py': 0,
              'textTransform': 'none',
              ...theme.typography.body2,
              'color': theme.palette.text.secondary,
              '&.Mui-selected': {color: theme.palette.text.primary, fontWeight: WEIGHT_MEDIUM},
              '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-2px'},
            }}
            data-testid={`PathDropdown-Tab-${label}`}
          />
        ))}
      </Tabs>
      {/* At the model's root there is no parent, and no row (the owner,
          #2522): the model crumb already opens the whole model. */}
      {(hasTree && isStructure && path !== null && path.length > 1) && (
        <UpToParent path={path} model={model} setRootKey={setRootKey} onRootReached={onRootReached}/>
      )}
      <Box
        sx={{
          flex: isFill ? '1 1 auto' : '0 1 auto',
          height: treeHeight,
          boxSizing: 'border-box',
          minHeight: 0,
          display: 'flex',
          px: `${PATH_TREE_PAD}px`,
          pb: `${PATH_TREE_PAD}px`,
        }}
        data-testid='PathDropdown-TreeBox'
      >
        {isNoMatches ? (
          <ResultsNote text={noMatchesText(query, isScoped)}/>
        ) : hasTree ? (
          <NavTreePanel
            model={model}
            pathPrefix={pathPrefix + (modelPath.gitpath ? modelPath.getRepoPath() : modelPath.filepath)}
            selectWithShiftClickEvents={selectWithShiftClickEvents}
            rootId={rootKey ?? undefined}
            isHosted
            // A phone's rows are touch targets (§3.4); a desktop's are the
            // mocks' one-line rows. Both are the list's item size too.
            rowMinHeight={rowHeight}
            rowLayout={rowLayout}
            navigationMode={navigationMode}
            filter={filter}
            // The owner (Follow-up T, #2533): an outline you scroll through,
            // expanded, paged on scroll and dropped at both ends far away.
            isPaged
            rowHover={rowHover}
            onRowCount={isFill ? undefined : setRowCount}
          />
        ) : (
          <Typography variant='body2' color='text.secondary' sx={{p: 1}}>
            The tree shows once the model loads.
          </Typography>
        )}
      </Box>
    </>
  )
}


/** The pinned tree's panel title (Follow-up X, #2552), and its Pin's noun */
export const TREE_PANEL_TITLE = 'Model tree'


/**
 * The pinned tree's body (Follow-up X, #2552): the dropdown's tree (its
 * Structure / Type tabs and the hosted NavTreePanel), as the left column's
 * tenant (panels.jsx, LeftPanelHost.jsx) under the panel host's header.
 *
 * Unlike the dropdown's it is rooted at the model's root and stays there:
 * the dropdown's root follows the selection (pathDropdownState.js
 * #pathTreeRoot), which here would move the tree under the pointer on
 * every click, and a click selects without closing anything, so the next
 * element is one click away while Properties and the crumbs follow. It
 * fills the panel, which is the column's height or its share of the
 * split, instead of fitting its rows (Follow-up V's rule is the
 * dropdown's).
 *
 * @property {string} pathPrefix App path prefix, for NavTreePanel
 * @property {Function} selectWithShiftClickEvents CadView's tree selection
 * @return {ReactElement}
 */
export function PinnedTreeBody({pathPrefix, selectWithShiftClickEvents}) {
  const [navigationMode, setNavigationMode] = useState(NAV_MODE_SPATIAL)
  return (
    <Box sx={{height: '100%', display: 'flex', flexDirection: 'column'}} data-testid='PinnedTree'>
      <TreeBody
        query=''
        filter={null}
        isScoped={false}
        onRootReached={noop}
        rootKey={null}
        setRootKey={noop}
        navigationMode={navigationMode}
        setNavigationMode={setNavigationMode}
        pathPrefix={pathPrefix}
        selectWithShiftClickEvents={selectWithShiftClickEvents}
        isFill
      />
    </Box>
  )
}


/**
 * Does nothing: the pinned tree's root doesn't move.
 *
 * @return {null}
 */
const noop = () => null


/**
 * The tree's box height for `rowCount` rows (Follow-up V, #2543): the rows
 * at the list's own item size, and the inset under them (the box is
 * border-box, so its padding is inside this). The rest of the dropdown
 * (field, tabs, "Up to parent") sizes itself, and the dropdown's maxHeight
 * caps the sum, so neither the cap nor the chrome is part of this.
 *
 * @param {number} rowCount Rows the list holds, its whole length
 * @param {number} rowHeight Each row's height, px (the list's item size)
 * @return {number} px
 */
export function treeBoxHeight(rowCount, rowHeight) {
  return (rowCount * rowHeight) + PATH_TREE_PAD
}


// The weight of the chosen Structure / Type tab (the design system's medium).
const WEIGHT_MEDIUM = 500


// SearchBar's placeholder in the field, by scope (the mocks' words). In
// the element's scope the results list keeps the hits under the element,
// and a search's Enter selects those same hits in the scene, the element
// written as the query's scope (`&in=`; Search/searchActions.js#applySearchQuery, #2519).
// Matching is by prefix (#2532, isPrefixSearch): a name, a word of it or a
// type matches from its first letters, an id only whole. #1658 (search-320)
// owns the rest of scoped search: a scope chosen in the tree or by the
// assistant, several scopes, results grouped by them.
export const PLACEHOLDER_MODEL = 'Search in this model'
export const PLACEHOLDER_ELEMENT = 'Search in this element'


/**
 * The field row's one X (Follow-up M, #2515): with text in the field it
 * clears the text (what SearchBar's own clear button did, which is off
 * here) and keeps focus in the field; with none it closes the dropdown, as
 * its Close did. Its name says which. Escape still closes either way
 * (BarDropdown).
 *
 * @property {boolean} hasText Whether the field holds text
 * @property {Function} onClear Clears the field
 * @property {Function} onClose Closes the dropdown
 * @property {number} size The button's size
 * @property {object} iconSx The icon's sx
 * @return {ReactElement}
 */
function FieldX({hasText, onClear, onClose, size, iconSx}) {
  return (
    <ShellIconButton
      label={hasText ? 'Clear search' : 'Close'}
      onClick={hasText ? onClear : onClose}
      size={size}
      data-testid='PathDropdown-Close'
    >
      <CloseIcon className='icon-share' sx={iconSx}/>
    </ShellIconButton>
  )
}


/**
 * "Up to parent" (§2.2): roots the tree one level up. Drawn only while the
 * tree is rooted below the model's root (Follow-up Q, #2522): its host
 * leaves it out there, rather than showing it disabled, and the step that
 * reaches the root calls `onRootReached`, since the row it was focused on
 * goes away with it.
 *
 * @property {Array<object>} path From the model's root to the tree's root,
 *   at least two nodes
 * @property {object} model For the parent's name
 * @property {Function} setRootKey Moves the tree's root
 * @property {Function} [onRootReached] Called after a step to the root
 * @return {ReactElement}
 */
export function UpToParent({path, model, setRootKey, onRootReached}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const parent = (path && path.length > 1) ? path[path.length - 2] : null
  if (!parent) {
    return null
  }
  const parentName = reifyName({properties: model}, parent)
  const label = `Up to parent: ${parentName}`
  const onClick = () => {
    // The model's own root is the default root (null), not a key.
    const isToRoot = path.length === 2
    setRootKey(isToRoot ? null : treeNodeKey(parent))
    if (isToRoot && onRootReached) {
      onRootReached()
    }
  }
  return (
    <ButtonBase
      aria-label={label}
      title={label}
      onClick={onClick}
      sx={{
        'flex': '0 0 auto',
        'height': isMobile ? TOUCH_TARGET : PATH_ROW_HEIGHT,
        'mx': `${PATH_TREE_PAD}px`,
        'mt': `${PATH_TREE_PAD}px`,
        'pl': 0,
        'pr': 1,
        'gap': 1,
        'justifyContent': 'flex-start',
        'borderRadius': `${theme.shape.borderRadius}px`,
        '&:hover': {backgroundColor: theme.palette.action.hover},
        '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-2px'},
      }}
      data-testid='PathDropdown-Up'
    >
      {/* The arrow sits in the tree's caret column, so the parent's name
          lines up with the rows' names under it (the mocks). */}
      <Box
        aria-hidden='true'
        sx={{
          flex: '0 0 auto',
          width: isMobile ? PATH_TREE_CARET_WIDTH_PHONE : PATH_TREE_CARET_WIDTH,
          display: 'flex',
          justifyContent: 'center',
          color: theme.palette.action.active,
        }}
      >
        <UpIcon sx={{fontSize: isMobile ? theme.typography.h3.fontSize : theme.typography.body1.fontSize}}/>
      </Box>
      <Typography variant='body2' noWrap sx={{flex: '1 1 auto', minWidth: 0, textAlign: 'left'}}>
        {parentName}
      </Typography>
      <Typography variant='caption' color='text.secondary'>Parent</Typography>
    </ButtonBase>
  )
}


/**
 * Results mode: the search's hits for what is typed (live, Follow-up Q,
 * #2522; computed by the host, PathDropdownBody, from the rule a search's
 * Enter selects by), in the scope, as a listbox. Up and Down move
 * (MenuList), Enter or a click on a row accepts it; Enter in the field
 * selects every hit.
 *
 * @property {string} query What is typed, trimmed ('' for nothing)
 * @property {Array<object>} hits pathDropdownState.js#searchHits'
 * @property {boolean} isScoped Whether the search is under an element
 * @property {Function} selectWithShiftClickEvents Selects a hit and closes
 * @return {ReactElement}
 */
function ResultsBody({query, hits, isScoped, selectWithShiftClickEvents}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const model = useStore(selectReadModel)
  const selectedAnchorIds = useStore((state) => state.selectedAnchorIds)
  const selectedElements = useStore((state) => state.selectedElements)
  const selectedOccurrencePath = useStore((state) => state.selectedOccurrencePath)
  const selectedSolidExpressId = useStore((state) => state.selectedSolidExpressId)
  const selectedOccurrenceRows = useStore((state) => state.selectedOccurrenceRows)
  const isHitSelected = useMemo(
    () => hitSelection({
      selectedAnchorIds, selectedElements, selectedOccurrencePath, selectedSolidExpressId, selectedOccurrenceRows,
    }),
    [selectedAnchorIds, selectedElements, selectedOccurrencePath, selectedSolidExpressId, selectedOccurrenceRows])

  if (query === '') {
    return <ResultsNote text={RESULTS_HINT}/>
  }
  if (hits.length === 0) {
    return <ResultsNote text={noMatchesText(query, isScoped)}/>
  }
  const shown = hits.slice(0, PATH_RESULTS_MAX)
  return (
    <Box sx={{flex: '1 1 auto', minHeight: 0, overflow: 'auto', p: 0.5}}>
      <ResultsNote text={matchCountText(hits.length)}/>
      <MenuList
        role='listbox'
        aria-label='Search results'
        dense
        disablePadding
        data-testid='PathDropdown-Results'
      >
        {shown.map((hit) => {
          const isSelected = isHitSelected(hit)
          const hasChildren = Array.isArray(hit.node?.children) && hit.node.children.length > 0
          return (
            <MenuItem
              key={hit.key}
              role='option'
              aria-selected={isSelected}
              selected={isSelected}
              onClick={(event) => selectWithShiftClickEvents(
                event.shiftKey, String(hit.id), hit.node?.occurrencePath ?? null, hasChildren,
                hit.node?.ephemeral === true)}
              sx={{
                'minHeight': isMobile ? TOUCH_TARGET : PATH_ROW_HEIGHT,
                'gap': 1,
                'borderRadius': `${theme.shape.borderRadius}px`,
                '&.Mui-selected, &.Mui-selected:hover': {backgroundColor: theme.palette.secondary.selected},
                '&.Mui-focusVisible': {outline: `2px solid ${theme.palette.accent.main}`, outlineOffset: '-2px'},
              }}
              data-testid='PathDropdown-Result'
              data-express-id={hit.id}
              data-occurrence-path={Array.isArray(hit.node?.occurrencePath) ? hit.node.occurrencePath.join('/') : undefined}
            >
              <Typography variant='body2' noWrap sx={{flex: '1 1 auto', minWidth: 0}}>{hitLabel(hit, model)}</Typography>
              <Typography variant='caption' color='text.secondary' noWrap>{hit.type}</Typography>
            </MenuItem>
          )
        })}
      </MenuList>
      {hits.length > shown.length && (
        <ResultsNote text={`The first ${shown.length} of ${hits.length} are shown. Narrow the search for the rest.`}/>
      )}
    </Box>
  )
}


// The list's words (Follow-up Q, #2522): results are live, so nothing asks
// for Enter before there is something to take. Names and types match from
// their start (#2532); an id only whole.
export const RESULTS_HINT = 'Type the start of a name or type, or an ID.'


/**
 * @param {string} query What is typed, trimmed
 * @param {boolean} isScoped Whether the search is under an element
 * @return {string}
 */
export function noMatchesText(query, isScoped) {
  return isScoped ? `No matches for “${query}” in this element.` : `No matches for “${query}”.`
}


/**
 * @param {number} count Hits, more than none
 * @return {string} How many, and what Enter in the field does with them
 */
export function matchCountText(count) {
  return count === 1 ? '1 match. Enter selects it.' : `${count} matches. Enter selects them all.`
}


/**
 * @property {string} text What to say
 * @return {ReactElement}
 */
function ResultsNote({text}) {
  return (
    <Typography variant='body2' color='text.secondary' sx={{px: 1.5, py: 1}} data-testid='PathDropdown-Note'>
      {text}
    </Typography>
  )
}
