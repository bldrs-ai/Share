import React, {ReactElement, useCallback, useEffect, useMemo, useState} from 'react'
import {useSearchParams} from 'react-router-dom'
import {reifyName} from '@bldrs-ai/ifclib'
import {Box, ButtonBase, MenuItem, MenuList, Tab, Tabs, Typography} from '@mui/material'
import {useTheme} from '@mui/material/styles'
import {
  AccountTree as TreeIcon,
  ArrowUpward as UpIcon,
  Close as CloseIcon,
  FormatListBulleted as ListIcon,
} from '@mui/icons-material'
import {useIsMobile} from '../../Components/Hooks'
import NavTreePanel, {NAV_MODE_SPATIAL, NAV_MODE_TYPES} from '../../Components/NavTree/NavTreePanel'
import {findTreePath, selectionRootKey, treeNodeKey} from '../../Components/NavTree/treeRoot'
import SearchBar, {QUERY_PARAM} from '../../Components/Search/SearchBar'
import {selectReadModel} from '../../store/IFCSlice'
import useStore from '../../store/useStore'
import BarDropdown from './BarDropdown'
import ShellIconButton from './ShellIconButton'
import {
  PATH_DROPDOWN_ID,
  PATH_MODE_LIST,
  PATH_MODE_TREE,
  hitLabel,
  hitSelection,
  pathDropdownMode,
  pathTreeRoot,
  searchHits,
  setPathMode,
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
  TOUCH_TARGET,
} from './shellLayout'


/**
 * The path dropdown (design/new/interface-shell.md §2.2, Slice 5): search
 * and the model's tree, hanging from the path in the top bar.
 *
 * - A header: one white field (the mocks' search row, Follow-up C) holding
 *   the Results / Tree switch, the search input (today's SearchBar, its
 *   behaviour unchanged: whole-model results through `?q=`) and Close.
 * - Results: the search's hits (pathDropdownState.js#searchHits), the
 *   same elements a search selects.
 * - Tree: Structure / Type tabs, an "Up to parent" row, then NavTreePanel,
 *   hosted (no title bar; arrow keys). Structure is rooted at the selected
 *   element (pathDropdownState.js#pathTreeRoot), and steps up from there.
 * - Accepting a row (a click, or Enter) selects it as the old shell's tree
 *   does and closes the dropdown, as the mocks do; a shift-click adds to
 *   the selection and leaves it open.
 * - Closing by Close, Escape or accepting a row gives focus back to the
 *   path button. A pointer down outside leaves focus where it landed: the
 *   user has moved on to whatever they pressed.
 *
 * Whether it is open, and on which, is the store's (pathDropdownState.js),
 * so a `#s:` or `#n:` link opens it, and ShellMounts keeps those hashes.
 * It is mounted at one place in TopBar2 and hangs from whichever path
 * button is drawn, so crossing the phone breakpoint keeps its content (the
 * typed text, the tree's root) rather than remounting it.
 *
 * @property {HTMLElement|null} anchorEl The path button it hangs from
 * @property {string} pathPrefix App path prefix, for NavTreePanel
 * @property {Function} selectWithShiftClickEvents CadView's tree selection
 * @return {ReactElement}
 */
