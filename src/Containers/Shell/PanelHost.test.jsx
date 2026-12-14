/* eslint-disable no-magic-numbers */
import React from 'react'
import {act, cleanup, fireEvent, render, within} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import {PANEL_COLUMN_RIGHT, SHEET_FULL} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import PanelHost from './PanelHost'
import PanelSheet from './PanelSheet'
import {floatReserve} from './panelSplit'
import {PANEL_NOTES} from './panels'
import {PANEL_SPLIT_MIN_HEIGHT} from './shellLayout'


// The host is under test, not Notes: the registry is three stubs. `notes`
// says it rendered; `draft` holds local state and counts its mounts, as a
// chat draft or a half-typed note will; `off` is registered but disabled.
const mockMounts = {draft: 0}
jest.mock('./panels', () => {
  const mockReact = require('react')
  /** @return {object} an input with local state, counting mounts */
  function DraftBody() {
    const [text, setText] = mockReact.useState('')
    mockReact.useEffect(() => {
      mockMounts.draft += 1
    }, [])
    return <input aria-label='Draft text' value={text} onChange={(e) => setText(e.target.value)}/>
  }
  const registry = {
    notes: {title: 'Notes', render: () => <div data-testid='MockNotesPanel'/>, isEnabled: (state) => state.isNotesEnabled},
    draft: {title: 'Draft', render: () => <DraftBody/>, isEnabled: () => true},
    off: {title: 'Off', render: () => <div data-testid='MockOff'/>, isEnabled: () => false},
    third: {title: 'Third', render: () => <div data-testid='MockThird'/>, isEnabled: () => true},
  }
  return {
    PANEL_NOTES: 'notes',
    PANELS: registry,
    isPanelOn: (state, id) => Boolean(registry[id]) && registry[id].isEnabled(state),
    isLeftColumnPanel: () => false,
  }
})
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
    expect(within(panel).getByTestId('MockNotesPanel')).not.toBeVisible()
    expect(within(panel).getByRole('heading', {name: 'Notes'})).toBeInTheDocument()

    fireEvent.click(within(panel).getByRole('button', {name: 'Restore Notes'}))
    expect(within(panel).getByTestId('MockNotesPanel')).toBeVisible()

    fireEvent.click(within(panel).getByRole('button', {name: 'Unpin Notes'}))
    expect(getByRole('region', {name: 'Notes'})).toHaveAttribute('data-pinned', 'false')
    expect(useStore.getState().pinnedPanels).toEqual([])
  })

  it('stacks pinned panels before floating ones, whatever the order they opened in', () => {
    const {getAllByRole} = render(<ShareMock><PanelHost/></ShareMock>)
    act(() => {
      useStore.getState().openPanel(PANEL_NOTES)
      useStore.getState().openPanel('draft')
      useStore.getState().openPanel('unregistered')
      useStore.getState().pinPanel('draft')
    })
    // Notes opened first but floats; Draft opened second and is pinned.
    const regions = getAllByRole('region')
    expect(regions.map((r) => r.getAttribute('aria-label'))).toEqual(['Draft', 'Notes'])
    expect(regions.map((r) => r.getAttribute('data-pinned'))).toEqual(['true', 'false'])
  })

  it('keeps a tenant mounted, with its local state, across pin, minimize, restore and unpin', () => {
    mockMounts.draft = 0
    const {getByRole, getByLabelText} = render(<ShareMock><PanelHost/></ShareMock>)
    act(() => useStore.getState().openPanel('draft'))
    fireEvent.change(getByLabelText('Draft text'), {target: {value: 'half-typed'}})
    const steps = ['Pin Draft', 'Minimize Draft', 'Restore Draft', 'Unpin Draft']
    for (const name of steps) {
      fireEvent.click(getByRole('button', {name}))
      expect(getByLabelText('Draft text')).toHaveValue('half-typed')
    }
    expect(mockMounts.draft).toBe(1)
  })

  it('keeps a tenant mounted when another panel opening reorders the stack', () => {
    mockMounts.draft = 0
    const {getByLabelText} = render(<ShareMock><PanelHost/></ShareMock>)
    act(() => useStore.getState().openPanel('draft'))
    fireEvent.change(getByLabelText('Draft text'), {target: {value: 'kept'}})
    act(() => {
      useStore.getState().openPanel(PANEL_NOTES)
      useStore.getState().pinPanel(PANEL_NOTES)
    })
    expect(getByLabelText('Draft text')).toHaveValue('kept')
    expect(mockMounts.draft).toBe(1)
  })

  // Follow-up X (#2552): two pinned panels share the column at a border
  // with a grab handle; one alone keeps its content's height.
  it('splits the column between two open pinned panels, the first over the rest', () => {
    useStore.setState({vh: 800})
    const {getByRole, queryByRole} = render(<ShareMock><PanelHost/></ShareMock>)
    act(() => {
      useStore.getState().openPanel(PANEL_NOTES)
      useStore.getState().pinPanel(PANEL_NOTES)
    })
    expect(queryByRole('separator', {name: /^Resize Notes and/})).toBeNull()
    act(() => {
      useStore.getState().openPanel('draft')
      useStore.getState().pinPanel('draft')
    })
    const handle = getByRole('separator', {name: 'Resize Notes and Draft'})
    // 800 less the bars (40 + 36), halved.
    expect(handle).toHaveAttribute('aria-valuenow', '362')
    expect(getComputedStyle(getByRole('region', {name: 'Notes'})).height).toBe('362px')
    expect(getByRole('region', {name: 'Notes'})).toContainElement(handle)
    fireEvent.keyDown(handle, {key: 'ArrowDown'})
    expect(useStore.getState().panelSplits[PANEL_COLUMN_RIGHT]).toBe(378)
    expect(getComputedStyle(getByRole('region', {name: 'Notes'})).height).toBe('378px')
    // A minimized panel is its header and takes no part.
    act(() => useStore.getState().toggleMinimized('draft'))
    expect(queryByRole('separator', {name: 'Resize Notes and Draft'})).toBeNull()
  })

  // Three pinned (Properties, Notes and Versions on a GitHub model): the
  // two under the border each need their least, so the border stops two
  // minimums short of the column's foot, in the drawn height and in the
  // limit the handle reports and steps to.
  it('keeps every panel under the border its least height', () => {
    useStore.setState({vh: 800})
    const {getByRole} = render(<ShareMock><PanelHost/></ShareMock>)
    act(() => {
      for (const id of [PANEL_NOTES, 'draft', 'third']) {
        useStore.getState().openPanel(id)
        useStore.getState().pinPanel(id)
      }
      // As far down as a drag could ask for.
      useStore.getState().setPanelSplit(PANEL_COLUMN_RIGHT, 10000)
    })
    const handle = getByRole('separator', {name: 'Resize Notes and Draft'})
    // 800 less the bars (40 + 36) is 724; less two panels' least.
    const max = 724 - (2 * PANEL_SPLIT_MIN_HEIGHT)
    expect(handle).toHaveAttribute('aria-valuemax', String(max))
    expect(handle).toHaveAttribute('aria-valuenow', String(max))
    expect(getComputedStyle(getByRole('region', {name: 'Notes'})).height).toBe(`${max}px`)
    fireEvent.keyDown(handle, {key: 'ArrowDown'})
    expect(useStore.getState().panelSplits[PANEL_COLUMN_RIGHT]).toBe(max)
  })

  // Two pinned and one floating (Properties and Notes pinned, Versions
  // floating): the floating panel is drawn under the column in the same
  // slot, so the border stops short of its least height and its margins
  // too, or it would be pushed under the bottom bar.
  it('leaves a floating panel under the split its least height and margins', () => {
    useStore.setState({vh: 800})
    const {getByRole} = render(<ShareMock><PanelHost/></ShareMock>)
    act(() => {
      for (const id of [PANEL_NOTES, 'draft']) {
        useStore.getState().openPanel(id)
        useStore.getState().pinPanel(id)
      }
      useStore.getState().openPanel('third')
      useStore.getState().setPanelSplit(PANEL_COLUMN_RIGHT, 10000)
    })
    expect(getByRole('region', {name: 'Third'})).toHaveAttribute('data-pinned', 'false')
    const handle = getByRole('separator', {name: 'Resize Notes and Draft'})
    // 724 between the bars, less Draft's least, less the floating panel's.
    const max = 724 - PANEL_SPLIT_MIN_HEIGHT - floatReserve(1)
    expect(handle).toHaveAttribute('aria-valuemax', String(max))
    expect(getComputedStyle(getByRole('region', {name: 'Notes'})).height).toBe(`${max}px`)
    // Closed, its room goes back to the split.
    act(() => useStore.getState().closePanel('third'))
    expect(handle).toHaveAttribute('aria-valuemax', String(724 - PANEL_SPLIT_MIN_HEIGHT))
  })

  // A short window: 400px leaves a 324px column, too short for three
  // panels' least (432). It is shared out evenly, and the lower panels'
  // own floor drops to that share, or they would overflow the column.
  it('shares a column too short for every panel, lower panels included', () => {
    useStore.setState({vh: 400})
    const {getByRole} = render(<ShareMock><PanelHost/></ShareMock>)
    act(() => {
      for (const id of [PANEL_NOTES, 'draft', 'third']) {
        useStore.getState().openPanel(id)
        useStore.getState().pinPanel(id)
      }
    })
    expect(getComputedStyle(getByRole('region', {name: 'Notes'})).height).toBe('108px')
    expect(getComputedStyle(getByRole('region', {name: 'Draft'})).minHeight).toBe('108px')
    expect(getComputedStyle(getByRole('region', {name: 'Third'})).minHeight).toBe('108px')
    // A tall window keeps the usual least.
    act(() => useStore.setState({vh: 800}))
    expect(getComputedStyle(getByRole('region', {name: 'Draft'})).minHeight).toBe(`${PANEL_SPLIT_MIN_HEIGHT}px`)
  })

  it('closes from its header', () => {
    const {getByRole, queryByRole} = renderWithNotesOpen()
    fireEvent.click(getByRole('button', {name: 'Close Notes'}))
    expect(useStore.getState().openPanels).toEqual([])
    expect(queryByRole('region', {name: 'Notes'})).toBeNull()
  })

  it('resizes by Left and Right in 16px steps, clamped, and draws the new width', () => {
    const {getByRole} = renderWithNotesOpen()
    const handle = getByRole('separator', {name: 'Resize Notes'})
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

  it('tells assistive tech the width and its bounds, and stays focusable', () => {
    const {getByRole} = renderWithNotesOpen()
    const handle = getByRole('separator', {name: 'Resize Notes'})
    expect(handle).toHaveAttribute('aria-orientation', 'vertical')
    expect(handle).toHaveAttribute('aria-valuenow', String(useStore.getState().panelWidths[PANEL_COLUMN_RIGHT]))
    expect(handle).toHaveAttribute('aria-valuemin', '180')
    expect(handle).toHaveAttribute('aria-valuemax', '560')
    expect(handle).toHaveAttribute('tabindex', '0')
    fireEvent.keyDown(handle, {key: 'ArrowLeft'})
    expect(handle).toHaveAttribute('aria-valuenow', String(useStore.getState().panelWidths[PANEL_COLUMN_RIGHT]))
  })

  it('starts a drag on the primary button only', () => {
    const {getByRole} = renderWithNotesOpen()
    const handle = getByRole('separator', {name: 'Resize Notes'})
    const start = useStore.getState().panelWidths[PANEL_COLUMN_RIGHT]
    // jsdom's pointer events carry no clientX, so the move is a number of
    // its own through the `button`/`clientX` init that fireEvent forwards.
    fireEvent.pointerDown(handle, {button: 2, clientX: 100, pointerId: 1})
    fireEvent.pointerMove(handle, {clientX: 60, pointerId: 1})
    expect(useStore.getState().panelWidths[PANEL_COLUMN_RIGHT]).toBe(start)
  })

  it('does not draw a panel whose tenant is disabled, as the old drawers gate Notes', () => {
    useStore.setState({isNotesEnabled: false})
    const {queryByRole} = renderWithNotesOpen()
    expect(useStore.getState().openPanels).toEqual([PANEL_NOTES])
    expect(queryByRole('region', {name: 'Notes'})).toBeNull()
  })

  // Follow-up AH (#2596): the floating panel's step on the Escape ladder.
  it('closes a floating panel on an Escape inside it, gives focus back to its opener, and stops the key', () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    act(() => opener.focus())
    const {getByRole, queryByRole} = renderWithNotesOpen()
    const panel = getByRole('region', {name: 'Notes'})
    act(() => within(panel).getByRole('button', {name: 'Pin Notes'}).focus())
    const onDocument = jest.fn()
    document.addEventListener('keydown', onDocument)
    fireEvent.keyDown(within(panel).getByRole('button', {name: 'Pin Notes'}), {key: 'Escape'})
    document.removeEventListener('keydown', onDocument)
    expect(useStore.getState().openPanels).toEqual([])
    expect(queryByRole('region', {name: 'Notes'})).toBeNull()
    expect(opener).toHaveFocus()
    // Present mode's step is on `document`: it never hears this Escape.
    expect(onDocument).not.toHaveBeenCalled()
    opener.remove()
  })

  it('leaves a pinned panel open on Escape', () => {
    const {getByRole} = renderWithNotesOpen()
    act(() => useStore.getState().pinPanel(PANEL_NOTES))
    const panel = getByRole('region', {name: 'Notes'})
    fireEvent.keyDown(within(panel).getByRole('button', {name: 'Unpin Notes'}), {key: 'Escape'})
    expect(useStore.getState().openPanels).toEqual([PANEL_NOTES])
  })

  it('gives focus back to the opener on the header\'s Close too', () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    act(() => opener.focus())
    const {getByRole} = renderWithNotesOpen()
    const close = within(getByRole('region', {name: 'Notes'})).getByRole('button', {name: 'Close Notes'})
    act(() => close.focus())
    fireEvent.click(close)
    expect(useStore.getState().openPanels).toEqual([])
    expect(opener).toHaveFocus()
    opener.remove()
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
  // events don't carry; PanelHost.spec.ts drags it in a real browser
  // (the phone test's handle step).

  // Follow-up AH (#2596).
  it('takes focus as it opens, and Escape inside closes it and gives focus back to its opener', () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    act(() => opener.focus())
    const {getByTestId, queryByTestId} = render(<ShareMock><PanelSheet/></ShareMock>)
    act(() => useStore.getState().openPanel(PANEL_NOTES, true))
    const sheet = getByTestId('PanelSheet')
    expect(sheet).toHaveFocus()
    const onDocument = jest.fn()
    document.addEventListener('keydown', onDocument)
    fireEvent.keyDown(sheet, {key: 'Escape'})
    document.removeEventListener('keydown', onDocument)
    expect(useStore.getState().openPanels).toEqual([])
    expect(queryByTestId('PanelSheet')).toBeNull()
    expect(opener).toHaveFocus()
    expect(onDocument).not.toHaveBeenCalled()
    opener.remove()
  })

  it('leaves a text field on the first Escape and closes on the next', () => {
    const {getByTestId, getByRole} = render(<ShareMock><PanelSheet/></ShareMock>)
    act(() => useStore.getState().openPanel('draft', true))
    const field = getByRole('textbox', {name: 'Draft text'})
    act(() => field.focus())
    fireEvent.keyDown(field, {key: 'Escape'})
    expect(useStore.getState().openPanels).toEqual(['draft'])
    expect(getByTestId('PanelSheet')).toHaveFocus()
    fireEvent.keyDown(getByTestId('PanelSheet'), {key: 'Escape'})
    expect(useStore.getState().openPanels).toEqual([])
  })

  it('leaves an Escape something inside already took', () => {
    const {getByTestId} = render(<ShareMock><PanelSheet/></ShareMock>)
    act(() => useStore.getState().openPanel(PANEL_NOTES, true))
    const inner = getByTestId('MockNotesPanel')
    inner.addEventListener('keydown', (event) => event.preventDefault())
    fireEvent.keyDown(inner, {key: 'Escape'})
    expect(useStore.getState().openPanels).toEqual([PANEL_NOTES])
  })

  it('shows the newest enabled panel, skipping a newer disabled one', () => {
    const {getByTestId} = render(<ShareMock><PanelSheet/></ShareMock>)
    act(() => {
      useStore.getState().openPanel(PANEL_NOTES)
      useStore.getState().openPanel('off')
    })
    expect(getByTestId('PanelSheet')).toHaveAttribute('data-panel', PANEL_NOTES)
  })

  it('shows the newest open panel when a desktop with several becomes a phone', () => {
    const {getByTestId} = render(<ShareMock><PanelSheet/></ShareMock>)
    act(() => {
      useStore.getState().openPanel('unregistered')
      useStore.getState().openPanel(PANEL_NOTES)
    })
    expect(getByTestId('PanelSheet')).toHaveAttribute('data-panel', PANEL_NOTES)
  })
})
