import React, {ReactElement, forwardRef, useEffect, useImperativeHandle, useRef, useState} from 'react'
import {useLocation, useNavigate, useSearchParams} from 'react-router-dom'
import {Autocomplete, TextField} from '@mui/material'
import {Close as CloseIcon} from '@mui/icons-material'
import {looksLikeLink, githubUrlOrPathToSharePath} from '../../net/github/utils'
import {processExternalUrl} from '../../routes/routes'
import {disablePageReloadApprovalCheck} from '../../utils/event'
import {navWithSearchParamRemoved, navigateToModel} from '../../app/navigate'
import {SEARCH_QUERY_PARAM, SEARCH_SCOPE_PARAM} from '../../routes/pageQuery'
import {modelPathFromPathname} from '../../workspace/modelPath'
import {assertDefined} from '../../utils/assert'
import {useIsMobile} from '../Hooks'
import {SEARCH_BAR_PLACEHOLDER_TEXT} from './component'


/**
 * The search bar doubles as an input for search queries and also open
 * file paths
 *
 * @property {string} [placeholder] Text to display when search bar is inactive
 * @property {boolean} [isGitHubSearch] Strict screening for GH only links
 * @property {Function} [onSuccess] Optional callback when search succeeds
 * @property {boolean} [fullWidth] Fill the host container instead of the
 *   self-sized widths below — for hosts like the TopBar that own the
 *   layout, where the fixed mobile width overflows the viewport.
 * @property {Function} [onCancel] Called on Escape, and on clearing an
 *   already-empty field — hosts that summon the bar (the TopBar's
 *   anchored search) use it to put it away again.
 * @property {boolean} [takeFocus] Focus the input on mount, for hosts
 *   that render the bar in response to an explicit "open search".
 * @property {boolean} [isClearable] Draw Autocomplete's own clear button.
 *   A host with a clear control of its own (the new shell's path dropdown)
 *   turns it off and clears through the ref's `clear()`; the ref's
 *   `focus()` focuses the field.
 * @property {Function} [onTextChange] Called with the field's text as it
 *   changes, for a host whose controls depend on it
 * @property {string|null} [scopeKey] The element a search is made in (the
 *   new shell's element crumb; a NavTree/treeRoot.js key), written beside
 *   the query as its scope (`&in=`, routes/pageQuery.ts), so the restore
 *   step selects only the matches under it (#2519). Null, the default and
 *   every other host's, is the whole model: any scope left in the URL by
 *   an earlier search is dropped.
 * @return {ReactElement}
 */
