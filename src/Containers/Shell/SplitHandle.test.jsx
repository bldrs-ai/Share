/* eslint-disable no-magic-numbers */
import React from 'react'
import {cleanup, fireEvent, render, screen} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import {PANEL_COLUMN_LEFT} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import SplitHandle from './SplitHandle'
import {PANEL_SPLIT_MIN_HEIGHT, RESIZE_STEP} from './shellLayout'


describe('Shell/SplitHandle (Follow-up W, #2552)', () => {
  let initial


  beforeAll(() => {
    initial = useStore.getState()
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
  })


  /**
   * @param {number} value The upper panel's height
   * @return {HTMLElement} a handle drawn at `value` in a 600px column
   */
  function renderHandle(value) {
    render(
      <ShareMock>
        <SplitHandle column={PANEL_COLUMN_LEFT} value={value} columnHeight={600} label='Resize Model tree and bld'/>
      </ShareMock>,
    )
    return screen.getByRole('separator', {name: 'Resize Model tree and bld'})
  }


  it('is a horizontal separator that reports the upper panel\'s height and its limits', () => {
    const handle = renderHandle(300)
    expect(handle).toHaveAttribute('aria-orientation', 'horizontal')
    expect(handle).toHaveAttribute('aria-valuenow', '300')
    expect(handle).toHaveAttribute('aria-valuemin', String(PANEL_SPLIT_MIN_HEIGHT))
    expect(handle).toHaveAttribute('aria-valuemax', String(600 - PANEL_SPLIT_MIN_HEIGHT))
    expect(handle).toHaveAttribute('tabindex', '0')
  })

  it('moves the border by the width handle\'s step on Up and Down, and leaves other keys alone', () => {
    const handle = renderHandle(300)
    fireEvent.keyDown(handle, {key: 'ArrowDown'})
    expect(useStore.getState().panelSplits[PANEL_COLUMN_LEFT]).toBe(300 + RESIZE_STEP)
    fireEvent.keyDown(handle, {key: 'ArrowUp'})
    expect(useStore.getState().panelSplits[PANEL_COLUMN_LEFT]).toBe(300 - RESIZE_STEP)
    useStore.getState().setPanelSplit(PANEL_COLUMN_LEFT, 1)
    fireEvent.keyDown(handle, {key: 'ArrowLeft'})
    expect(useStore.getState().panelSplits[PANEL_COLUMN_LEFT]).toBe(1)
  })

  it('stops a step at each panel\'s least', () => {
    const handle = renderHandle(PANEL_SPLIT_MIN_HEIGHT)
    fireEvent.keyDown(handle, {key: 'ArrowUp'})
    expect(useStore.getState().panelSplits[PANEL_COLUMN_LEFT]).toBe(PANEL_SPLIT_MIN_HEIGHT)
  })

  // jsdom's pointer events carry no `button` or coordinates, so the drag
  // itself is the E2E's (PinnedPanels.spec.ts); here only that a press by
  // another button starts none.
  it('starts no drag on a press by another button', () => {
    const handle = renderHandle(300)
    fireEvent.pointerDown(handle, {button: 2, clientY: 100, pointerId: 1})
    fireEvent.pointerMove(handle, {clientY: 140, pointerId: 1})
    expect(useStore.getState().panelSplits[PANEL_COLUMN_LEFT]).toBeUndefined()
  })
})
