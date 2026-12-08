import React from 'react'
import {MemoryRouter, useLocation} from 'react-router'
import {fireEvent, render, screen} from '@testing-library/react'
// import ShareMock from '../../ShareMock'
import {RouteThemeCtx} from '../../Share.fixture'
import {ThemeCtx} from '../../theme/Theme.fixture'
import SearchBar, {
  containsIfcPath,
  stripIfcPathFromLocation,
  validSearchQuery,
} from './SearchBar'


describe( 'SearchBar', () => {
  it('containsIfcPath', () => {
    const testPairs = {
      '/share/v/p/index.ifc': false,
      '/share/v/p/index.ifc/1': true,
      '/share/v/p/index.ifc/1/2': true,
      '/share/v/p/index.ifc/1/2/3': true,
      '/share/v/p/index.ifc?q=': false,
      '/share/v/p/index.ifc?q=asdf': false,
      '/share/v/p/index.ifc?q=/1': false,
      '/share/v/p/index.ifc?q=1/2': false,
      '/share/v/p/index.ifc/1?q=': true,
      '/share/v/p/index.ifc/1/2?q=': true,
      '/share/v/p/index.ifc/1/2/3?q=': true,
    }
    for (const path in testPairs) {
      if (Object.prototype.hasOwnProperty.call(testPairs, path)) {
        expect(containsIfcPath({pathname: path})).toEqual(testPairs[path])
      }
    }
  })

  it('validSearchQuery', () => {
    const testPairs = {
      '?q=': false,
      '?q=asdf': true,
      '?q=/1': true,
      '?q=1/2': true,
    }
    for (const paramStr in testPairs) {
      if (Object.prototype.hasOwnProperty.call(testPairs, paramStr)) {
        const isValid = testPairs[paramStr]
        expect(validSearchQuery(new URLSearchParams(paramStr))).toEqual(isValid)
      }
    }
  })

  it('stripIfcPathFromLocation', () => {
    expect(stripIfcPathFromLocation({
      pathname: '/share/v/p/index.ifc',
    })).toBe('/share/v/p/index.ifc')
    expect(stripIfcPathFromLocation({
      pathname: '/share/v/p/index.ifc?q=foo',
    })).toBe('/share/v/p/index.ifc?q=foo')
    expect(stripIfcPathFromLocation({
      pathname: '/share/v/p/index.ifc/84/103',
    })).toBe('/share/v/p/index.ifc')
    expect(stripIfcPathFromLocation({
      pathname: '/share/v/p/index.ifc/84/103?q=foo',
    })).toBe('/share/v/p/index.ifc?q=foo')
  })

  it('SeachBar', () => {
    render(<SearchBar onClickMenuCb={() => {}} isOpen={true} placeholder='Search'/>, {wrapper: RouteThemeCtx})
    expect(screen.getByPlaceholderText('Search')).toBeInTheDocument()
  })

  // #2543: the bar suggests nothing. It once offered a fixed list of
  // German element names on every model. Break-it: put an options list
  // back (or drop `open={false}`) and the popup or its options show.
  it('opens no suggestions on focus, on typing or on ArrowDown', () => {
    render(<SearchBar placeholder='Search'/>, {wrapper: RouteThemeCtx})
    const input = screen.getByPlaceholderText('Search')
    fireEvent.focus(input)
    fireEvent.mouseDown(input)
    expect(screen.queryByRole('listbox')).toBeNull()
    for (const text of ['D', 'Wa', 'Te']) {
      fireEvent.change(input, {target: {value: text}})
      expect(input).toHaveValue(text)
      expect(screen.queryByRole('listbox')).toBeNull()
      expect(screen.queryAllByRole('option')).toHaveLength(0)
    }
    fireEvent.keyDown(input, {key: 'ArrowDown'})
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(document.querySelector('.MuiAutocomplete-popper')).toBeNull()
    expect(input).toHaveAttribute('aria-expanded', 'false')
  })

  // #2543: with nothing to close first, the first Escape reaches the host.
  // Autocomplete counts itself open once typed in, options or none, and
  // swallowed that Escape. Break-it: drop `open={false}`.
  it('hands the first Escape after typing to the host', () => {
    const onHostEscape = jest.fn()
    // On the body, past React's root (the render's container), where a
    // stopped event no longer arrives.
    const listener = (event) => event.key === 'Escape' && onHostEscape()
    document.body.addEventListener('keydown', listener)
    try {
      render(<SearchBar placeholder='Search'/>, {wrapper: RouteThemeCtx})
      const input = screen.getByPlaceholderText('Search')
      fireEvent.change(input, {target: {value: 'Wa'}})
      fireEvent.keyDown(input, {key: 'Escape'})
      expect(onHostEscape).toHaveBeenCalledTimes(1)
    } finally {
      document.body.removeEventListener('keydown', listener)
    }
  })

  // #2519: Enter in the new shell's element scope writes the element as the
  // query's scope; every other search writes none and drops a stale one.
  describe('a search\'s scope', () => {
    /**
     * @param {string} entry The URL the bar starts on
     * @param {object} props SearchBar's
     * @return {object} `{at}`: the router's location after each change
     */
    function renderAt(entry, props = {}) {
      const seen = {at: null}
      /** @return {null} */
      function Probe() {
        seen.at = useLocation()
        return null
      }
      render(
        <MemoryRouter initialEntries={[entry]}>
          <ThemeCtx>
            <SearchBar placeholder='Search' {...props}/>
            <Probe/>
          </ThemeCtx>
        </MemoryRouter>)
      return seen
    }

    /** @param {string} text Typed, then Enter */
    function submit(text) {
      const input = screen.getByPlaceholderText('Search')
      fireEvent.change(input, {target: {value: text}})
      fireEvent.submit(input.closest('form'))
    }

    // Break-it: drop `sp.set(SEARCH_SCOPE_PARAM, …)` and the link selects
    // the whole model's matches.
    it('writes the scope and drops the element path, an IFC one', () => {
      // No other query term or hash here: the bar's mount effect rewrites
      // them from the window's location, which a MemoryRouter doesn't move
      // (the path specs check a real one keeps them).
      const seen = renderAt('/share/v/p/index.ifc/89/112/139/154', {scopeKey: '154'})
      submit('together')
      expect(seen.at.pathname).toBe('/share/v/p/index.ifc')
      const sp = new URLSearchParams(seen.at.search)
      expect([sp.get('q'), sp.get('in')]).toEqual(['together', '154'])
    })

    // Break-it: strip only an IFC path (containsIfcPath), and a STEP link's
    // element path is selected after the search on a cold load, over it.
    it('drops a STEP element path too', () => {
      const seen = renderAt('/share/v/p/as1.stp/1/10/20', {scopeKey: 'o:10/20'})
      submit('nut')
      expect(seen.at.pathname).toBe('/share/v/p/as1.stp')
      expect(new URLSearchParams(seen.at.search).get('in')).toBe('o:10/20')
    })

    // Break-it: drop either `sp.delete(SEARCH_SCOPE_PARAM)`.
    it.each([
      ['on an element path', '/share/v/p/index.ifc/89/112?q=wall&in=154', '/share/v/p/index.ifc'],
      ['on the model', '/share/v/p/index.ifc?q=wall&in=154', '/share/v/p/index.ifc'],
    ])('without a scope, searches the whole model and drops a scope left from before, %s', (_, entry, pathname) => {
      const seen = renderAt(entry)
      submit('together')
      expect(seen.at.pathname).toBe(pathname)
      const sp = new URLSearchParams(seen.at.search)
      expect([sp.get('q'), sp.has('in')]).toEqual(['together', false])
    })

    it('leaves the URL as it was for an empty field in a scope', () => {
      const seen = renderAt('/share/v/p/as1.stp/1/10/20', {scopeKey: 'o:10/20'})
      submit('')
      expect(seen.at.pathname).toBe('/share/v/p/as1.stp/1/10/20')
      expect(new URLSearchParams(seen.at.search).has('in')).toBe(false)
    })
  })
})