const SearchBar = forwardRef(function SearchBar({
  placeholder = SEARCH_BAR_PLACEHOLDER_TEXT,
  isGitHubSearch = false,
  onSuccess = null,
  fullWidth = false,
  onCancel = null,
  takeFocus = false,
  isClearable = true,
  onTextChange = null,
  scopeKey = null,
}, ref) {
  assertDefined(placeholder, isGitHubSearch)
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [inputText, setInputText] = useState('')
  const [error, setError] = useState('')
  const searchInputRef = useRef(null)

  // The host's clear: what Autocomplete's own clear button does (the text
  // only; the URL's query stays), and focus back in the field.
  useImperativeHandle(ref, () => ({
    clear: () => {
      setInputText('')
      searchInputRef.current?.focus()
    },
    focus: () => searchInputRef.current?.focus(),
  }), [])

  useEffect(() => {
    if (onTextChange) {
      onTextChange(inputText)
    }
  }, [inputText, onTextChange])


  useEffect(() => {
    if (location.search) {
      if (!isGitHubSearch) {
        if (validSearchQuery(searchParams)) {
          const newInputText = searchParams.get(QUERY_PARAM)
          if (inputText !== newInputText) {
            setInputText(newInputText)
          }
        } else {
          disablePageReloadApprovalCheck()
          navWithSearchParamRemoved(navigate, location.pathname, QUERY_PARAM)
        }
      }
    } else {
      setInputText('')
      navWithSearchParamRemoved(navigate, location.pathname, QUERY_PARAM)
    }
    // TODO(pablo): we only care about the final state when searchParams change,
    // but probably missing some validation state
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams])


  const onSubmit = (event) => {
    // Prevent form event bubbling and causing page reload.
    event.preventDefault()
    if (error.length > 0) {
      setError('')
    }

    // if url is typed into the search bar open the model
    if (looksLikeLink(inputText)) {
      try {
        const modelPath = githubUrlOrPathToSharePath(inputText)
        disablePageReloadApprovalCheck()
        navigateToModel(modelPath, navigate)
        if (onSuccess) {
          onSuccess()
        }
      } catch (e) {
        setError(`Please enter a valid url. Click on the LINK icon to learn more.`)
      }
      return
    }

    const result = processExternalUrl(window.location.href, inputText)
    if (result) {
      try {
        disablePageReloadApprovalCheck()
        navigate(`/share/v/u/${inputText}`)
        if (onSuccess) {
          onSuccess()
        }
      } catch (e) {
        setError(`Please enter a valid url.`)
      }
      return
    }


    // A search in an element's scope (#2519) carries the element as the
    // query's scope, and drops the element path whatever the model's format:
    // the path's element is selected after the search on a cold load
    // (CadView#applyViewTerms), which would replace the scoped hits the
    // sender saw. The hash (view terms, the open dropdown) is kept. An
    // empty field's Enter is no search, and is left as it was.
    if (scopeKey !== null && inputText.trim() !== '') {
      const sp = new URLSearchParams(location.search)
      sp.set(QUERY_PARAM, inputText)
      sp.set(SEARCH_SCOPE_PARAM, scopeKey)
      disablePageReloadApprovalCheck()
      navigate({
        pathname: modelPathFromPathname(location.pathname),
        search: `?${sp.toString()}`,
        hash: location.hash,
      })
      if (onSuccess) {
        onSuccess()
      }
      searchInputRef.current.blur()
      return
    }

    // Searches from SearchBar clear current URL's IFC path. Existing
    // params (feature flags in particular) ride along — replacing the
    // whole query string here ejected workspace users from the shell
    // on their first search.
    if (containsIfcPath(location)) {
      const newPath = stripIfcPathFromLocation(location)
      const sp = new URLSearchParams(location.search)
      sp.set(QUERY_PARAM, inputText)
      sp.delete(SEARCH_SCOPE_PARAM)
      disablePageReloadApprovalCheck()
      navigate({
        pathname: newPath,
        search: `?${sp.toString()}`,
      })
    } else {
      // Not the functional updater form — that needs react-router 6.4+
      // and this repo pins 6.3, where a function argument serializes
      // into a garbage query string.
      const sp = new URLSearchParams(location.search)
      sp.set(QUERY_PARAM, inputText)
      sp.delete(SEARCH_SCOPE_PARAM)
      setSearchParams(sp)
      if (onSuccess) {
        onSuccess()
      }
    }
    searchInputRef.current.blur()
  }

  // Summoned bars start focused: the user asked for the field, so
  // making them click it too is a wasted interaction.
  useEffect(() => {
    if (takeFocus) {
      searchInputRef.current?.focus()
    }
  }, [takeFocus])

  const twoButtonWidth = '120px'
  const isMobile = useIsMobile()
  // The container and paper are set to 100% width to fill the
  // container SearchBar shares with NavTreePanel.  This is an easier
  // way to have them share the same width, which is now set in the
  // parent container (CadView).
  return (
    <form
      onSubmit={onSubmit}
      style={{
        minWidth: fullWidth ? 0 : '10em',
        width: fullWidth ? '100%' : (isMobile ? `calc(100vw - ${twoButtonWidth})` : '25em'),
      }}
    >
      <Autocomplete
        freeSolo
        options={NO_SUGGESTIONS}
        // Never open: with no options nothing is drawn, but an Autocomplete
        // left to itself still counts as open once typed in, and its
        // Escape then closes that invisible popup and stops there, so a
        // host's Escape (the path dropdown's close, #2543) took two presses.
        open={false}
        value={inputText}
        onChange={(_, newValue) => setInputText(newValue || '')}
        onInputChange={(_, newInputValue) => setInputText(newInputValue || '')}
        clearIcon={<CloseIcon className='icon-share'/>}
        disableClearable={!isClearable}
        inputValue={inputText}
        renderInput={(params) => (
          <TextField
            {...params}
            inputRef={searchInputRef}
            size='small'
            error={!!error.length}
            placeholder={placeholder}
            variant='outlined'
            sx={{
              width: '100%',
            }}
            fullWidth
            onKeyDown={(event) => {
              if (event.key === 'Escape' && onCancel) {
                event.stopPropagation()
                onCancel()
              }
            }}
            // Blur dismisses a summoned bar, but only once focus has
            // actually settled elsewhere: checking on the next macrotask
            // tells "clicked away" from focus that leaves the input for a
            // tick and comes back. It was written for the suggestion
            // popup, whose portal'd options did that; the bar has none
            // since #2543 (NO_SUGGESTIONS), and the check stays as it was.
            onBlur={() => {
              if (!onCancel) {
                return
              }
              setTimeout(() => {
                const input = searchInputRef.current
                if (input && document.activeElement !== input) {
                  onCancel()
                }
              }, BLUR_SETTLE_MS)
            }}
            data-testid='textfield-search-query'
          />
        )}
      />
    </form>
  )
})


