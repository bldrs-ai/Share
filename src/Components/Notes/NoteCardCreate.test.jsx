/* eslint-disable require-await */
import React from 'react'
import {act, fireEvent, render, renderHook, waitFor} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import {createComment} from '../../net/github/Comments'
import {getIssueComments} from '../../net/github/Issues'
import {GitHubRateLimitError} from '../../net/github/rateLimit'
import useStore from '../../store/useStore'
import NoteCardCreate from './NoteCardCreate'


jest.mock('../../net/github/Comments', () => ({
  ...jest.requireActual('../../net/github/Comments'),
  createComment: jest.fn(),
}))
jest.mock('../../net/github/Issues', () => ({
  ...jest.requireActual('../../net/github/Issues'),
  getIssueComments: jest.fn(),
}))


describe('NoteCardCreate', () => {
  it('NoteCardCreate', () => {
    const {getByPlaceholderText, getByTitle} = render(<ShareMock><NoteCardCreate/></ShareMock>)
    expect(getByPlaceholderText('Note Body')).toBeInTheDocument()
    expect(getByPlaceholderText('Note Title')).toBeInTheDocument()
    expect(getByTitle('Submit')).toBeInTheDocument()
  })

  // The comment is posted; refreshing the list then meets GitHub's hourly
  // limit. That says what it is, instead of an unhandled rejection (which
  // Sentry's global handler would report).
  it('says GitHub\'s rate limit when the comment list can\'t refresh', async () => {
    createComment.mockResolvedValue({
      data: {id: 1, body: 'hi', created_at: '2026-12-02T00:00:00Z', user: {login: 'u', avatar_url: ''}},
    })
    getIssueComments.mockRejectedValue(new GitHubRateLimitError({resetAtMs: null, limit: 5000, isSignedIn: true}))
    const {result} = renderHook(() => useStore((state) => state))
    await act(() => {
      result.current.setSnackMessage(null)
      result.current.setRepository('pablo-mayrgundter', 'Share')
      result.current.setNotes([])
      result.current.setBody('hi')
    })
    const {getByTitle} = render(<ShareMock><NoteCardCreate isNote={false} noteNumber={1}/></ShareMock>)
    await act(async () => {
      fireEvent.click(getByTitle('Submit Comment'))
    })
    await waitFor(() => expect(result.current.snackMessage?.text)
      .toBe('Notes: GitHub\'s hourly API limit for your account (5,000 requests an hour) has been reached. ' +
        'It resets within the hour.'))
  })
})
