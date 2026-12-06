/* eslint-disable no-magic-numbers */
import React from 'react'
import {act, cleanup, fireEvent, render, within} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import {PANEL_COLUMN_RIGHT, SHEET_FULL} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import PanelHost from './PanelHost'
import PanelSheet from './PanelSheet'
import {PANEL_NOTES} from './panels'


// The host is under test, not Notes: the tenant's body is a stub that says
// it rendered.
jest.mock('../../Components/Notes/NotesPanel', () => ({
  __esModule: true, default: () => <div data-testid='MockNotesPanel'/>,
}))
const mockIsMobile = jest.fn(() => false)
jest.mock('../../Components/Hooks', () => ({
  ...jest.requireActual('../../Components/Hooks'),
  useIsMobile: () => mockIsMobile(),
}))


describe('PanelHost (desktop)', () => {
  let initial


  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    mockIsMobile.mockReturnValue(false)
    useStore.setState({isNotesEnabled: true})
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
  })


  /** @return {object} the render, with Notes opened floating */
  function renderWithNotesOpen() {
    const result = render(<ShareMock><PanelHost/></ShareMock>)
    act(() => useStore.getState().openPanel(PANEL_NOTES))
    return result
  }


  it('draws nothing while no panel is open', () => {
    const {getByTestId, queryByRole} = render(<ShareMock><PanelHost/></ShareMock>)
    expect(getByTestId('PanelHost')).toBeInTheDocument()
    expect(queryByRole('region')).toBeNull()
  })

  it('draws an open panel floating, titled, with Pin and Close, and its body', () => {
    const {getByRole} = renderWithNotesOpen()
    const panel = getByRole('region', {name: 'Notes'})
    expect(panel).toHaveAttribute('data-pinned', 'false')
    expect(within(panel).getByRole('heading', {name: 'Notes'})).toBeInTheDocument()
    expect(within(panel).getByRole('button', {name: 'Pin Notes'})).toBeInTheDocument()
    expect(within(panel).getByRole('button', {name: 'Close Notes'})).toBeInTheDocument()
    expect(within(panel).queryByRole('button', {name: 'Unpin Notes'})).toBeNull()
    expect(within(panel).getByTestId('MockNotesPanel')).toBeInTheDocument()
  })

  it('pins into the column with Minimize and Unpin; minimized it is only its header', () => {
    const {getByRole} = renderWithNotesOpen()
    fireEvent.click(getByRole('button', {name: 'Pin Notes'}))
    const panel = getByRole('region', {name: 'Notes'})
    expect(panel).toHaveAttribute('data-pinned', 'true')
    expect(useStore.getState().pinnedPanels).toEqual([PANEL_NOTES])
    expect(within(panel).getByRole('button', {name: 'Unpin Notes'})).toHaveAttribute('aria-pressed', 'true')
    expect(within(panel).queryByRole('button', {name: 'Close Notes'})).toBeNull()

    fireEvent.click(within(panel).getByRole('button', {name: 'Minimize Notes'}))
    expect(within(panel).queryByTestId('MockNotesPanel')).toBeNull()
    expect(within(panel).getByRole('heading', {name: 'Notes'})).toBeInTheDocument()

    fireEvent.click(within(panel).getByRole('button', {name: 'Restore Notes'}))
    expect(within(panel).getByTestId('MockNotesPanel')).toBeInTheDocument()

    fireEvent.click(within(panel).getByRole('button', {name: 'Unpin Notes'}))
    expect(getByRole('region', {name: 'Notes'})).toHaveAttribute('data-pinned', 'false')
    expect(useStore.getState().pinnedPanels).toEqual([])
  })

  it('stacks pinned panels before floating ones', () => {
    const {getAllByRole} = renderWithNotesOpen()
    // A second tenant isn't registered yet, so check the order the host
    // derives from the store with Notes pinned and an unknown id open: the
    // unknown id draws nothing rather than failing.
    act(() => {
      useStore.getState().openPanel('unregistered')
      useStore.getState().pinPanel(PANEL_NOTES)
    })
    const regions = getAllByRole('region')
    expect(regions).toHaveLength(1)
    expect(regions[0]).toHaveAttribute('data-pinned', 'true')
  })

  it('closes from its header', () => {
    const {getByRole, queryByRole} = renderWithNotesOpen()
    fireEvent.click(getByRole('button', {name: 'Close Notes'}))
    expect(useStore.getState().openPanels).toEqual([])
    expect(queryByRole('region', {name: 'Notes'})).toBeNull()
  })

  it('resizes by Left and Right in 16px steps, clamped, and draws the new width', () => {
    const {getByRole} = renderWithNotesOpen()
    const handle = getByRole('button', {name: 'Resize Notes'})
    const start = useStore.getState().panelWidths[PANEL_COLUMN_RIGHT]
    fireEvent.keyDown(handle, {key: 'ArrowLeft'})
    expect(useStore.getState().panelWidths[PANEL_COLUMN_RIGHT]).toBe(start + 16)
    fireEvent.keyDown(handle, {key: 'ArrowRight'})
    fireEvent.keyDown(handle, {key: 'ArrowRight'})
    expect(useStore.getState().panelWidths[PANEL_COLUMN_RIGHT]).toBe(start - 16)
    expect(getComputedStyle(getByRole('region', {name: 'Notes'})).width).toBe(`${start - 16}px`)
    // Other keys are left alone.
    fireEvent.keyDown(handle, {key: 'ArrowUp'})
    expect(useStore.getState().panelWidths[PANEL_COLUMN_RIGHT]).toBe(start - 16)
    for (let i = 0; i < 40; i++) {
      fireEvent.keyDown(handle, {key: 'ArrowLeft'})
    }
    expect(useStore.getState().panelWidths[PANEL_COLUMN_RIGHT]).toBe(560)
  })

  it('does not draw a panel whose tenant is disabled, as the old drawers gate Notes', () => {
    useStore.setState({isNotesEnabled: false})
    const {queryByRole} = renderWithNotesOpen()
    expect(useStore.getState().openPanels).toEqual([PANEL_NOTES])
    expect(queryByRole('region', {name: 'Notes'})).toBeNull()
  })

  it('takes the pointer on its panels only', () => {
    const {getByTestId, getByRole} = renderWithNotesOpen()
    expect(getComputedStyle(getByTestId('PanelHost')).pointerEvents).toBe('none')
    expect(getComputedStyle(getByRole('region', {name: 'Notes'})).pointerEvents).toBe('auto')
  })
})


