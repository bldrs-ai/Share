import {renderHook} from '@testing-library/react'
import {useSearchQueryFollow} from './useSearchQueryFollow'


jest.mock('../../privacy/analytics', () => ({gtagEvent: jest.fn()}))


/** @return {object} actionArgs whose funnel is observable */
function makeArgs() {
  return {
    searchIndex: {search: jest.fn(() => ({}))},
    selectItemsInScene: jest.fn(),
    selectedElements: ['1'],
    setDefaultExpandedElements: jest.fn(),
    setDefaultExpandedTypes: jest.fn(),
  }
}


describe('Search/useSearchQueryFollow', () => {
  afterEach(() => window.history.replaceState({}, '', '/'))

  it('clears the selection when the query is gone within a model', () => {
    const actionArgs = makeArgs()
    renderHook(() => useSearchQueryFollow({
      searchParams: new URLSearchParams(), modelSwitch: {isSwitch: () => false}, actionArgs,
    }))
    expect(actionArgs.selectItemsInScene).toHaveBeenCalledWith([])
  })

  it('does nothing on a model switch', () => {
    const actionArgs = makeArgs()
    renderHook(() => useSearchQueryFollow({
      searchParams: new URLSearchParams(), modelSwitch: {isSwitch: () => true}, actionArgs,
    }))
    expect(actionArgs.selectItemsInScene).not.toHaveBeenCalled()
  })

  // #2476: the flag is consumed by the next change, then forgotten.
  it('skips one change after markQueryDropped, then follows again', () => {
    const actionArgs = makeArgs()
    const modelSwitch = {isSwitch: () => false}
    const {result, rerender} = renderHook(
      ({sp}) => useSearchQueryFollow({searchParams: sp, modelSwitch, actionArgs}),
      {initialProps: {sp: new URLSearchParams('a=1')}})
    actionArgs.selectItemsInScene.mockClear()
    result.current.markQueryDropped()
    rerender({sp: new URLSearchParams('a=2')})
    expect(actionArgs.selectItemsInScene).not.toHaveBeenCalled()
    rerender({sp: new URLSearchParams('a=3')})
    expect(actionArgs.selectItemsInScene).toHaveBeenCalledWith([])
  })
})
