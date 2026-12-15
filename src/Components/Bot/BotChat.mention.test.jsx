import React from 'react'
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import useStore from '../../store/useStore'
import {ThemeCtx} from '../../theme/Theme.fixture'
import {registerSelectionFunnel} from '../../tools/selectionFunnel'
import {loadFixture, makeStoreFunnel} from '../../tools/tools.fixture'
import BotChat from './BotChat'
import {requestMention, resetMentionRequests} from './chatMentions'
import {resetAssistDrafts} from './assistDraft'
import {assistChat, resetAssistChat} from './assistState'


jest.mock('../../viewer/ShareViewer', () => ({}))
jest.mock('postprocessing', () => ({BlendFunction: {SCREEN: 1}}))
// Signed out and settled, as the shell's chat tests have it.
const mockAuth = {isAuthenticated: false, isLoading: false, user: null, getAccessTokenSilently: () => Promise.resolve('t')}
jest.mock('../../Auth0/Auth0Proxy', () => ({
  ...jest.requireActual('../../Auth0/Auth0Proxy'),
  useAuth0: () => mockAuth,
}))
// What a send hands the assistant: the text it would send, caught here.
const mockSubmitTurn = jest.fn(() => Promise.resolve())
jest.mock('./assistForward', () => ({
  ...jest.requireActual('./assistForward'),
  submitTurn: (text) => mockSubmitTurn(text),
}))
jest.mock('../../tools/assistRuntime', () => ({loadAssistRuntime: () => Promise.reject(new Error('not in these tests'))}))


const WALL = {label: 'Wall A', ref: 'e100'}


/** @return {object} the render of the new shell's chat body */
function renderHosted() {
  return render(<BotChat isHosted/>, {wrapper: ThemeCtx})
}


/** @return {HTMLElement} the composer */
function composer() {
  return screen.getByRole('textbox', {name: 'Message the assistant'})
}


/**
 * Put the document's caret in the composer, as a click there would.
 *
 * @param {Node} node
 * @param {number} offset
 */
function placeCaret(node, offset) {
  const range = document.createRange()
  range.setStart(node, offset)
  range.collapse(true)
  const selection = document.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
}


/**
 * Select from the composer's start to a child boundary, as a drag would.
 *
 * @param {HTMLElement} editor
 * @param {number} childIndex
 */
function selectFromStartTo(editor, childIndex) {
  const range = document.createRange()
  range.setStart(editor, 0)
  range.setEnd(editor, childIndex)
  const selection = document.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
}


/**
 * Type into the composer as the browser does: the text lands in the editor
 * and an input event follows.
 *
 * @param {string} text appended at the end
 */
function typeAtEnd(text) {
  const editor = composer()
  const last = editor.lastChild
  const node = document.createTextNode(text)
  if (last?.nodeName === 'BR') {
    editor.insertBefore(node, last)
  } else {
    editor.appendChild(node)
  }
  fireEvent.input(editor)
}


