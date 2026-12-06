import React from 'react'
import {act, cleanup, render, screen} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import ShellRoot from './ShellRoot'


// The desktop chat frame's gate in ShellRoot (slice 7, #2467): `assist`,
// mocked, since `?feature=shell2` implies it (D10).
const mockFeatures = {assist: false}
jest.mock('../../hooks/useExistInFeature', () => ({
  __esModule: true,
  default: (name) => Boolean(mockFeatures[name]),
}))
// The must-mount pieces need a live viewer (ShellMounts.test.jsx).
jest.mock('./ShellMounts', () => ({
  __esModule: true,
  default: () => <div data-testid='MockShellMounts'/>,
}))


const props = {
  pathPrefix: '/share/v/p',
  branch: 'main',
  selectWithShiftClickEvents: jest.fn(),
  deselectItems: jest.fn(),
}


describe('ShellRoot, the chat', () => {
  let initial


  beforeAll(() => {
    initial = useStore.getState()
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
  })


  it('draws the chat frame and the bld chip only where assist is on', () => {
    act(() => useStore.setState({isBotVisible: true}))
    mockFeatures.assist = false
    render(<ShareMock><ShellRoot {...props}/></ShareMock>)
    expect(screen.queryByTestId('ChatPanel')).not.toBeInTheDocument()
    expect(screen.queryByTestId('BldChip')).not.toBeInTheDocument()
    cleanup()
    mockFeatures.assist = true
    render(<ShareMock><ShellRoot {...props}/></ShareMock>)
    expect(screen.getByTestId('ChatPanel')).toBeInTheDocument()
    expect(screen.getByTestId('BldChip')).toBeInTheDocument()
  })
})
