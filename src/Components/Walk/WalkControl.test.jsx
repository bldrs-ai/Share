import React from 'react'
import {act, fireEvent, render} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import WalkControl from './WalkControl'
import {doorIdsOf, setDoorShown} from './WalkSession'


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


describe('Components/Walk/WalkSession#setDoorShown', () => {
  const DOOR = 3000

  /** @return {object} an IfcIsolator stand-in */
  function isolator() {
    const iso = {
      hiddenIds: [],
      tempIsolationModeOn: false,
    }
    iso.hideElementsById = jest.fn((ids) => {
      iso.hiddenIds = [...iso.hiddenIds, ...ids]
    })
    iso.unHideElementsById = jest.fn((ids) => {
      iso.hiddenIds = iso.hiddenIds.filter((h) => !ids.includes(h))
    })
    iso.removeHideRules = jest.fn((ids) => {
      iso.hiddenIds = iso.hiddenIds.filter((h) => !ids.includes(h))
    })
    return iso
  }

  it('hides an opened door and shows it on close', () => {
    const iso = isolator()
    const walkHidden = new Set()
    setDoorShown(iso, walkHidden, DOOR, false)
    expect(iso.hiddenIds).toEqual([DOOR])
    setDoorShown(iso, walkHidden, DOOR, true)
    expect(iso.hiddenIds).toEqual([])
  })

  it('never shows a door the user hid', () => {
    const iso = isolator()
    iso.hiddenIds = [DOOR]
    const walkHidden = new Set()
    setDoorShown(iso, walkHidden, DOOR, false)
    setDoorShown(iso, walkHidden, DOOR, true)
    expect(iso.hideElementsById).not.toHaveBeenCalled()
    expect(iso.unHideElementsById).not.toHaveBeenCalled()
    expect(iso.hiddenIds).toEqual([DOOR])
  })

  it('shows a door opened before isolation once it closes during it', () => {
    const iso = isolator()
    const walkHidden = new Set()
    setDoorShown(iso, walkHidden, DOOR, false)
    iso.tempIsolationModeOn = true
    setDoorShown(iso, walkHidden, DOOR, true)
    expect(iso.hiddenIds).toEqual([])
    // Only the walk's hide goes: a Show would draw the door into the
    // isolation (#2546).
    expect(iso.removeHideRules).toHaveBeenCalledWith([DOOR])
    expect(iso.unHideElementsById).not.toHaveBeenCalled()
  })

  it('leaves a door drawn when opened during isolation', () => {
    const iso = isolator()
    iso.tempIsolationModeOn = true
    setDoorShown(iso, new Set(), DOOR, false)
    expect(iso.hideElementsById).not.toHaveBeenCalled()
  })
})