export default function PathDropdown({anchorEl, pathPrefix, selectWithShiftClickEvents}) {
  const isMobile = useIsMobile()
  const mode = useStore(pathDropdownMode)
  const isTree = mode === PATH_MODE_TREE
  const height = isMobile ? PATH_DROPDOWN_HEIGHT_PHONE : PATH_DROPDOWN_MAX_HEIGHT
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
      sx={{
        width: isMobile ? `calc(100vw - ${2 * BAR_INSET}px)` : PATH_DROPDOWN_WIDTH,
        // The tree's virtualized list measures its box, so the tree gets the
        // whole height; results shrink to fit.
        ...(isTree ? {height} : {maxHeight: height}),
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
  const selectionKey = useStore(selectionRootKey)
  const rootElement = useStore((state) => state.rootElement)
  const rootKey = pathTreeRoot({userRoot, rootElement, selectionKey})
  const setRootKey = useCallback((key) => setUserRoot({key, tree: rootElement}), [rootElement])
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
        {/* The mocks' search row: one white field with an inset hairline,
            the switch, the input and Close inside it. */}
        <Box
          sx={{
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
              sx={{
                flex: '0 0 auto',
                display: 'flex',
                overflow: 'hidden',
                borderRadius: `${theme.shape.borderRadius}px`,
                // A phone's switch is two plain 44px targets; a desktop's
                // halves share one outline (the mocks' segmented control).
                boxShadow: isMobile ? 'none' : `inset 0 0 0 1px ${theme.palette.secondary.workspaceEdge}`,
              }}
            >
              <ShellIconButton
                label='Search results'
                isPressed={!isTree}
                isActive={!isTree}
                onClick={() => showMode(PATH_MODE_LIST)}
                size={buttonSize}
                sx={{borderRadius: isMobile ? undefined : 0}}
                data-testid='PathDropdown-ShowList'
              >
                <ListIcon className='icon-share' sx={iconSx}/>
              </ShellIconButton>
              <ShellIconButton
                label='Model tree'
                isPressed={isTree}
                isActive={isTree}
                onClick={() => showMode(PATH_MODE_TREE)}
                size={buttonSize}
                sx={{borderRadius: isMobile ? undefined : 0}}
                data-testid='PathDropdown-ShowTree'
              >
                <TreeIcon className='icon-share' sx={iconSx}/>
              </ShellIconButton>
            </Box>
          )}
          <Box
            sx={{
              'flex': '1 1 auto',
              'minWidth': 0,
              // SearchBar is hosted unchanged; only its outline and padding
              // give way to the field around it.
              // The clear button moves to the input's right edge, and the
              // room MUI keeps for it shrinks to the button, so the
              // placeholder fits in the 320px dropdown.
              '& .MuiOutlinedInput-notchedOutline': {border: 0},
              '& .MuiAutocomplete-root': {p: 0},
              '& .MuiAutocomplete-root .MuiOutlinedInput-root': {py: 0, pl: 0, pr: SEARCH_CLEAR_ROOM},
              '& .MuiAutocomplete-root .MuiOutlinedInput-root .MuiAutocomplete-input': {py: 0, pl: 0.5},
              '& .MuiAutocomplete-endAdornment': {right: 0},
            }}
          >
            {isSearchEnabled && (
              // A phone never focuses the field by itself: its keyboard would
              // cover the tree (§2.2). A desktop focuses it on the results.
              <SearchBar fullWidth placeholder={SEARCH_PLACEHOLDER} takeFocus={!isMobile && !isTree}/>
            )}
          </Box>
          <ShellIconButton label='Close' onClick={onClose} size={buttonSize} data-testid='PathDropdown-Close'>
            <CloseIcon className='icon-share' sx={iconSx}/>
          </ShellIconButton>
        </Box>
      </Box>
      {isTree ? (
        <TreeBody
          rootKey={rootKey}
          setRootKey={setRootKey}
          navigationMode={navigationMode}
          setNavigationMode={setNavigationMode}
          pathPrefix={pathPrefix}
          selectWithShiftClickEvents={acceptSelection}
        />
      ) : (
        <ResultsBody selectWithShiftClickEvents={acceptSelection}/>
      )}
    </>
  )
}


/**
 * Tree mode: Structure / Type tabs (NavTreePanel's own toggle, moved to the
 * top), "Up to parent" in Structure, and the hosted tree.
 *
 * @return {ReactElement}
 */
function TreeBody({rootKey, setRootKey, navigationMode, setNavigationMode, pathPrefix, selectWithShiftClickEvents}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  // The indexed model while geometry still streams (open-205 #2029), as
  // NavTreeAndVersionsDrawer reads it.
  const model = useStore(selectReadModel)
  const rootElement = useStore((state) => state.rootElement)
  const modelPath = useStore((state) => state.modelPath)
  const isStructure = navigationMode === NAV_MODE_SPATIAL
  const path = useMemo(() => findTreePath(rootElement, rootKey), [rootElement, rootKey])

  // Open the root, so a rooted tree shows its children (stepping up shows
  // where the element sat among its siblings). Only adds to the shared
  // expansion; nothing the user opened is closed.
  useEffect(() => {
    if (!path) {
      return
    }
    const rootId = String(path[path.length - 1].expressID)
    const {expandedElements, setExpandedElements} = useStore.getState()
    if (!expandedElements.includes(rootId)) {
      setExpandedElements([...expandedElements, rootId])
    }
  }, [path])

  const hasTree = Boolean(model && rootElement)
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
      {(hasTree && isStructure) && (
        <UpToParent path={path} model={model} setRootKey={setRootKey}/>
      )}
      <Box sx={{flex: '1 1 auto', minHeight: 0, display: 'flex', px: 0.5, pb: 0.5}}>
        {hasTree ? (
          <NavTreePanel
            model={model}
            pathPrefix={pathPrefix + (modelPath.gitpath ? modelPath.getRepoPath() : modelPath.filepath)}
            selectWithShiftClickEvents={selectWithShiftClickEvents}
            rootId={rootKey ?? undefined}
            isHosted
            // A phone's rows are touch targets (§3.4); a desktop's are the
            // mocks' one-line rows. Both are the list's item size too.
            rowMinHeight={isMobile ? TOUCH_TARGET : PATH_ROW_HEIGHT}
            rowLayout={rowLayout}
            navigationMode={navigationMode}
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


// The weight of the chosen Structure / Type tab (the design system's medium).
const WEIGHT_MEDIUM = 500


// The room the search input keeps on its right for Autocomplete's clear
// button, in theme spacing: the small button's 28px, at the input's edge.
const SEARCH_CLEAR_ROOM = 3.5


// SearchBar's placeholder in the field. The search is the whole model's,
// whatever the tree is rooted at, so it never says "in this element" as the
// mocks' element crumb does (#1658 owns scoped search).
const SEARCH_PLACEHOLDER = 'Search in this model'


/**
 * "Up to parent" (§2.2): roots the tree one level up. At the model's root
 * there is no parent, and it is in the Disabled stage (`aria-disabled`, so
 * focus stays on it after the last step up and Escape still reaches the
 * dropdown).
 *
 * @property {Array<object>|null} path From the model's root to the tree's root
 * @property {object} model For the parent's name
 * @property {Function} setRootKey Moves the tree's root
 * @return {ReactElement}
 */
export function UpToParent({path, model, setRootKey}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const parent = (path && path.length > 1) ? path[path.length - 2] : null
  const parentName = parent ? reifyName({properties: model}, parent) : null
  const label = parent ? `Up to parent: ${parentName}` : 'Up to parent. The tree is at the model\'s root'
  const onClick = () => {
    if (!parent) {
      return
    }
    // The model's own root is the default root (null), not a key.
    setRootKey(path.length === 2 ? null : treeNodeKey(parent))
  }
  return (
    <ButtonBase
      aria-label={label}
      title={label}
      aria-disabled={!parent}
      onClick={onClick}
      sx={{
        'flex': '0 0 auto',
        'height': isMobile ? TOUCH_TARGET : PATH_ROW_HEIGHT,
        'mx': 0.5,
        'mt': 0.5,
        'pl': 0,
        'pr': 1,
        'gap': 1,
        'justifyContent': 'flex-start',
        'borderRadius': `${theme.shape.borderRadius}px`,
        'opacity': parent ? 1 : theme.palette.action.disabledOpacity,
        'cursor': parent ? 'pointer' : 'default',
        '&:hover': {backgroundColor: parent ? theme.palette.action.hover : 'transparent'},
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
        {parent ? parentName : 'Up to parent'}
      </Typography>
      {parent && <Typography variant='caption' color='text.secondary'>Parent</Typography>}
    </ButtonBase>
  )
}


/**
 * Results mode: the search's hits, from the URL's `q` (what SearchBar
 * wrote), as a listbox. Up and Down move (MenuList), Enter or a click
 * accepts.
 *
 * @property {Function} selectWithShiftClickEvents Selects a hit and closes
 * @return {ReactElement}
 */
function ResultsBody({selectWithShiftClickEvents}) {
  const theme = useTheme()
  const isMobile = useIsMobile()
  const [searchParams] = useSearchParams()
  const query = searchParams.get(QUERY_PARAM)
  const searchIndex = useStore((state) => state.searchIndex)
  const rootElement = useStore((state) => state.rootElement)
  const elementTypesMap = useStore((state) => state.elementTypesMap)
  const isModelReady = useStore((state) => state.isModelReady)
  const model = useStore(selectReadModel)
  const selectedAnchorIds = useStore((state) => state.selectedAnchorIds)
  const selectedElements = useStore((state) => state.selectedElements)
  const selectedOccurrencePath = useStore((state) => state.selectedOccurrencePath)
  const selectedSolidExpressId = useStore((state) => state.selectedSolidExpressId)
  const isHitSelected = useMemo(
    () => hitSelection({selectedAnchorIds, selectedElements, selectedOccurrencePath, selectedSolidExpressId}),
    [selectedAnchorIds, selectedElements, selectedOccurrencePath, selectedSolidExpressId])
  // CadView builds the index in place at the end of a load, so the model's
  // tree and readiness are what say it changed.
  const hits = useMemo(
    () => searchHits({searchIndex, query, rootElement, elementTypesMap}),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searchIndex, query, rootElement, elementTypesMap, isModelReady])

  if (!query || query.trim() === '') {
    return <ResultsNote text='Search by name, type or ID, then press Enter.'/>
  }
  if (hits.length === 0) {
    return <ResultsNote text={`No matches for “${query.trim()}”.`}/>
  }
  const shown = hits.slice(0, PATH_RESULTS_MAX)
  return (
    <Box sx={{flex: '1 1 auto', minHeight: 0, overflow: 'auto', p: 0.5}}>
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
