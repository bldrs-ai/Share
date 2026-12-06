import React from 'react'
import {act, cleanup, render} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import usePanelSync from './usePanelSync'


const mockIsMobile = jest.fn(() => false)
jest.mock('../../Components/Hooks', () => ({
  ...jest.requireActual('../../Components/Hooks'),
  useIsMobile: () => mockIsMobile(),
}))


/**
 * Notes' flag and the shell's panel list, joined as ShellMounts#NotesSync
 * joins them.
 *
 * @return {null}
 */
function NotesPanelSync() {
  const isNotesVisible = useStore((state) => state.isNotesVisible)
  const setIsNotesVisible = useStore((state) => state.setIsNotesVisible)
  usePanelSync('notes', isNotesVisible, setIsNotesVisible)
  return null
}


describe('usePanelSync', () => {
  let initial


  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    mockIsMobile.mockReturnValue(false)
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
  })


  it('opens the panel for a flag that is on at mount (a cold #i: link)', () => {
    useStore.setState({isNotesVisible: true})
    render(<ShareMock><NotesPanelSync/></ShareMock>)
    expect(useStore.getState().openPanels).toEqual(['notes'])
  })

  it('closes a panel left open while the flag is off at mount', () => {
    useStore.setState({isNotesVisible: false, openPanels: ['notes']})
    render(<ShareMock><NotesPanelSync/></ShareMock>)
    expect(useStore.getState().openPanels).toEqual([])
  })

  it('follows the flag: on opens the panel, off closes it', () => {
    useStore.setState({isNotesVisible: false})
    render(<ShareMock><NotesPanelSync/></ShareMock>)
    act(() => useStore.getState().setIsNotesVisible(true))
    expect(useStore.getState().openPanels).toEqual(['notes'])
    act(() => useStore.getState().setIsNotesVisible(false))
    expect(useStore.getState().openPanels).toEqual([])
  })

  it('turns the flag off when the shell closes the panel (its header\'s Close)', () => {
    useStore.setState({isNotesVisible: true})
    render(<ShareMock><NotesPanelSync/></ShareMock>)
    act(() => useStore.getState().closePanel('notes'))
    expect(useStore.getState().isNotesVisible).toBe(false)
    expect(useStore.getState().openPanels).toEqual([])
  })

  it('on a phone, turns the flag off when another sheet replaces this one', () => {
    mockIsMobile.mockReturnValue(true)
    useStore.setState({isNotesVisible: true})
    render(<ShareMock><NotesPanelSync/></ShareMock>)
    expect(useStore.getState().openPanels).toEqual(['notes'])
    act(() => useStore.getState().openPanel('props', true))
    expect(useStore.getState().isNotesVisible).toBe(false)
    expect(useStore.getState().openPanels).toEqual(['props'])
  })
})
