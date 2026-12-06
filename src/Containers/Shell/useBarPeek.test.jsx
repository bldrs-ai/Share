import React, {useState} from 'react'
import {act, cleanup, render, screen} from '@testing-library/react'
import useStore from '../../store/useStore'
import {BAR_BOTTOM, BAR_TOP} from './presentModeState'
import useBarPeek, {isInEdgeZone} from './useBarPeek'
import {PEEK_EDGE_ZONE, PEEK_LEAVE_DELAY_MS} from './shellLayout'


// jsdom lays nothing out, so main's box and the bars' offsets are given.
const MAIN = {top: 0, bottom: 800, left: 0, right: 1200}
const TOP_BAR_HEIGHT = 40
const BOTTOM_BAR_HEIGHT = 36
const MIDDLE = {x: 600, y: 400}


/**
 * @param {HTMLElement} el
 * @param {object} box offsets
 */
function setOffsets(el, {top, height}) {
  Object.defineProperty(el, 'offsetTop', {configurable: true, value: top})
  Object.defineProperty(el, 'offsetHeight', {configurable: true, value: height})
  Object.defineProperty(el, 'offsetLeft', {configurable: true, value: 0})
  Object.defineProperty(el, 'offsetWidth', {configurable: true, value: MAIN.right})
}


/**
 * A main area with the two bars as the shell marks them, the top bar with
 * an input in it.
 *
 * @return {object}
 */
function Harness() {
  const [main, setMain] = useState(null)
  useBarPeek(main, true)
  const mainRef = (el) => {
    if (el) {
      el.getBoundingClientRect = () => MAIN
    }
    setMain(el)
  }
  return (
    <div ref={mainRef} data-testid='main'>
      <header
        data-shell-bar='top'
        ref={(el) => el && setOffsets(el, {top: 0, height: TOP_BAR_HEIGHT})}
      >
        <input aria-label='in the top bar'/>
      </header>
      <canvas data-testid='canvas'/>
      <footer
        data-shell-bar='bottom'
        ref={(el) => el && setOffsets(el, {top: MAIN.bottom - BOTTOM_BAR_HEIGHT, height: BOTTOM_BAR_HEIGHT})}
      />
    </div>
  )
}


/**
 * @param {object} point
 * @param {Element} [target]
 * @param {number} [buttons] the buttons held down, as PointerEvent#buttons
 */
function moveTo({x, y}, target = window, buttons = 0) {
  act(() => {
    const event = new Event('pointermove', {bubbles: true})
    event.clientX = x
    event.clientY = y
    event.buttons = buttons
    target.dispatchEvent(event)
  })
}


/** @param {number} ms */
function wait(ms) {
  act(() => jest.advanceTimersByTime(ms))
}


/** @return {object} peekBars */
function peeks() {
  return useStore.getState().peekBars
}


describe('isInEdgeZone', () => {
  it('is the band PEEK_EDGE_ZONE deep at main\'s top and bottom, across main only', () => {
    expect(isInEdgeZone(MAIN, {x: 10, y: 0}, BAR_TOP)).toBe(true)
    expect(isInEdgeZone(MAIN, {x: 10, y: PEEK_EDGE_ZONE}, BAR_TOP)).toBe(true)
    expect(isInEdgeZone(MAIN, {x: 10, y: PEEK_EDGE_ZONE + 1}, BAR_TOP)).toBe(false)
    expect(isInEdgeZone(MAIN, {x: 10, y: MAIN.bottom - PEEK_EDGE_ZONE}, BAR_BOTTOM)).toBe(true)
    expect(isInEdgeZone(MAIN, {x: 10, y: MAIN.bottom - PEEK_EDGE_ZONE - 1}, BAR_BOTTOM)).toBe(false)
    expect(isInEdgeZone(MAIN, {x: 10, y: 0}, BAR_BOTTOM)).toBe(false)
    // Left of main (over the Sessions drawer, say) is not main's edge.
    expect(isInEdgeZone({...MAIN, left: 264}, {x: 100, y: 0}, BAR_TOP)).toBe(false)
  })
})