describe('PanelSheet (phone)', () => {
  let initial


  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    mockIsMobile.mockReturnValue(true)
    useStore.setState({isNotesEnabled: true})
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
  })


  it('draws nothing while no panel is open', () => {
    const {queryByTestId} = render(<ShareMock><PanelSheet/></ShareMock>)
    expect(queryByTestId('PanelSheet')).toBeNull()
  })

  it('shows the open panel as a titled half-height sheet, goes full, and closes', () => {
    const {getByRole, getByTestId, queryByTestId} = render(<ShareMock><PanelSheet/></ShareMock>)
    act(() => useStore.getState().openPanel(PANEL_NOTES, true))
    const sheet = getByRole('region', {name: 'Notes'})
    expect(sheet).toBe(getByTestId('PanelSheet'))
    expect(within(sheet).getByRole('heading', {name: 'Notes'})).toBeInTheDocument()
    expect(within(sheet).getByTestId('MockNotesPanel')).toBeInTheDocument()
    expect(getComputedStyle(sheet).height).toBe('46%')
    // No pinning on a phone.
    expect(within(sheet).queryByRole('button', {name: 'Pin Notes'})).toBeNull()

    fireEvent.click(within(sheet).getByRole('button', {name: 'Full height'}))
    expect(useStore.getState().sheetHeight).toBe(SHEET_FULL)
    expect(getComputedStyle(sheet).height).toBe('100%')
    expect(within(sheet).getByRole('button', {name: 'Half height'})).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(within(sheet).getByRole('button', {name: 'Close Notes'}))
    expect(useStore.getState().openPanels).toEqual([])
    expect(queryByTestId('PanelSheet')).toBeNull()
  })

  // The handle's drag reads clientY off pointer events, which jsdom's
  // events don't carry; PanelHost.spec.ts drags it in a real browser.

  it('shows the newest open panel when a desktop with several becomes a phone', () => {
    const {getByTestId} = render(<ShareMock><PanelSheet/></ShareMock>)
    act(() => {
      useStore.getState().openPanel('unregistered')
      useStore.getState().openPanel(PANEL_NOTES)
    })
    expect(getByTestId('PanelSheet')).toHaveAttribute('data-panel', PANEL_NOTES)
  })
})
