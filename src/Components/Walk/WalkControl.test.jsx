import React from 'react'
import {act, fireEvent, render} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import WalkControl from './WalkControl'
import {doorIdsOf} from './WalkSession'


describe('Components/Walk/WalkControl', () => {
  afterEach(() => {
    act(() => {
      useStore.setState({walkController: null, walkMode: 'off', walkDoorHint: null, isModelReady: false})
    })
  })

  it('renders nothing without a walk controller', () => {
    const {queryByTestId} = render(<ShareMock><WalkControl/></ShareMock>)
    expect(queryByTestId('control-button-walk')).toBeNull()
  })

  it('starts placing when off, and leaves walk mode otherwise', () => {
    const walk = {mode: 'off', startPlacing: jest.fn(), exit: jest.fn()}
    act(() => {
      useStore.setState({walkController: walk, isModelReady: true})
    })
    const {getByTestId} = render(<ShareMock><WalkControl/></ShareMock>)
    const button = getByTestId('control-button-walk')
    expect(button.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(button)
    expect(walk.startPlacing).toHaveBeenCalledTimes(1)
    walk.mode = 'walking'
    act(() => {
      useStore.setState({walkMode: 'walking'})
    })
    expect(button.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(button)
    expect(walk.exit).toHaveBeenCalledTimes(1)
  })
})


describe('Components/Walk/WalkSession#doorIdsOf', () => {
  it('collects the ids of Door and DoorStandardCase elements', () => {
    const map = [
      {name: 'Wall', elements: [{expressID: 1}]},
      {name: 'Door', elements: [{expressID: 2}, {expressID: 3}]},
      {name: 'DoorStandardCase', elements: [{expressID: 4}]},
    ]
    expect([...doorIdsOf(map)].sort()).toEqual([2, 3, 4])
    expect(doorIdsOf(null).size).toBe(0)
  })
})
