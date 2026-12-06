import React from 'react'
import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react'
import {mockedUseAuth0, mockedUserLoggedIn, mockedUserLoggedOut} from '../../__mocks__/authentication'
import ShareMock from '../../ShareMock'
import {createComment} from '../../net/github/Comments'
import {getIssueComments, getIssues} from '../../net/github/Issues'
import useStore from '../../store/useStore'
import model from '../../__mocks__/MockModel.js'
import NotesPanel from './NotesPanel'
import {MOCK_NOTES} from './Notes.fixture'
import useNotesSync from './useNotesSync'


window.HTMLElement.prototype.scrollIntoView = jest.fn()


/** @return {React.ReactElement} the panel with useNotesSync beside it, as ShellMounts mounts it */
function SyncedNotes() {
  useNotesSync()
  return <NotesPanel isHosted/>
}
// The GitHub mock answers a new comment with an empty 201, which
// NoteCardCreate can't read back; this test's one post gets a full reply.
jest.mock('../../net/github/Comments', () => ({
  ...jest.requireActual('../../net/github/Comments'),
  createComment: jest.fn(),
}))
// Real reads, counted, so a test can wait out the refresh after a post.
jest.mock('../../net/github/Issues', () => {
  const actual = jest.requireActual('../../net/github/Issues')
  return {
    ...actual,
    getIssueComments: jest.fn((...args) => actual.getIssueComments(...args)),
    getIssues: jest.fn((...args) => actual.getIssues(...args)),
  }
})


/**
 * The new shell's Notes panel (NotesPanel `isHosted` → HostedNotes;
 * design/new/interface-shell.md, "Follow-up B", #2485): issues with a blue
 * + to start one, and an opened issue's thread of comments with its own
 * composer. The data flow is the old shell's, so the store is driven
 * directly and the GitHub calls go to __mocks__/api-handlers-github.ts.
 */
