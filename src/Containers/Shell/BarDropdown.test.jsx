import React, {useState} from 'react'
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import BarDropdown from './BarDropdown'


/**
 * An anchor that toggles a BarDropdown on click, as every bar menu uses it.
 *
 * @property {Function} onClose Spied on, then closes it
 * @property {string} [keepOpenOn] BarDropdown's
 * @property {boolean} [isRowShown] Draws a second button inside, which a
 *   rerender without it removes, as a tenant redrawing its content does
 * @property {boolean} [isExtraShown] Draws another child inside, so a
 *   rerender can change the content without touching the button
 * @return {React.ReactElement}
 */
function Harness({onClose, keepOpenOn, isRowShown = false, isExtraShown = false}) {
  const [anchorEl, setAnchorEl] = useState(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <button ref={setAnchorEl} onClick={() => setOpen(!open)}>Anchor</button>
      <button>Elsewhere</button>
      <button data-beside=''><span>Beside</span></button>
      <BarDropdown
        keepOpenOn={keepOpenOn}
        anchorEl={anchorEl}
        open={open}
        onClose={() => {
          onClose()
          setOpen(false)
        }}
        label='Things'
        id='things-dropdown'
      >
        <button>Inside</button>
        {isRowShown && <button>Row</button>}
        {isExtraShown && <span>Extra</span>}
      </BarDropdown>
    </>
  )
}


/**
 * Wait out ClickAwayListener's arming: it ignores outside events until a
 * tick after it mounts, so the click that opened the dropdown can't close it.
 */
async function armClickAway() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}


describe('BarDropdown', () => {
  afterEach(cleanup)


  it('opens on its anchor\'s click only, named, and takes focus inside', () => {
    render(<ShareMock><Harness onClose={jest.fn()}/></ShareMock>)
    const anchor = screen.getByRole('button', {name: 'Anchor'})
    fireEvent.mouseOver(anchor)
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(anchor)
    const dropdown = screen.getByRole('dialog', {name: 'Things'})
    expect(dropdown.contains(document.activeElement)).toBe(true)
    expect(dropdown).toHaveAttribute('id', 'things-dropdown')
  })

  it('closes on Escape inside it, and gives focus back to the anchor', () => {
    const onClose = jest.fn()
    render(<ShareMock><Harness onClose={onClose}/></ShareMock>)
    const anchor = screen.getByRole('button', {name: 'Anchor'})
    fireEvent.click(anchor)
    const inside = screen.getByRole('button', {name: 'Inside'})
    inside.focus()
    const escape = new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true})
    const onWindowKey = jest.fn()
    window.addEventListener('keydown', onWindowKey)
    try {
      act(() => {
        inside.dispatchEvent(escape)
      })
    } finally {
      window.removeEventListener('keydown', onWindowKey)
    }
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(anchor)
    // Taken by the dropdown: it doesn't go on to the page's own keys.
    expect(onWindowKey).not.toHaveBeenCalled()
  })

  it('takes focus back when the element holding it is removed, so Escape still closes it', async () => {
    const onClose = jest.fn()
    const {rerender} = render(<ShareMock><Harness onClose={onClose} isRowShown/></ShareMock>)
    const anchor = screen.getByRole('button', {name: 'Anchor'})
    fireEvent.click(anchor)
    const row = screen.getByRole('button', {name: 'Row'})
    act(() => row.focus())
    expect(document.activeElement).toBe(row)
    rerender(<ShareMock><Harness onClose={onClose}/></ShareMock>)
    // The observer is told of the removal in a microtask.
    await act(async () => {
      await Promise.resolve()
    })
    const dropdown = screen.getByRole('dialog', {name: 'Things'})
    expect(row.isConnected).toBe(false)
    expect(document.activeElement).toBe(dropdown)
    fireEvent.keyDown(document.activeElement, {key: 'Escape'})
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(anchor)
  })

  it('leaves focus that moved outside where it is when what held it inside is removed', async () => {
    const {rerender} = render(<ShareMock><Harness onClose={jest.fn()} isRowShown/></ShareMock>)
    fireEvent.click(screen.getByRole('button', {name: 'Anchor'}))
    act(() => screen.getByRole('button', {name: 'Row'}).focus())
    const elsewhere = screen.getByRole('button', {name: 'Elsewhere'})
    act(() => elsewhere.focus())
    rerender(<ShareMock><Harness onClose={jest.fn()}/></ShareMock>)
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByRole('button', {name: 'Row'})).toBeNull()
    expect(document.activeElement).toBe(elsewhere)
  })

  it('leaves focus the user took off an element that is still there, whatever else is redrawn', async () => {
    const {rerender} = render(<ShareMock><Harness onClose={jest.fn()} isRowShown isExtraShown/></ShareMock>)
    fireEvent.click(screen.getByRole('button', {name: 'Anchor'}))
    const row = screen.getByRole('button', {name: 'Row'})
    act(() => row.focus())
    act(() => row.blur())
    expect(document.activeElement).toBe(document.body)
    // Something else inside goes; the row that last held focus stays.
    rerender(<ShareMock><Harness onClose={jest.fn()} isRowShown/></ShareMock>)
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByText('Extra')).toBeNull()
    expect(row.isConnected).toBe(true)
    expect(document.activeElement).toBe(document.body)
  })

  it('leaves other keys alone', () => {
    const onClose = jest.fn()
    render(<ShareMock><Harness onClose={onClose}/></ShareMock>)
    fireEvent.click(screen.getByRole('button', {name: 'Anchor'}))
    fireEvent.keyDown(screen.getByRole('button', {name: 'Inside'}), {key: 'h'})
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('closes on a pointer down outside it', async () => {
    const onClose = jest.fn()
    render(<ShareMock><Harness onClose={onClose}/></ShareMock>)
    fireEvent.click(screen.getByRole('button', {name: 'Anchor'}))
    await armClickAway()
    fireEvent.pointerDown(screen.getByRole('button', {name: 'Inside'}))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.pointerDown(screen.getByRole('button', {name: 'Elsewhere'}))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('takes no pointer down inside a `keepOpenOn` match as a click-away', async () => {
    const onClose = jest.fn()
    render(<ShareMock><Harness onClose={onClose} keepOpenOn='[data-beside]'/></ShareMock>)
    fireEvent.click(screen.getByRole('button', {name: 'Anchor'}))
    await armClickAway()
    fireEvent.pointerDown(screen.getByText('Beside'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.pointerDown(screen.getByRole('button', {name: 'Elsewhere'}))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('leaves its anchor\'s pointer down to the anchor, whose click toggles it shut', async () => {
    const onClose = jest.fn()
    render(<ShareMock><Harness onClose={onClose}/></ShareMock>)
    const anchor = screen.getByRole('button', {name: 'Anchor'})
    fireEvent.click(anchor)
    await armClickAway()
    fireEvent.pointerDown(anchor)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(anchor)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
