/* eslint-disable no-magic-numbers */
// Dates, counts and sha lengths are fixture data.
import React from 'react'
import {act, fireEvent, render, screen, within} from '@testing-library/react'
import {mockedUseAuth0, mockedUserLoggedIn, mockedUserLoggedOut} from '../../__mocks__/authentication'
import {ThemeCtx} from '../../theme/Theme.fixture'
import VersionsList from './VersionsList'


const SHA_NEW = '9c41e07'.padEnd(40, '0')
const SHA_OLD = 'a41c2e7'.padEnd(40, '1')
const COMMITS = [
  {sha: SHA_NEW, authorName: 'Ana Kim', commitDate: '2026-12-01T10:00:00Z', commitMessage: 'Roof deck revised\n\nGauge 20.'},
  {sha: SHA_OLD, authorName: 'Marco Rossi', commitDate: '2026-11-01T10:00:00Z', commitMessage: 'Brace moved'},
]


/**
 * @param {object} props VersionsList's props beyond the defaults
 * @return {object} the render and its callbacks
 */
function renderList(props = {}) {
  const onSelect = jest.fn()
  const onLatest = jest.fn()
  render(
    <ThemeCtx>
      <VersionsList
        commits={COMMITS}
        currentRef='main'
        isLoading={false}
        hasError={false}
        onSelect={onSelect}
        onLatest={onLatest}
        {...props}
      />
    </ThemeCtx>)
  return {onSelect, onLatest}
}


describe('Versions/VersionsList', () => {
  beforeEach(() => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it('draws a row per commit: the title, who and when, the short sha; the current one checked', () => {
    const {onSelect} = renderList()
    // The host's header says "Versions"; the body does not say it again.
    expect(screen.getByTestId('VersionsList-Header')).toHaveTextContent('On main')
    expect(screen.queryByText('Versions')).toBeNull()
    const rows = screen.getAllByRole('menuitemradio')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveAttribute('aria-checked', 'true')
    expect(rows[1]).toHaveAttribute('aria-checked', 'false')
    expect(within(rows[0]).getByText('Roof deck revised')).toBeInTheDocument()
    expect(within(rows[0]).getByText(/^Latest\. Ana Kim, /)).toBeInTheDocument()
    expect(within(rows[0]).getByText('9c41e07')).toBeInTheDocument()
    // The sha is data: monospace, kept off the message line.
    expect(within(rows[0]).getByTestId('VersionsList-Sha')).toHaveStyle({fontFamily: 'monospace'})
    expect(within(rows[0]).getByTestId('VersionsList-Message')).not.toContainElement(within(rows[0]).getByTestId('VersionsList-Sha'))
    // A long message is cut at two lines (the E2E reads the computed clamp,
    // which jsdom doesn't); the whole text is the row's tooltip, above.
    expect(within(rows[0]).getByTestId('VersionsList-Message')).toHaveStyle({overflow: 'hidden'})
    expect(within(rows[0]).getByTestId('VersionsList-Check')).toBeInTheDocument()
    expect(within(rows[1]).queryByTestId('VersionsList-Check')).toBeNull()
    expect(within(rows[1]).getByText(/^Marco Rossi, /)).toBeInTheDocument()
    expect(rows[0]).toHaveAttribute('title', COMMITS[0].commitMessage)
    // On the newest version there is no way back to it.
    expect(screen.queryByTestId('VersionsList-Latest')).toBeNull()

    fireEvent.click(rows[1])
    expect(onSelect).toHaveBeenCalledWith(1)
  })

  it('on an older version, checks it and offers the way back to the latest', () => {
    const {onLatest} = renderList({currentRef: SHA_OLD})
    expect(screen.getByTestId('VersionsList-Header')).toHaveTextContent('a41c2e7')
    const rows = screen.getAllByRole('menuitemradio')
    expect(rows[1]).toHaveAttribute('aria-checked', 'true')
    expect(rows[0]).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(screen.getByTestId('VersionsList-Latest'))
    expect(onLatest).toHaveBeenCalled()
  })

  it('says it is loading, then that a signed-in copy has no saved versions', () => {
    jest.useFakeTimers()
    renderList({commits: []})
    expect(screen.getByTestId('VersionsList-Status')).toHaveTextContent('Loading versions…')
    expect(screen.queryByRole('menuitemradio')).toBeNull()
    act(() => {
      jest.advanceTimersByTime(4000)
    })
    expect(screen.getByTestId('VersionsList-Status')).toHaveTextContent('This copy has no saved versions yet.')
  })

  it('asks a signed-out reader to sign in when no commits come', () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedOut)
    jest.useFakeTimers()
    renderList({commits: []})
    act(() => {
      jest.advanceTimersByTime(4000)
    })
    expect(screen.getByTestId('VersionsList-Status')).toHaveTextContent('Sign in to see this model\'s versions.')
  })

  it('says what failed and what to do, without the error itself', () => {
    renderList({commits: [], hasError: true})
    const status = screen.getByTestId('VersionsList-Status')
    expect(status).toHaveTextContent('Could not load versions. Check your connection and reopen Versions to try again.')
    expect(status).not.toHaveTextContent(/error/i)
  })
})