describe('Notes/HostedNotes', () => {
  // The store read directly rather than through renderHook, whose
  // subscribed component would warn on every async update (the comments
  // fetch) that lands outside act.
  const store = {get current() {
    return useStore.getState()
  }}
  beforeEach(async () => {
    await act(() => {
      store.current.setRepository('pablo-mayrgundter', 'Share')
      store.current.setSelectedNoteId(null)
      store.current.setComments([])
      store.current.setNotes(MOCK_NOTES)
      if (store.current.isCreateNoteVisible) {
        store.current.toggleIsCreateNoteVisible()
      }
      if (store.current.isLoadingNotes) {
        store.current.toggleIsLoadingNotes()
      }
    })
  })


  it('lists the issues and ends the list with the + button, and no comment composer', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    render(<ShareMock><NotesPanel isHosted/></ShareMock>)
    const rows = await screen.findAllByTestId('note-row')
    expect(rows.map((row) => within(row).getByTestId('note-row-button').textContent))
      .toEqual(expect.arrayContaining([expect.stringContaining('open_workspace'), expect.stringContaining('closed_system')]))
    expect(rows).toHaveLength(MOCK_NOTES.length)
    // Collapsed, a row says how many comments it has.
    expect(within(rows[0]).getByTestId('note-comment-count')).toHaveTextContent('2 comments')
    expect(screen.getByRole('button', {name: 'New issue'})).toBeInTheDocument()
    expect(screen.queryByRole('textbox', {name: 'Add a comment'})).toBeNull()
    // The old shell's list is not drawn.
    expect(screen.queryByTestId('list-notes')).toBeNull()
  })


  it('starts a new issue from the + and creates it on GitHub', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    render(<ShareMock><NotesPanel isHosted/></ShareMock>)
    fireEvent.click(await screen.findByRole('button', {name: 'New issue'}))
    expect(store.current.isCreateNoteVisible).toBe(true)
    const create = screen.getByRole('button', {name: 'Create issue'})
    expect(create).toBeDisabled()
    const title = screen.getByRole('textbox', {name: 'Issue title'})
    expect(title).toHaveFocus()
    fireEvent.change(title, {target: {value: 'A new issue'}})
    expect(create).toBeEnabled()
    await act(() => {
      fireEvent.click(create)
    })
    // createIssue resolved (the mock answers 201) and the form closed.
    await waitFor(() => expect(store.current.isCreateNoteVisible).toBe(false))
    expect(screen.getByRole('button', {name: 'New issue'})).toBeInTheDocument()
  })


  it('says to sign in when a signed-out user presses +', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedOut)
    render(<ShareMock><NotesPanel isHosted/></ShareMock>)
    fireEvent.click(await screen.findByRole('button', {name: 'New issue'}))
    expect(screen.getByTestId('notes-new-issue-signin')).toHaveTextContent('Please login to create notes.')
    expect(screen.queryByRole('textbox', {name: 'Issue title'})).toBeNull()
    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}))
    expect(store.current.isCreateNoteVisible).toBe(false)
  })


  it('opens an issue in place with its thread of comments and the comment composer', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    render(<ShareMock><NotesPanel isHosted/></ShareMock>)
    const rowOf = () => screen.getAllByTestId('note-row').find((row) => row.dataset.noteId === '10')
    fireEvent.click(within(rowOf()).getByTestId('note-row-button'))
    expect(store.current.selectedNoteId).toBe(10)
    expect(rowOf()).toHaveAttribute('data-selected', 'true')
    const thread = await within(rowOf()).findByTestId('note-thread')
    expect(await within(thread).findByText('testComment_1')).toBeVisible()
    expect(within(thread).getByText('testComment_2')).toBeVisible()
    expect(within(thread).getByRole('textbox', {name: 'Add a comment'})).toBeInTheDocument()
    expect(within(thread).getByRole('button', {name: 'Post comment'})).toBeDisabled()
    // The other rows stay listed, closed.
    expect(screen.getAllByTestId('note-row')).toHaveLength(MOCK_NOTES.length)
    expect(screen.getAllByTestId('note-thread')).toHaveLength(1)

    // The open row's head closes it, as the old shell's back button does.
    fireEvent.click(within(rowOf()).getByTestId('note-row-button'))
    expect(store.current.selectedNoteId).toBe(null)
    expect(screen.queryByTestId('note-thread')).toBeNull()
  })


  it('posts a comment from the open issue\'s composer', async () => {
    const newId = 99
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    createComment.mockResolvedValue({
      data: {id: newId, body: 'Gauge confirmed.', created_at: '2026-12-06T00:00:00Z', user: {login: 'u', avatar_url: ''}},
    })
    await act(() => {
      store.current.setBody('')
    })
    render(<ShareMock><NotesPanel isHosted/></ShareMock>)
    await act(() => {
      store.current.setSelectedNoteId(10)
    })
    const thread = await screen.findByTestId('note-thread')
    await within(thread).findByText('testComment_1')
    getIssueComments.mockClear()
    fireEvent.change(within(thread).getByRole('textbox', {name: 'Add a comment'}), {target: {value: 'Gauge confirmed.'}})
    // The post, then everything it sets off, inside act: the comment shown
    // at once, the count bumped, and the list read back from GitHub twice,
    // as in the old shell (the post's own refresh, then the selected note's
    // re-read once its count changes, which useNoteComments' effect makes
    // after the first act's render; hence two).
    const settleFetches = async (calls) => {
      while (getIssueComments.mock.calls.length < calls) {
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
      await Promise.allSettled(getIssueComments.mock.results.map((r) => r.value))
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    await act(async () => {
      fireEvent.click(within(thread).getByRole('button', {name: 'Post comment'}))
      await settleFetches(1)
    })
    await act(() => settleFetches(2))
    expect(createComment).toHaveBeenCalledWith(
      expect.objectContaining({orgName: 'pablo-mayrgundter', name: 'Share'}), 1, {body: 'Gauge confirmed.'}, expect.anything())
    expect(store.current.body).toBe('')
    // The mock's list doesn't hold the new comment, so the refresh drops it.
    await waitFor(() => expect(store.current.comments.map((c) => c.id)).not.toContain(newId))
  })


  it('asks a signed-out user to sign in to comment', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedOut)
    render(<ShareMock><NotesPanel isHosted/></ShareMock>)
    await act(() => {
      store.current.setSelectedNoteId(10)
    })
    const thread = await screen.findByTestId('note-thread')
    expect(thread).toHaveTextContent('Please login to leave comments.')
    expect(within(thread).queryByRole('textbox', {name: 'Add a comment'})).toBeNull()
  })


  // Review of #2491, F1: Edit from the ⋮ menu on a closed issue with no
  // chips put the row in edit mode with no footer, so no Save or Cancel.
  it('offers Save and Cancel, but not Share, when editing a closed issue that has no chips', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    const mine = {
      index: 0, id: 77, number: 7, title: 'mine', body: 'plain text', date: '2026-12-06T00:00:00Z',
      username: mockedUserLoggedIn.user.nickname, avatarUrl: '', numberOfComments: 0, synched: true,
    }
    await act(() => {
      store.current.writeMarkers([])
      store.current.setNotes([mine])
    })
    render(<ShareMock><NotesPanel isHosted/></ShareMock>)
    const row = await screen.findByTestId('note-row')
    expect(row).toHaveAttribute('data-selected', 'false')
    expect(within(row).queryByTestId('note-footer')).toBeNull()
    fireEvent.click(within(row).getByRole('button', {name: 'Edit or delete'}))
    fireEvent.click(await screen.findByText('Edit'))
    expect(within(row).getByRole('textbox', {name: 'Edit text'})).toBeInTheDocument()
    expect(within(row).getByRole('button', {name: 'Save'})).toBeInTheDocument()
    // F4: Share copies the page's URL, which names no issue while this row
    // is closed; Open in GitHub uses the row's own number.
    expect(within(row).queryByTestId('note-share')).toBeNull()
    expect(within(row).getByRole('button', {name: 'Open in GitHub'})).toBeInTheDocument()
    fireEvent.click(within(row).getByRole('button', {name: 'Cancel'}))
    expect(within(row).queryByRole('textbox', {name: 'Edit text'})).toBeNull()
    expect(store.current.editModes[mine.id]).toBe(false)
  })


  // Review of #2491, F2: useNotesSync doesn't refetch the list while a
  // thread is open with markers down, and the hosted list is the first place
  // an issue can be created with a thread open, so the new one never showed.
  const MAX_TICKS = 100
  const TICK_MS = 10
  it('reads the list again after creating an issue while a thread with markers is open', async () => {
    mockedUseAuth0.mockReturnValue(mockedUserLoggedIn)
    await act(() => {
      store.current.setNotes(null)
      store.current.writeMarkers([])
      store.current.setModel(model)
      store.current.setIsNotesVisible(true)
    })
    await act(async () => {
      render(<ShareMock><SyncedNotes/></ShareMock>)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    await waitFor(() => expect(store.current.notes?.length).toBeGreaterThan(0))
    const marked = store.current.notes.find((note) => note.title === 'placemark_test_1')
    await act(() => {
      store.current.setSelectedNoteId(marked.id)
    })
    const thread = await screen.findByTestId('note-thread')
    await within(thread).findByText('testComment_1')
    await waitFor(() => expect(store.current.markers.length).toBeGreaterThan(0))
    const markersBefore = store.current.markers
    const notesBefore = store.current.notes
    getIssues.mockClear()

    fireEvent.click(screen.getByRole('button', {name: 'New issue'}))
    fireEvent.change(screen.getByRole('textbox', {name: 'Issue title'}), {target: {value: 'A new issue'}})
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: 'Create issue'}))
      // Bounded, so a list read that never comes fails the assertion below
      // rather than the test's timeout.
      for (let tick = 0; tick < MAX_TICKS && getIssues.mock.calls.length < 1; tick++) {
        await new Promise((resolve) => setTimeout(resolve, TICK_MS))
      }
      await Promise.allSettled(getIssues.mock.results.map((r) => r.value))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(store.current.isCreateNoteVisible).toBe(false)
    expect(getIssues).toHaveBeenCalled()
    // The list was written again from the fresh read...
    expect(store.current.notes).not.toBe(notesBefore)
    // ...and the open thread was left as it was.
    expect(store.current.selectedNoteId).toBe(marked.id)
    expect(store.current.markers).toEqual(markersBefore)
    expect(screen.getByTestId('note-thread')).toBeInTheDocument()
    await act(async () => {
      await Promise.allSettled(getIssueComments.mock.results.map((r) => r.value))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  })
})
