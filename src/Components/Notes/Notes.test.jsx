import React from 'react'
import {captureException} from '@sentry/react'
import {act, render, renderHook, waitFor} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import Notes from './Notes'
import {MOCK_NOTES} from './Notes.fixture'


jest.mock('@sentry/react', () => ({...jest.requireActual('@sentry/react'), captureException: jest.fn()}))
window.HTMLElement.prototype.scrollIntoView = jest.fn()

describe('Notes', () => {
  beforeEach(async () => {
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => {
      result.current.setNotes(null)
    })
  })

  it('Setting notes in zustand', async () => {
    const {result} = renderHook(() => useStore((state) => state))
    const {getByText} = render(<ShareMock><Notes/></ShareMock>)
    await act(() => {
      result.current.setSelectedNoteId(null)
    })
    await act(() => {
      result.current.setNotes(MOCK_NOTES)
    })
    expect(await getByText('open_workspace')).toBeInTheDocument()
    expect(await getByText('closed_system')).toBeInTheDocument()
  })

  it('No content message is present when notes are null', async () => {
    const {result} = renderHook(() => useStore((state) => state))
    const {getByText} = render(<Notes/>)
    await act(() => {
      result.current.setSelectedNoteId(null)
    })
    await act(() => {
      result.current.setNotes([])
    })
    expect(await getByText('no content')).toBeInTheDocument()
  })

  it('Progress bar is visible when notes are loading', async () => {
    const {result} = renderHook(() => useStore((state) => state))
    const {getByRole} = render(<Notes/>)
    await act(() => {
      result.current.toggleIsLoadingNotes()
    })
    expect(await getByRole('progressbar')).toBeInTheDocument()
    await act(() => {
      result.current.toggleIsLoadingNotes()
    })
  })


  it('Note rendered based on selected issue ID', async () => {
    const {result} = renderHook(() => useStore((state) => state))
    const extractedNoteId = '10'
    const {findByText} = render(<ShareMock><Notes/></ShareMock>)
    await act(() => {
      result.current.setNotes(MOCK_NOTES)
    })
    await act(() => {
      result.current.setSelectedNoteId(Number(extractedNoteId))
    })
    expect(await findByText('open_workspace')).toBeVisible()
  })

  it('Fetch and display Comments when note is selected', async () => {
    const {result} = renderHook(() => useStore((state) => state))
    const extractedNoteId = '10'
    const {findByText} = render(<ShareMock><Notes/></ShareMock>)
    await act(() => {
      result.current.setNotes(MOCK_NOTES)
    })
    await act(() => {
      result.current.setSelectedNoteId(Number(extractedNoteId))
    })
    expect(await findByText('testComment_1')).toBeVisible()
    expect(await findByText('testComment_2')).toBeVisible()
  })

  // GitHub's hourly limit on the comments read is expected and self-healing:
  // the user is told what it is, and Sentry gets nothing (net/github/rateLimit.js).
  // __mocks__/api-handlers-github.ts answers every read of this owner with it.
  it('says GitHub\'s rate limit on a note\'s comments, and keeps it out of Sentry', async () => {
    const {result} = renderHook(() => useStore((state) => state))
    captureException.mockClear()
    await act(() => {
      result.current.setSnackMessage(null)
      result.current.setRepository('ratelimitedowner', 'models')
      result.current.setNotes(MOCK_NOTES)
    })
    render(<ShareMock><Notes/></ShareMock>)
    await act(() => {
      result.current.setSelectedNoteId(10)
    })
    await waitFor(() => expect(result.current.snackMessage?.text).toMatch(/^Notes: GitHub's hourly limit for signed-out/))
    expect(captureException).not.toHaveBeenCalled()
  })
})
