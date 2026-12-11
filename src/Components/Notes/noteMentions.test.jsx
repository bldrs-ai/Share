import React from 'react'
import {fireEvent, render, screen} from '@testing-library/react'
import useStore from '../../store/useStore'
import {ThemeCtx} from '../../theme/Theme.fixture'
import {registerSelectionFunnel} from '../../tools/selectionFunnel'
import {loadFixture, makeStoreFunnel} from '../../tools/tools.fixture'
import {MENTION_MIME} from '../Bot/chatMentions'
import NoteContent from './NoteContent'
import {
  insertMentionText,
  isMentionDrag,
  mentionDropHandlers,
  mentionOfDrop,
  noteLinkUri,
  requestNoteMention,
  resetNoteMentionRequests,
  subscribeNoteMentionRequests,
  takeNoteMentionRequests,
} from './noteMentions'


jest.mock('../../viewer/ShareViewer', () => ({}))
jest.mock('postprocessing', () => ({BlendFunction: {SCREEN: 1}}))


const WALL = {label: 'Wall A', ref: 'e100'}
const MENTION = '[Wall A](ref:e100)'


/**
 * @param {object} data by type
 * @return {object} a DataTransfer stand-in
 */
function transfer(data) {
  return {types: Object.keys(data), getData: (type) => data[type] ?? '', dropEffect: 'none'}
}


describe('Components/Notes/noteMentions', () => {
  describe('insertMentionText', () => {
    it('puts the mention at the caret, spaced from the words either side', () => {
      expect(insertMentionText('before after', 7, 7, WALL))
        .toEqual({text: `before ${MENTION} after`, caret: `before ${MENTION} `.length})
      expect(insertMentionText('beforeafter', 6, 6, WALL).text).toBe(`before ${MENTION} after`)
    })

    it('replaces a selection, and goes at the end without a caret', () => {
      expect(insertMentionText('a XX b', 2, 4, WALL).text).toBe(`a ${MENTION} b`)
      expect(insertMentionText('ends here', null, null, WALL).text).toBe(`ends here ${MENTION}`)
      expect(insertMentionText('', null, null, WALL)).toEqual({text: MENTION, caret: MENTION.length})
    })
  })

  describe('drops', () => {
    it('takes only a selection chip\'s drag, and only a well-formed mention', () => {
      expect(isMentionDrag(transfer({[MENTION_MIME]: '{}'}))).toBe(true)
      expect(isMentionDrag(transfer({'text/plain': 'x'}))).toBe(false)
      expect(mentionOfDrop(transfer({[MENTION_MIME]: JSON.stringify(WALL)}))).toEqual(WALL)
      expect(mentionOfDrop(transfer({[MENTION_MIME]: JSON.stringify({label: 'x', ref: '123'})}))).toBeNull()
      expect(mentionOfDrop(transfer({[MENTION_MIME]: 'not json'}))).toBeNull()
    })

    it('inserts at the field\'s caret on a drop, and leaves other drags alone', () => {
      let value = 'see  here'
      const setValue = jest.fn((text) => {
        value = text
      })
      const {onDragOver, onDrop} = mentionDropHandlers(() => value, setValue)
      const field = {selectionStart: 4, selectionEnd: 4, focus: jest.fn(), setSelectionRange: jest.fn()}
      const other = {dataTransfer: transfer({'text/plain': 'x'}), preventDefault: jest.fn(), currentTarget: field}
      onDragOver(other)
      onDrop(other)
      expect(other.preventDefault).not.toHaveBeenCalled()
      expect(setValue).not.toHaveBeenCalled()

      const drop = {
        dataTransfer: transfer({[MENTION_MIME]: JSON.stringify(WALL)}), preventDefault: jest.fn(), currentTarget: field,
      }
      onDragOver(drop)
      expect(drop.preventDefault).toHaveBeenCalled()
      expect(drop.dataTransfer.dropEffect).toBe('copy')
      onDrop(drop)
      expect(value).toBe(`see ${MENTION} here`)
    })
  })

  describe('noteLinkUri', () => {
    it('keeps a well-formed ref, drops a malformed one, and filters the rest as before', () => {
      expect(noteLinkUri('ref:e100')).toBe('ref:e100')
      expect(noteLinkUri('ref:123')).toBe('')
      expect(noteLinkUri('https://example.com/x')).toBe('https://example.com/x')
      expect(noteLinkUri('javascript:alert(1)')).toBe('javascript:void(0)')
    })
  })

  describe('new-issue requests', () => {
    beforeEach(() => {
      resetNoteMentionRequests()
    })

    it('waits until taken, once, and tells listeners', () => {
      const listener = jest.fn()
      const unsubscribe = subscribeNoteMentionRequests(listener)
      expect(requestNoteMention(WALL)).toBe(true)
      expect(requestNoteMention({label: '', ref: 'e1'})).toBe(false)
      expect(listener).toHaveBeenCalledTimes(1)
      expect(takeNoteMentionRequests()).toEqual([WALL])
      expect(takeNoteMentionRequests()).toEqual([])
      unsubscribe()
    })
  })

  describe('a saved note\'s mention', () => {
    let unregister

    beforeEach(async () => {
      await loadFixture()
      useStore.setState({isModelReady: true})
      unregister = registerSelectionFunnel(makeStoreFunnel())
    })

    afterEach(() => {
      unregister()
    })

    it('is the element\'s chip in the hosted Notes, and selects the element', () => {
      render(<NoteContent markdownContent={`About ${MENTION}, here.`} isHosted/>, {wrapper: ThemeCtx})
      const chip = screen.getByTestId('BotChat-RefChip')
      expect(chip).toHaveTextContent('Wall A')
      expect(chip).toHaveAttribute('data-ref', 'e100')
      fireEvent.click(chip)
      expect(useStore.getState().selectedElements.map(String)).toEqual(['100'])
    })

    it('is an inert chip, not an error, for a ref the model doesn\'t have', () => {
      render(<NoteContent markdownContent='[Gone](ref:e999999)' isHosted/>, {wrapper: ThemeCtx})
      expect(screen.getByTestId('BotChat-RefChip-Disabled')).toHaveTextContent('Gone')
      expect(screen.queryByTestId('BotChat-RefChip')).toBeNull()
    })

    it('is plain text when the ref is malformed', () => {
      render(<NoteContent markdownContent='[Odd](ref:123)' isHosted/>, {wrapper: ThemeCtx})
      expect(screen.queryByTestId('BotChat-RefChip')).toBeNull()
      expect(screen.queryByTestId('BotChat-RefChip-Disabled')).toBeNull()
      expect(screen.getByText('Odd')).toBeInTheDocument()
    })

    // The old shell's Notes are unchanged: no chip. Its react-markdown
    // turns the unknown `ref:` scheme into `javascript:void(0)`, which React
    // warns about; that warning is the old shell's, diverted and checked.
    it('is no chip outside the hosted Notes', () => {
      const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)
      render(<NoteContent markdownContent={MENTION}/>, {wrapper: ThemeCtx})
      expect(error).toHaveBeenCalledWith(expect.stringContaining('javascript: URLs'), expect.anything(), expect.anything())
      error.mockRestore()
      expect(screen.queryByTestId('BotChat-RefChip')).toBeNull()
      expect(screen.queryByTestId('BotChat-RefChip-Disabled')).toBeNull()
      expect(screen.getByText('Wall A')).toBeInTheDocument()
    })
  })
})
