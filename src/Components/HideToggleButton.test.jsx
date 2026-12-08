import React from 'react'
import {act, fireEvent, render, screen} from '@testing-library/react'
import useStore from '../store/useStore'
import HideToggleButton from './HideToggleButton'


jest.mock('../viewer/three/IfcIsolator', () => ({}))


describe('HideToggleButton', () => {
  /**
   * @param {object} isolator what the eye may call on the isolator
   * @return {object} a viewer double
   */
  function viewerWith(isolator) {
    return {
      isolator: {
        flattenChildren: jest.fn((id) => [id]),
        hideElementsById: jest.fn(),
        unHideElementsById: jest.fn(),
        ...isolator,
      },
    }
  }

  afterEach(() => {
    act(() => useStore.setState({viewer: null, hiddenElements: {}, hiddenOccurrenceKeys: {},
      isTempIsolationModeOn: false, isolatedElements: {}, isolatedOccurrenceKeys: {}}))
  })

  it('on a top-level STEP product\'s row, hides and shows the whole product (#1924)', () => {
    const viewer = viewerWith({hideProduct: jest.fn(() => true), unHideProduct: jest.fn(() => true)})
    act(() => useStore.setState({viewer, hiddenElements: {}}))
    render(<HideToggleButton elementId={7}/>)
    fireEvent.click(screen.getByTestId('hide-icon'))
    expect(viewer.isolator.hideProduct).toHaveBeenCalledWith(7)
    // The row's id owns no geometry: by id, the eye hid nothing.
    expect(viewer.isolator.hideElementsById).not.toHaveBeenCalled()

    // What the isolator publishes once the product is hidden (by the eye, or
    // by H on the row): the row's id, which the eye reads.
    act(() => useStore.setState({hiddenElements: {7: true}}))
    fireEvent.click(screen.getByTestId('unhide-icon'))
    expect(viewer.isolator.unHideProduct).toHaveBeenCalledWith(7)
    // By id, it found none of the product's ids hidden and did nothing.
    expect(viewer.isolator.unHideElementsById).not.toHaveBeenCalled()
  })

  it('on any other id-keyed row, hides by the row and its children\'s ids, as before', () => {
    const viewer = viewerWith({hideProduct: jest.fn(() => false), unHideProduct: jest.fn(() => false)})
    act(() => useStore.setState({viewer, hiddenElements: {}}))
    render(<HideToggleButton elementId={3}/>)
    fireEvent.click(screen.getByTestId('hide-icon'))
    // Asked first, and declined: the row is no top-level product.
    expect(viewer.isolator.hideProduct).toHaveBeenCalledWith(3)
    expect(viewer.isolator.hideElementsById).toHaveBeenCalledWith([3])
    act(() => useStore.setState({hiddenElements: {3: true}}))
    fireEvent.click(screen.getByTestId('unhide-icon'))
    expect(viewer.isolator.unHideProduct).toHaveBeenCalledWith(3)
    expect(viewer.isolator.unHideElementsById).toHaveBeenCalledWith([3])
  })

  describe('while an isolation is on (#2545)', () => {
    const isolating = {isTempIsolationModeOn: true, isolatedElements: {3: true}}

    it('a visible row that is not isolated draws no eye, only an inert spacer', () => {
      act(() => useStore.setState({viewer: viewerWith({}), hiddenElements: {}, ...isolating}))
      render(<HideToggleButton elementId={7}/>)
      expect(screen.queryByTestId('hide-icon')).not.toBeInTheDocument()
      expect(screen.queryByTestId('unhide-icon')).not.toBeInTheDocument()
      expect(screen.getByTestId('hide-icon-spacer')).toHaveAttribute('aria-hidden', 'true')
    })

    it('a row hidden before the isolation draws no crossed eye either, and has it back after', () => {
      act(() => useStore.setState({viewer: viewerWith({}), hiddenElements: {7: true}, ...isolating}))
      render(<HideToggleButton elementId={7}/>)
      expect(screen.queryByTestId('unhide-icon')).not.toBeInTheDocument()
      act(() => useStore.setState({isTempIsolationModeOn: false, isolatedElements: {}}))
      expect(screen.getByTestId('unhide-icon')).toBeInTheDocument()
    })

    it('the isolated row keeps its glasses', () => {
      act(() => useStore.setState({viewer: viewerWith({}), hiddenElements: {}, ...isolating}))
      render(<HideToggleButton elementId={3}/>)
      // The svg transform drops props; the file it came from names the glasses.
      expect(document.querySelector('svg[data-filename$="Glasses.svg"]')).toBeInTheDocument()
      expect(screen.queryByTestId('hide-icon')).not.toBeInTheDocument()
      expect(screen.queryByTestId('hide-icon-spacer')).not.toBeInTheDocument()
    })

    it('with isolation off the eye is back and clickable', () => {
      const viewer = viewerWith({hideProduct: jest.fn(() => false)})
      act(() => useStore.setState({viewer, hiddenElements: {}, ...isolating, isTempIsolationModeOn: false}))
      render(<HideToggleButton elementId={7}/>)
      expect(screen.queryByTestId('hide-icon-spacer')).not.toBeInTheDocument()
      fireEvent.click(screen.getByTestId('hide-icon'))
      expect(viewer.isolator.hideElementsById).toHaveBeenCalledWith([7])
    })
  })
})