describe('useBarPeek', () => {
  let initial


  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    jest.useFakeTimers()
    useStore.getState().setIsPresentMode(true)
  })

  afterEach(() => {
    cleanup()
    jest.useRealTimers()
    useStore.setState(initial, true)
  })


  it('peeks nothing outside Present mode', () => {
    act(() => useStore.getState().setIsPresentMode(false))
    render(<Harness/>)
    moveTo({x: 10, y: 5})
    moveTo({x: 10, y: MAIN.bottom - 5})
    expect(peeks()).toEqual({top: false, bottom: false})
  })

  it('peeks the bar whose edge zone the pointer enters, and only that one', () => {
    render(<Harness/>)
    moveTo(MIDDLE)
    expect(peeks()).toEqual({top: false, bottom: false})
    moveTo({x: 10, y: MAIN.bottom - 5})
    expect(peeks()).toEqual({top: false, bottom: true})
    moveTo({x: 10, y: 5})
    expect(peeks().top).toBe(true)
  })

  // An orbit or a cut-plane drag that sweeps into the zone isn't a reach
  // for the bar; a peek already held survives a drag in its zone.
  it('peeks nothing for a drag that enters the zone, but keeps a peek a drag moves in', () => {
    render(<Harness/>)
    const PRIMARY = 1
    moveTo({x: MIDDLE.x, y: MAIN.bottom - 5}, window, PRIMARY)
    expect(useStore.getState().peekBars.bottom).toBe(false)
    moveTo({x: MIDDLE.x, y: 5}, window, PRIMARY)
    expect(useStore.getState().peekBars.top).toBe(false)
    moveTo({x: MIDDLE.x, y: MAIN.bottom - 5})
    expect(useStore.getState().peekBars.bottom).toBe(true)
    moveTo({x: MIDDLE.x, y: MAIN.bottom - 2}, window, PRIMARY)
    wait(PEEK_LEAVE_DELAY_MS * 3)
    expect(useStore.getState().peekBars.bottom).toBe(true)
  })

  it('ends a peek PEEK_LEAVE_DELAY_MS after the pointer leaves, not before', () => {
    render(<Harness/>)
    moveTo({x: 10, y: MAIN.bottom - 5})
    moveTo(MIDDLE, screen.getByTestId('canvas'))
    wait(PEEK_LEAVE_DELAY_MS - 1)
    expect(peeks().bottom).toBe(true)
    wait(1)
    expect(peeks().bottom).toBe(false)
  })

  it('keeps a peek whose pointer comes back within the delay', () => {
    render(<Harness/>)
    moveTo({x: 10, y: MAIN.bottom - 5})
    moveTo(MIDDLE)
    wait(PEEK_LEAVE_DELAY_MS / 2)
    moveTo({x: 10, y: MAIN.bottom - 5})
    wait(PEEK_LEAVE_DELAY_MS * 2)
    expect(peeks().bottom).toBe(true)
  })

  // The delay counts from the release: a leave set while the pointer was
  // still on the bar is not the one that ends the peek.
  it('counts the delay from when the pointer leaves the bar, not from its last move on it', () => {
    render(<Harness/>)
    moveTo({x: 10, y: 5})
    moveTo({x: 900, y: TOP_BAR_HEIGHT - 2}, screen.getByTestId('canvas'))
    wait(PEEK_LEAVE_DELAY_MS / 2)
    moveTo(MIDDLE, screen.getByTestId('canvas'))
    wait(PEEK_LEAVE_DELAY_MS - 1)
    expect(peeks().top).toBe(true)
    wait(1)
    expect(peeks().top).toBe(false)
  })

  // The bar's row is pointer-events: none, so over it the target is the
  // canvas; its box is what counts.
  it('holds while the pointer is on the bar, past its edge zone', () => {
    render(<Harness/>)
    moveTo({x: 10, y: 5})
    moveTo({x: 900, y: TOP_BAR_HEIGHT - 2}, screen.getByTestId('canvas'))
    wait(PEEK_LEAVE_DELAY_MS * 3)
    expect(peeks().top).toBe(true)
    moveTo(MIDDLE, screen.getByTestId('canvas'))
    wait(PEEK_LEAVE_DELAY_MS)
    expect(peeks().top).toBe(false)
  })

  it('holds while the pointer is on something hanging from the bar, and only from that bar', () => {
    render(<Harness/>)
    const card = document.createElement('section')
    card.setAttribute('data-shell-bar-hang', 'bottom')
    const row = document.createElement('div')
    card.appendChild(row)
    document.body.appendChild(card)
    try {
      moveTo({x: 10, y: MAIN.bottom - 5})
      moveTo({x: 10, y: 5})
      moveTo(MIDDLE, row)
      wait(PEEK_LEAVE_DELAY_MS * 3)
      expect(peeks()).toEqual({top: false, bottom: true})
    } finally {
      card.remove()
    }
  })

  it('holds while a dropdown hanging from the bar is open, with the pointer anywhere', () => {
    render(<Harness/>)
    const menu = document.createElement('div')
    menu.setAttribute('data-shell-bar-menu', 'bottom')
    document.body.appendChild(menu)
    moveTo({x: 10, y: MAIN.bottom - 5})
    moveTo(MIDDLE, screen.getByTestId('canvas'))
    wait(PEEK_LEAVE_DELAY_MS * 3)
    expect(peeks().bottom).toBe(true)
    // Closed: the delay that is already waiting ends it.
    menu.remove()
    wait(PEEK_LEAVE_DELAY_MS)
    expect(peeks().bottom).toBe(false)
  })

  it('holds while an input in the bar has focus', () => {
    render(<Harness/>)
    moveTo({x: 10, y: 5})
    const input = screen.getByRole('textbox', {name: 'in the top bar'})
    act(() => input.focus())
    moveTo(MIDDLE, screen.getByTestId('canvas'))
    wait(PEEK_LEAVE_DELAY_MS * 3)
    expect(peeks().top).toBe(true)
    act(() => input.blur())
    wait(PEEK_LEAVE_DELAY_MS)
    expect(peeks().top).toBe(false)
  })

  it('stops listening when Present mode ends', () => {
    render(<Harness/>)
    act(() => useStore.getState().setIsPresentMode(false))
    const spy = jest.spyOn(useStore.getState(), 'setPeekBar')
    moveTo({x: 10, y: 5})
    expect(spy).not.toHaveBeenCalled()
  })
})
