import React from 'react'
import {cleanup, fireEvent, render, within} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import ShellRoot from './ShellRoot'
import ShellSwitch from './ShellSwitch'


// The must-mount pieces need a live viewer; ShellMounts.test.jsx covers
// them. Here only the frame and the switch are under test.
jest.mock('./ShellMounts', () => ({
  __esModule: true,
  default: () => <div data-testid='MockShellMounts'/>,
}))

// A spy, so the switch test can say RootLandscape never rendered, not even
// for one render before the flag was read.
const mockRootLandscape = jest.fn(() => <div data-testid='MockRootLandscape'/>)
jest.mock('../RootLandscape', () => ({
  __esModule: true,
  default: (props) => mockRootLandscape(props),
}))


const props = {
  pathPrefix: '/share/v/p',
  branch: 'main',
  selectWithShiftClickEvents: jest.fn(),
  deselectItems: jest.fn(),
}

const REGIONS = [
  'ShellRoot',
  'ShellRoot-SessionsSlot',
  'ShellRoot-Main',
  'ShellRoot-PanelSlot',
  'TopBar2',
  'TopBar2-Sessions',
  'TopBar2-Path',
  'TopBar2-Actions',
  'BottomBar2',
  'BottomBar2-Vision',
]


describe('ShellRoot', () => {
  beforeEach(() => {
    mockRootLandscape.mockClear()
  })


  it('renders every region of the frame and the must-mount pieces', () => {
    const {getByTestId} = render(<ShareMock><ShellRoot {...props}/></ShareMock>)
    for (const id of REGIONS) {
      expect(getByTestId(id)).toBeInTheDocument()
    }
    expect(getByTestId('MockShellMounts')).toBeInTheDocument()
    expect(mockRootLandscape).not.toHaveBeenCalled()
  })

  // The canvas sits under the shell (CadView's #viewer-container), so only
  // the capsules may take the pointer; and the mounts must stay outside the
  // pointer-events-none main, or the debug dock and alerts stop taking
  // clicks.
  it('leaves the pointer to the canvas everywhere but on a capsule', () => {
    const {getByTestId} = render(<ShareMock><ShellRoot {...props}/></ShareMock>)
    expect(getComputedStyle(getByTestId('ShellRoot-Main')).pointerEvents).toBe('none')
    expect(getComputedStyle(getByTestId('TopBar2')).pointerEvents).toBe('none')
    expect(getComputedStyle(getByTestId('BottomBar2')).pointerEvents).toBe('none')
    for (const id of ['TopBar2-Sessions', 'TopBar2-Path', 'TopBar2-Actions', 'BottomBar2-Vision']) {
      expect(getComputedStyle(getByTestId(id)).pointerEvents).toBe('auto')
    }
    expect(getByTestId('ShellRoot-Main').contains(getByTestId('MockShellMounts'))).toBe(false)
  })

  it('draws capsules from the theme\'s workspace tokens', () => {
    const {getByTestId} = render(<ShareMock><ShellRoot {...props}/></ShareMock>)
    const style = getComputedStyle(getByTestId('TopBar2-Path'))
    // Day palette: secondary.workspacePaper (colors.grey.light) and the
    // workspaceBorder hairline, theme.shape.borderRadius.
    expect(style.backgroundColor).toBe('rgb(245, 245, 245)')
    expect(style.border).toBe('1px solid rgba(16, 16, 16, 0.12)')
    expect(style.borderRadius).toBe('10px')
  })
})


describe('ShellSwitch', () => {
  beforeEach(() => {
    mockRootLandscape.mockClear()
  })


  // Slice 6: the top bar's toggle opens the drawer in the sessions slot,
  // outside main, so main and its bars start right of it.
  it('opens the Sessions drawer in the sessions slot from the top bar\'s toggle', () => {
    const initial = useStore.getState()
    try {
      const {getByTestId, queryByTestId} = render(<ShareMock><ShellRoot {...props}/></ShareMock>)
      expect(queryByTestId('SessionsDrawer')).toBeNull()
      fireEvent.click(within(getByTestId('TopBar2-Sessions')).getByRole('button', {name: 'Sessions'}))
      expect(getByTestId('ShellRoot-SessionsSlot').contains(getByTestId('SessionsDrawer'))).toBe(true)
      expect(getByTestId('ShellRoot-Main').contains(getByTestId('SessionsDrawer'))).toBe(false)
    } finally {
      // Unmount first, so restoring the store re-renders nothing.
      cleanup()
      useStore.setState(initial, true)
    }
  })

  it('renders RootLandscape, with the same props, when shell2 is off', () => {
    const {getByTestId, queryByTestId} = render(<ShareMock><ShellSwitch {...props}/></ShareMock>)
    expect(getByTestId('MockRootLandscape')).toBeInTheDocument()
    expect(queryByTestId('ShellRoot')).toBeNull()
    expect(mockRootLandscape).toHaveBeenCalledWith(props)
  })

  it('renders ShellRoot and never RootLandscape, not even for one render, with ?feature=shell2', () => {
    const {getByTestId, queryByTestId} = render(
      <ShareMock initialEntries={['/?feature=shell2']}><ShellSwitch {...props}/></ShareMock>,
    )
    expect(getByTestId('ShellRoot')).toBeInTheDocument()
    expect(queryByTestId('MockRootLandscape')).toBeNull()
    expect(mockRootLandscape).not.toHaveBeenCalled()
  })

  it('keeps RootLandscape under ?feature=disableShell2', () => {
    const {queryByTestId} = render(
      <ShareMock initialEntries={['/?feature=shell2,disableShell2']}><ShellSwitch {...props}/></ShareMock>,
    )
    expect(queryByTestId('ShellRoot')).toBeNull()
    expect(queryByTestId('MockRootLandscape')).toBeInTheDocument()
  })
})