describe('BotChat, hosted: element mentions (#2498)', () => {
  let unregister

  beforeEach(async () => {
    jest.clearAllMocks()
    resetAssistChat()
    resetAssistDrafts()
    resetMentionRequests()
    await loadFixture()
    unregister = registerSelectionFunnel(makeStoreFunnel())
    useStore.setState({isModelReady: true})
  })

  afterEach(() => {
    cleanup()
    unregister()
  })

  it('inserts a requested mention at the end as a chip, and focuses the composer', () => {
    renderHosted()
    typeAtEnd('look at')
    act(() => {
      requestMention(WALL)
    })
    const chip = within(composer()).getByTestId('BotChat-MentionChip')
    expect(chip).toHaveAttribute('contenteditable', 'false')
    expect(chip).toHaveAttribute('data-mention-ref', 'e100')
    expect(chip).toHaveTextContent('Wall A')
    expect(composer().value).toBe('look at [Wall A](ref:e100) ')
    expect(document.activeElement).toBe(composer())
  })

  it('inserts a template around a requested mention, as one piece, caret after it', () => {
    renderHosted()
    act(() => {
      requestMention(WALL, {before: 'Edit ', after: ': '})
    })
    expect(composer().value).toBe('Edit [Wall A](ref:e100): ')
    typeAtEnd('move it up')
    fireEvent.keyDown(composer(), {key: 'Enter'})
    expect(mockSubmitTurn).toHaveBeenCalledWith('Edit [Wall A](ref:e100): move it up')
  })

  it('takes a mention asked for while it was closed, once it mounts', () => {
    act(() => {
      requestMention(WALL)
    })
    renderHosted()
    expect(within(composer()).getByTestId('BotChat-MentionChip')).toHaveAttribute('data-mention-ref', 'e100')
  })

  it('keeps the chip in the draft across a close and reopen', () => {
    const {unmount} = renderHosted()
    typeAtEnd('see')
    act(() => {
      requestMention(WALL)
    })
    unmount()
    renderHosted()
    const chip = within(composer()).getByTestId('BotChat-MentionChip')
    expect(chip).toHaveAttribute('data-mention-label', 'Wall A')
    expect(composer().value).toBe('see [Wall A](ref:e100) ')
  })

  it('sends the mention to the assistant as its ref: link, and empties the composer', () => {
    renderHosted()
    typeAtEnd('hide')
    act(() => {
      requestMention(WALL)
    })
    typeAtEnd('please')
    fireEvent.keyDown(composer(), {key: 'Enter'})
    expect(mockSubmitTurn).toHaveBeenCalledWith('hide [Wall A](ref:e100) please')
    expect(composer().value).toBe('')
    expect(within(composer()).queryByTestId('BotChat-MentionChip')).toBeNull()
  })

  it('makes Shift+Enter a new line, not a send', () => {
    renderHosted()
    typeAtEnd('one')
    fireEvent.keyDown(composer(), {key: 'Enter', shiftKey: true})
    typeAtEnd('two')
    expect(mockSubmitTurn).not.toHaveBeenCalled()
    expect(composer().value).toBe('one\ntwo')
  })

  // The fallback when the browser has no insertLineBreak command (jsdom).
  it('makes Shift+Enter in the middle of a line one line break', () => {
    renderHosted()
    typeAtEnd('onetwo')
    placeCaret(composer().firstChild, 'one'.length)
    fireEvent.keyDown(composer(), {key: 'Enter', shiftKey: true})
    expect(composer().value).toBe('one\ntwo')
  })

  it('pastes text that ends in a line break between two words as one line break', () => {
    renderHosted()
    typeAtEnd('leftright')
    placeCaret(composer().firstChild, 'left'.length)
    fireEvent.paste(composer(), {clipboardData: {getData: () => 'pasted\n'}})
    expect(composer().value).toBe('leftpasted\nright')
  })

  it('pastes text that ends in a line break at the end, with the caret on the new line', () => {
    renderHosted()
    typeAtEnd('x')
    placeCaret(composer().firstChild, 1)
    fireEvent.paste(composer(), {clipboardData: {getData: () => 'a\n'}})
    expect(composer().value).toBe('xa\n')
    typeAtEnd('b')
    expect(composer().value).toBe('xa\nb')
  })

  // Another chat's draft (or any value from outside) replaces the content:
  // a focus from code then starts at its end, not where the old caret was.
  it('puts the caret at the end of a new value when focused from code', () => {
    renderHosted()
    typeAtEnd('onetwo')
    act(() => composer().focus())
    placeCaret(composer().firstChild, 'one'.length)
    act(() => document.dispatchEvent(new Event('selectionchange')))
    act(() => composer().blur())
    act(() => {
      composer().value = 'see [Wall A](ref:e100)'
    })
    act(() => composer().focus())
    fireEvent.paste(composer(), {clipboardData: {getData: () => 'x'}})
    expect(composer().value).toBe('see [Wall A](ref:e100)x')
  })

  // A selection that ends just after a line break takes the break with it,
  // so a paste puts back what a cut took.
  it('copies a line with its line break', () => {
    renderHosted()
    act(() => {
      composer().value = 'first\nsecond'
    })
    selectFromStartTo(composer(), 2)
    const setData = jest.fn()
    fireEvent.copy(composer(), {clipboardData: {setData}})
    expect(setData).toHaveBeenCalledWith('text/plain', 'first\n')
    expect(composer().value).toBe('first\nsecond')
  })

  it('cuts a line with its line break, onto the clipboard', () => {
    renderHosted()
    act(() => {
      composer().value = 'first\nsecond'
    })
    selectFromStartTo(composer(), 2)
    const setData = jest.fn()
    fireEvent.cut(composer(), {clipboardData: {setData}})
    expect(setData).toHaveBeenCalledWith('text/plain', 'first\n')
    expect(composer().value).toBe('second')
  })

  it('pastes plain text, with a pasted mention as a chip', () => {
    renderHosted()
    act(() => composer().focus())
    fireEvent.paste(composer(), {clipboardData: {getData: () => 'a <b>x</b> [Wall A](ref:e100)'}})
    expect(composer().value).toBe('a <b>x</b> [Wall A](ref:e100)')
    expect(composer().querySelector('b')).toBeNull()
    expect(within(composer()).getByTestId('BotChat-MentionChip')).toBeInTheDocument()
  })

  it('draws a sent mention as the assistant\'s element chip, which selects its element', () => {
    act(() => assistChat.update((chat) => ({
      ...chat,
      messages: [{id: 'u1', kind: 'user', text: 'what is [Wall A](ref:e100)?'}],
    })))
    renderHosted()
    const bubble = screen.getAllByTestId('HostedMessage').find((node) => node.dataset.author === 'user')
    const chip = within(bubble).getByTestId('BotChat-RefChip')
    expect(chip).toHaveAttribute('data-ref', 'e100')
    expect(chip).toHaveTextContent('Wall A')
    expect(bubble.textContent).not.toContain('ref:')
    fireEvent.click(chip)
    expect(useStore.getState().selectedElements).toEqual(['100'])
  })
})
