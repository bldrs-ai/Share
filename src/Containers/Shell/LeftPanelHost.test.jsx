/* eslint-disable no-magic-numbers */
import React from 'react'
import {act, cleanup, fireEvent, render, within} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import {PANEL_COLUMN_LEFT} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import LeftPanelHost from './LeftPanelHost'
import {PANEL_TREE, isTreePinned, pinTree} from './pathDropdownState'


const mockIsMobile = jest.fn(() => false)
jest.mock('../../Components/Hooks', () => ({
  ...jest.requireActual('../../Components/Hooks'),
  useIsMobile: () => mockIsMobile(),
}))
const mockAssistOn = jest.fn(() => true)
jest.mock('../../hooks/useExistInFeature', () => ({
  __esModule: true,
  default: () => mockAssistOn(),
}))


describe('Shell/LeftPanelHost (Follow-up W, #2552)', () => {
  let initial


  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    mockIsMobile.mockReturnValue(false)
    mockAssistOn.mockReturnValue(true)
    // 800 less the bars (40 + 36): a 724px column.
    useStore.setState({vh: 800, isNavTreeEnabled: true, isBotVisible: false})
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
  })


  /** @return {object} the render of the host */
  function renderHost() {
    return render(<ShareMock><LeftPanelHost pathPrefix='' selectWithShiftClickEvents={jest.fn()}/></ShareMock>)
  }


  it('draws nothing until the tree is pinned', () => {
    const {queryByTestId} = renderHost()
    expect(queryByTestId('LeftPanelHost')).toBeNull()
  })

  it('pins the tree from the dropdown into the left column, full height, closing the dropdown', () => {
    useStore.getState().setIsNavTreeVisible(true)
    const {getByRole} = renderHost()
    act(() => pinTree(useStore.getState()))
    expect(isTreePinned(useStore.getState())).toBe(true)
    expect(useStore.getState().isNavTreeVisible).toBe(false)
    const panel = getByRole('region', {name: 'Model tree'})
    expect(panel).toHaveAttribute('data-pinned', 'true')
    expect(getComputedStyle(panel).height).toBe('724px')
    expect(within(panel).getByRole('button', {name: 'Minimize Model tree'})).toBeInTheDocument()
    expect(within(panel).getByRole('button', {name: 'Unpin Model tree'})).toBeInTheDocument()
    // Its width handle is the chat's column's, on its right edge.
    expect(within(panel).getByRole('separator', {name: 'Resize Model tree'})).toBeInTheDocument()
    expect(within(panel).queryByRole('separator', {name: /and bld/})).toBeNull()
  })

  it('splits the column with the open chat, and steps the border by keyboard', () => {
    const {getByRole} = renderHost()
    act(() => {
      pinTree(useStore.getState())
      useStore.getState().setIsBotVisible(true)
      useStore.getState().setIsChatPinned(true)
    })
    const panel = getByRole('region', {name: 'Model tree'})
    const handle = within(panel).getByRole('separator', {name: 'Resize Model tree and bld'})
    expect(handle).toHaveAttribute('aria-orientation', 'horizontal')
    expect(handle).toHaveAttribute('aria-valuenow', '362')
    expect(getComputedStyle(panel).height).toBe('362px')
    fireEvent.keyDown(handle, {key: 'ArrowUp'})
    expect(useStore.getState().panelSplits[PANEL_COLUMN_LEFT]).toBe(346)
    expect(getComputedStyle(panel).height).toBe('346px')
  })

  it('is its header while minimized, with no border to drag', () => {
    const {getByRole} = renderHost()
    act(() => {
      pinTree(useStore.getState())
      useStore.getState().setIsBotVisible(true)
      useStore.getState().toggleMinimized(PANEL_TREE)
    })
    const panel = getByRole('region', {name: 'Model tree'})
    expect(panel).toHaveAttribute('data-minimized', 'true')
    expect(within(panel).queryByRole('separator', {name: /and bld/})).toBeNull()
  })

  it('draws nothing on a phone, where nothing is pinned', () => {
    mockIsMobile.mockReturnValue(true)
    const {queryByTestId} = renderHost()
    act(() => pinTree(useStore.getState()))
    expect(queryByTestId('LeftPanelHost')).toBeNull()
  })

  it('draws nothing while the tree is disabled', () => {
    useStore.setState({isNavTreeEnabled: false})
    const {queryByTestId} = renderHost()
    act(() => pinTree(useStore.getState()))
    expect(queryByTestId('LeftPanelHost')).toBeNull()
  })
})
