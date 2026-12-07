import React, {useState} from 'react'
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import BarDropdown from './BarDropdown'


/**
 * An anchor that toggles a BarDropdown on click, as every bar menu uses it.
 *
 * @property {Function} onClose Spied on, then closes it
 * @property {string} [keepOpenOn] BarDropdown's
 * @return {React.ReactElement}
 */
function Harness({onClose, keepOpenOn}) {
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