export default SearchBar


// The bar suggests nothing as you type (the owner, #2543): it once offered
// a fixed list of German element names (Dach, Wand, …) on every model,
// which matched nothing in most. Suggestions drawn from the open model
// belong to search-320 (#1658) if they come back. Autocomplete stays, for
// its clear button, its freeSolo input handling and the blur rule above,
// held shut (`open={false}`).
const NO_SUGGESTIONS = []


// Long enough for focus that leaves the input for a tick to come back to
// it, short enough to feel immediate on click-away.
const BLUR_SETTLE_MS = 150


/** @type {string} */
export const QUERY_PARAM = SEARCH_QUERY_PARAM


/**
 * Return true for paths like
 *
 *   /share/v/p/index.ifc/1
 *   /share/v/p/index.ifc/1/2
 *   /share/v/p/index.ifc/1/2/...
 *
 * and false for:
 *
 *   /share/v/p/index.ifc
 *
 * @param {object} location React router location object.
 * @return {boolean}
 */
export function containsIfcPath(location) {
  return location.pathname.match(/.*\.ifc(?:\/[0-9])+(?:.*)/) !== null
}


/**
 * Returns true iff searchParams query is defined with a string value.
 *
 * @param {object} searchParams Object with a QUERY_PARAM(default='q') parameter
 * present and optional string value.
 * @return {boolean}
 */
export function validSearchQuery(searchParams) {
  const value = searchParams.get(QUERY_PARAM)
  return value !== null && value.length > 0
}


/**
 * Converts a path like:
 *
 *   /share/v/p/index.ifc/84/103?q=foo
 *
 * to:
 *
 *   /share/v/p/index.ifc?q=foo
 *
 * @param {object} location React router location object.
 * @param {string} fileExtension defaults to '.ifc' for now.
 * @return {string}
 */
export function stripIfcPathFromLocation(location, fileExtension = '.ifc') {
  const baseAndPathquery = location.pathname.split(fileExtension)
  const expectedPartsCount = 2
  if (baseAndPathquery.length === expectedPartsCount) {
    const base = baseAndPathquery[0]
    let newPath = base + fileExtension
    const pathAndQuery = baseAndPathquery[1].split('?')
    if (pathAndQuery.length === expectedPartsCount) {
      const query = pathAndQuery[1]
      newPath += `?${ query}`
    }
    return newPath
  }
  throw new Error('Expected URL of the form <base>/file.ifc<path>[?query]')
}
