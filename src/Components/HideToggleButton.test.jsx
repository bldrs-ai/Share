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

  // #2545 drew no eye on these rows; #2546 put them back, live: a hide made
  // inside an isolation is a rule that holds when the isolation ends.
  describe('while an isolation is on (#2546)', () => {
    const isolating = {isTempIsolationModeOn: true, isolatedElements: {3: true}}

    // Break-it: bring back the spacer for rows that are not isolated.
    it('a row drawn inside the isolation has a live eye, which hides it by its own id', () => {
      const viewer = viewerWith({hideProduct: jest.fn(() => false), isRowHidden: jest.fn(() => false)})
      act(() => useStore.setState({viewer, hiddenElements: {}, ...isolating}))
      render(<HideToggleButton elementId={7}/>)
      expect(screen.queryByTestId('hide-icon-spacer')).not.toBeInTheDocument()
      fireEvent.click(screen.getByTestId('hide-icon'))
      expect(viewer.isolator.hideElementsById).toHaveBeenCalledWith([7])
      expect(viewer.isolator.isRowHidden).toHaveBeenCalledWith({elementId: 7, occurrencePath: null, geometryExpressId: null})
    })

    // Break-it: read the store's `hiddenElements` (the user's hides alone)
    // instead of the isolator's answer, and this row reads drawn.
    it('a row the isolation hides shows a crossed eye, which shows it', () => {
      const viewer = viewerWith({unHideProduct: jest.fn(() => false), isRowHidden: jest.fn(() => true)})
      act(() => useStore.setState({viewer, hiddenElements: {}, ...isolating}))
      render(<HideToggleButton elementId={7}/>)
      fireEvent.click(screen.getByTestId('unhide-icon'))
      expect(viewer.isolator.unHideElementsById).toHaveBeenCalledWith([7])
    })

    it('the isolated row keeps its glasses', () => {
      act(() => useStore.setState({viewer: viewerWith({}), hiddenElements: {}, ...isolating}))
      render(<HideToggleButton elementId={3}/>)
      // The svg transform drops props; the file it came from names the glasses.
      expect(document.querySelector('svg[data-filename$="Glasses.svg"]')).toBeInTheDocument()
      expect(screen.queryByTestId('hide-icon')).not.toBeInTheDocument()
    })

    // Break-it: drop the parent check, and the part gets glasses.
    it('a part of the isolated element (its id isolated with it) keeps a live eye', () => {
      const viewer = viewerWith({isRowHidden: jest.fn(() => false), parentOfElement: (id) => (id === 8 ? 3 : undefined)})
      act(() => useStore.setState({viewer, hiddenElements: {}, isTempIsolationModeOn: true, isolatedElements: {3: true, 8: true}}))
      render(<HideToggleButton elementId={8}/>)
      fireEvent.click(screen.getByTestId('hide-icon'))
      expect(viewer.isolator.hideElementsById).toHaveBeenCalledWith([8])
    })

    // Break-it: drop `!isHidden` from the glasses' condition.
    it('the isolated row hidden by its own rule shows its crossed eye', () => {
      const viewer = viewerWith({unHideProduct: jest.fn(() => false), isRowHidden: jest.fn(() => true)})
      act(() => useStore.setState({viewer, hiddenElements: {3: true}, ...isolating}))
      render(<HideToggleButton elementId={3}/>)
      fireEvent.click(screen.getByTestId('unhide-icon'))
      expect(viewer.isolator.unHideElementsById).toHaveBeenCalledWith([3])
    })

    it('follows the isolator\'s answer as the state changes', () => {
      let hidden = false
      const viewer = viewerWith({isRowHidden: () => hidden})
      act(() => useStore.setState({viewer, hiddenElements: {}, ...isolating}))
      render(<HideToggleButton elementId={7}/>)
      expect(screen.getByTestId('hide-icon')).toBeInTheDocument()
      hidden = true
      act(() => useStore.setState({hiddenElements: {7: true}}))
      expect(screen.getByTestId('unhide-icon')).toBeInTheDocument()
    })
  })
})
