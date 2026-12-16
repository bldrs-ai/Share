/* eslint-disable require-await */
import React from 'react'
import {act, render, renderHook} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import PanelHashes from '../../app/PanelHashes'
import model from '../../__mocks__/MockModel.js'


window.HTMLElement.prototype.scrollIntoView = jest.fn()


// useNotesSync runs once for the page, from PanelHashes, whichever shell is
// drawn (Share.jsx mounts it); it waits for the viewer, which these cases
// give it.
describe('useNotesSync, through PanelHashes', () => {
  beforeEach(() => {
    useStore.setState({viewer: {}, isNotesEnabled: true})
  })

  it('Does not issue fetch on initial page load when not visible', async () => {
    const {result} = renderHook(() => useStore((state) => state))
    await act(async () => {
      result.current.setNotes(null)
      result.current.setModel(model)
      result.current.setRepository('pablo-mayrgundter', 'Share')
    })
    await act(async () => {
      render(<ShareMock><PanelHashes/></ShareMock>)
    })
    expect(result.current.notes).toBeNull()
  })

  it('Fetches issues on initial render when isNotesVisible in zustand', async () => {
    const {result} = renderHook(() => useStore((state) => state))
    await act(async () => {
      result.current.setNotes(null)
      result.current.setModel(model)
      result.current.setRepository('pablo-mayrgundter', 'Share')
      result.current.setIsNotesVisible(true)
    })
    await act(async () => {
      render(<ShareMock><PanelHashes/></ShareMock>)
    })
    expect(result.current.notes).toHaveLength(6)
  })

  it('Fetches issues when isNotesVisible in zustand', async () => {
    const {result} = renderHook(() => useStore((state) => state))
    await act(async () => {
      result.current.setNotes(null)
      result.current.setModel(model)
      result.current.setRepository('pablo-mayrgundter', 'Share')
      result.current.setIsNotesVisible(false)
    })
    await act(async () => {
      render(<ShareMock><PanelHashes/></ShareMock>)
    })
    expect(result.current.notes).toBeNull()
    await act(async () => {
      result.current.setIsNotesVisible(true)
    })
    expect(result.current.notes).toHaveLength(6)
  })

  // The issue list is the page's kept answer (net/github/keptReads.js), the
  // same array for every fetch: the notes fetch used to reverse() it in place, so
  // each refetch flipped the notes' order.
  it('keeps the notes in the same order across refetches', async () => {
    const {result} = renderHook(() => useStore((state) => state))
    await act(async () => {
      result.current.setNotes(null)
      result.current.setModel(model)
      result.current.setRepository('pablo-mayrgundter', 'Share')
      result.current.setIsNotesVisible(true)
    })
    await act(async () => {
      render(<ShareMock><PanelHashes/></ShareMock>)
    })
    const first = result.current.notes.map((note) => note.id)
    for (let i = 0; i < 2; i++) {
      await act(async () => {
        result.current.setIsNotesVisible(false)
      })
      await act(async () => {
        result.current.setIsNotesVisible(true)
      })
      expect(result.current.notes.map((note) => note.id)).toEqual(first)
    }
  })

  // Fetches in flight together now resolve together (the kept answer): only
  // the newest writes, so `synchSidebar`, which MarkerControl places markers
  // on, flips once. Two writes in one batch flipped it back, and no marker
  // was put down.
  it('lets only the newest of overlapping fetches write the notes', async () => {
    const {result} = renderHook(() => useStore((state) => state))
    await act(async () => {
      result.current.setNotes(null)
      result.current.setModel(model)
      result.current.setRepository('pablo-mayrgundter', 'Share')
      result.current.setIsNotesVisible(true)
    })
    const synchBefore = result.current.synchSidebar
    await act(async () => {
      render(<ShareMock><PanelHashes/></ShareMock>)
      // A second run of the fetch effect before the first has an answer.
      result.current.setIsCreateNoteVisible(!result.current.isCreateNoteVisible)
    })
    expect(result.current.notes).toHaveLength(6)
    expect(result.current.synchSidebar).toBe(!synchBefore)
  })
})
