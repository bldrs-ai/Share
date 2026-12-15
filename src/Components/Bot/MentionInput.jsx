import React, {ReactElement, useCallback, useEffect, useLayoutEffect, useRef} from 'react'
import {Box, Chip, useTheme} from '@mui/material'
import {ViewInArOutlined as ElementIcon} from '@mui/icons-material'
import {REF_CHIP_SX} from './RefChip'
import {
  MENTION_MIME,
  asMention,
  pendingMentionCount,
  subscribeMentionRequests,
  takeMentionRequests,
} from './chatMentions'
import {
  MENTION_LABEL_ATTR,
  MENTION_REF_ATTR,
  endRange,
  insertionOf,
  rangeText,
  insertFragment,
  insertMention,
  isRangeIn,
  rangeFromPoint,
  render,
  serialize,
} from './mentionDom'


/** How many lines the composer grows to before it scrolls. */
const MAX_LINES = 6

// InputBase's placeholder opacity per theme mode (MUI's own values), so the
// hint looks as the old field's did.
const PLACEHOLDER_OPACITY_LIGHT = 0.42
const PLACEHOLDER_OPACITY_DARK = 0.5

// What a screen reader says before a chip's label, so "Wand-036" in the
// middle of a sentence is announced as the element it is.
const SCREEN_READER_PREFIX = 'Element: '

// How long a mention request waits for the composer to be drawn: about a
// second at 60 frames a second, more than a sheet's slide-in takes.
const DRAW_WAIT_FRAMES = 60

// The usual visually-hidden recipe: read, not drawn.
const VISUALLY_HIDDEN = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  margin: '-1px',
  padding: '0',
  border: '0',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
}


/**
 * @param {Element} element
 * @return {boolean} it is laid out and not hidden. jsdom lays nothing out,
 *   and has no checkVisibility: there it counts as drawn.
 */
function isDrawn(element) {
  if (typeof element.checkVisibility === 'function') {
    return element.checkVisibility({visibilityProperty: true}) && element.getClientRects().length > 0
  }
  return true
}


/**
 * The new shell's message input (design/new/interface-shell.md §2.6 and
 * "Follow-up G", #2498): plain text that can also hold element mentions, as
 * chips with the look of the assistant's element chips (RefChip.jsx). A
 * selection chip dropped here lands at the insertion point under the pointer;
 * "Mention in chat" in the chip's card lands at the caret (chatMentions.js
 * `requestMention`). BotChat uses it only when hosted by the new shell: the
 * old shell keeps its InputBase.
 *
 * Why a contenteditable and not an `<input>` or `<textarea>`: a text field
 * can't hold an element, and drawing chips over a textarea's text would
 * leave the browser's own undo free to split a chip's label from its ref.
 * Here a chip is a `contenteditable="false"` node (mentionDom.js), which the
 * browser itself keeps whole: the caret steps over it, Backspace and Delete
 * take it, undo puts it back. Inserts go through `execCommand` so they are
 * on the browser's undo stack. IME composition, the caret and selection are
 * the browser's.
 *
 * It is uncontrolled while the user types: each edit is read back
 * (`serialize`) and handed to `onChange`, and a `value` from outside that
 * differs from the last one read (the draft on mount, a send's '', a paused
 * turn given back, another saved chat's draft) is written in (`render`).
 * React never re-renders its children, which would lose the caret.
 *
 * Like a text field, the element has a `value` property (the message text;
 * setting it replaces the content, and a `change` event after it reaches
 * `onChange`), and a `placeholder`
 * attribute, drawn while it is empty. Enter goes to `onKeyDown` (BotChat
 * sends); Shift+Enter is a new line. Paste is plain text, in which a
 * `[label](ref:…)` mention becomes a chip; a copy writes chips the same way,
 * so a chip copied and pasted back stays a chip.
 *
 * @property {string} value the message text, mentions as `[label](ref:…)`
 * @property {Function} onChange `(text) => void`
 * @property {Function} onKeyDown BotChat's, for Enter
 * @property {string} placeholder drawn while it is empty
 * @property {string} ariaLabel the field's accessible name
 * @property {object} [sx] the field's look, merged over its own
 * @return {ReactElement}
 */
export default function MentionInput({value, onChange, onKeyDown, placeholder, ariaLabel, sx = {}}) {
  const theme = useTheme()
  const editorRef = useRef(null)
  const templateRef = useRef(null)
  // What the editor holds, as text: null until the first render writes it.
  const heldValue = useRef(null)
  // The caret as it was last seen inside the editor, for a mention asked for
  // while focus was elsewhere (the card's "Mention in chat").
  const savedRange = useRef(null)
  const isPointerDown = useRef(false)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  const makeChip = useCallback(({label, ref}) => {
    const doc = editorRef.current?.ownerDocument ?? document
    const template = templateRef.current
    const chip = template ? template.cloneNode(true) : doc.createElement('span')
    chip.removeAttribute('aria-hidden')
    chip.setAttribute('contenteditable', 'false')
    chip.setAttribute(MENTION_REF_ATTR, ref)
    chip.setAttribute(MENTION_LABEL_ATTR, label)
    chip.setAttribute('data-testid', 'BotChat-MentionChip')
    chip.setAttribute('title', label)
    const prefix = doc.createElement('span')
    Object.assign(prefix.style, VISUALLY_HIDDEN)
    prefix.textContent = SCREEN_READER_PREFIX
    const labelEl = chip.querySelector('.MuiChip-label') ?? chip
    labelEl.replaceChildren(prefix, doc.createTextNode(label))
    return chip
  }, [])

  const emit = useCallback(() => {
    const text = serialize(editorRef.current)
    heldValue.current = text
    onChangeRef.current(text)
  }, [])

  // The caret, or the end when there is none in the editor.
  const caretRange = useCallback(() => {
    const editor = editorRef.current
    const selection = editor.ownerDocument.getSelection()
    const current = selection?.rangeCount ? selection.getRangeAt(0) : null
    if (isRangeIn(editor, current)) {
      return current
    }
    return isRangeIn(editor, savedRange.current) ? savedRange.current : endRange(editor)
  }, [])

  // A frame callback still waiting to insert requests, so an unmount can
  // cancel it.
  const waitingFrame = useRef(null)

  const insertRequested = useCallback(() => {
    const editor = editorRef.current
    if (!editor || pendingMentionCount() === 0) {
      return
    }
    // A phone's sheet mounts the composer before it is drawn, and Chrome
    // keeps neither a focus nor a caret in content it hasn't laid out: wait
    // for the frame it is on screen in (a bounded number of frames).
    if (!isDrawn(editor) && waitingFrame.current === null && typeof requestAnimationFrame === 'function') {
      let frames = 0
      const waitForDraw = () => {
        frames++
        if (isDrawn(editor) || frames >= DRAW_WAIT_FRAMES) {
          waitingFrame.current = null
          insertRequested()
        } else {
          waitingFrame.current = requestAnimationFrame(waitForDraw)
        }
      }
      waitingFrame.current = requestAnimationFrame(waitForDraw)
      return
    }
    if (waitingFrame.current !== null) {
      return
    }
    const requests = takeMentionRequests()
    const range = isRangeIn(editor, savedRange.current) ? savedRange.current : endRange(editor)
    isPointerDown.current = false
    editor.focus({preventScroll: true})
    let at = range
    for (const mention of requests) {
      if (mention.before || mention.after) {
        // A template (chatMentions.js#requestMention's `around`): its own
        // text either side, so insertMention's spacing is not added.
        const doc = editor.ownerDocument
        const fragment = doc.createDocumentFragment()
        if (mention.before) {
          fragment.appendChild(doc.createTextNode(mention.before))
        }
        fragment.appendChild(makeChip(mention))
        if (mention.after) {
          fragment.appendChild(doc.createTextNode(mention.after))
        }
        insertFragment(editor, at, fragment)
      } else {
        insertMention(editor, at, makeChip(mention))
      }
      at = caretRange()
    }
    // Where a focus that comes after this (the chat's own, once a phone's
    // sheet is drawn) puts the caret: after the mention.
    savedRange.current = at.cloneRange()
    emit()
  }, [caretRange, emit, makeChip])

  // A value from outside: write it in. A value this editor just read out is
  // what it already holds, so the caret and the undo history are left alone.
  useLayoutEffect(() => {
    const editor = editorRef.current
    if (value !== heldValue.current) {
      render(editor, value ?? '', makeChip)
      heldValue.current = value ?? ''
      // The saved caret was in the old content: a live Range collapses to
      // the start when that goes, and a focus from code would then put the
      // caret at the start of the new value instead of its end.
      savedRange.current = null
    }
  }, [value, makeChip])

  // `value`, as on a text field: some callers (and the shell's tests) read
  // or set the field's value without knowing which kind of field it is. As
  // on an <input>, setting it notifies no one by itself; a `change` event
  // after it does (React's own onChange covers only form fields).
  useLayoutEffect(() => {
    const editor = editorRef.current
    Object.defineProperty(editor, 'value', {
      configurable: true,
      get: () => serialize(editor),
      set: (text) => {
        render(editor, String(text ?? ''), makeChip)
        savedRange.current = null
      },
    })
    editor.addEventListener('change', emit)
    return () => {
      editor.removeEventListener('change', emit)
      delete editor.value
    }
  }, [emit, makeChip])

  useEffect(() => {
    const doc = editorRef.current.ownerDocument
    const noteCaret = () => {
      const selection = doc.getSelection()
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null
      if (isRangeIn(editorRef.current, range)) {
        savedRange.current = range.cloneRange()
      }
    }
    const pointerUp = () => {
      isPointerDown.current = false
    }
    doc.addEventListener('selectionchange', noteCaret)
    doc.addEventListener('pointerup', pointerUp)
    return () => {
      doc.removeEventListener('selectionchange', noteCaret)
      doc.removeEventListener('pointerup', pointerUp)
    }
  }, [])

  // "Mention in chat": the requests made while this was closed, then each
  // new one.
  useEffect(() => {
    if (pendingMentionCount() > 0) {
      insertRequested()
    }
    const unsubscribe = subscribeMentionRequests(insertRequested)
    return () => {
      unsubscribe()
      if (waitingFrame.current !== null) {
        cancelAnimationFrame(waitingFrame.current)
        waitingFrame.current = null
      }
    }
  }, [insertRequested])

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      if (event.shiftKey) {
        const doc = editorRef.current.ownerDocument
        let isDone = false
        try {
          isDone = doc.execCommand('insertLineBreak')
        } catch {
          isDone = false
        }
        if (!isDone) {
          insertFragment(editorRef.current, caretRange(), insertionOf('\n', makeChip, doc))
        }
        emit()
        return
      }
    }
    onKeyDown?.(event)
  }

  const handlePaste = (event) => {
    event.preventDefault()
    const text = event.clipboardData?.getData('text/plain') ?? ''
    if (text === '') {
      return
    }
    const editor = editorRef.current
    insertFragment(editor, caretRange(), insertionOf(text, makeChip, editor.ownerDocument))
    emit()
  }

  const handleCopy = (event, isCut) => {
    const editor = editorRef.current
    const selection = editor.ownerDocument.getSelection()
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null
    if (!isRangeIn(editor, range) || range.collapsed || !event.clipboardData) {
      return
    }
    event.preventDefault()
    event.clipboardData.setData('text/plain', rangeText(editor, range))
    if (isCut) {
      let isDone = false
      try {
        isDone = editor.ownerDocument.execCommand('delete')
      } catch {
        isDone = false
      }
      if (!isDone) {
        range.deleteContents()
      }
      emit()
    }
  }

  // A selection chip's drag (MENTION_MIME), or text dragged in from
  // elsewhere, which lands as plain text. Files are left to the page's own
  // drop handling (opening a model).
  const accepts = (dataTransfer) => {
    const types = Array.from(dataTransfer?.types ?? [])
    return types.includes(MENTION_MIME) || (types.includes('text/plain') && !types.includes('Files'))
  }

  const handleDragOver = (event) => {
    if (!accepts(event.dataTransfer)) {
      return
    }
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    // The caret follows the pointer, as it does for a native text drag.
    const editor = editorRef.current
    const range = rangeFromPoint(editor.ownerDocument, event.clientX, event.clientY)
    if (isRangeIn(editor, range)) {
      if (editor.ownerDocument.activeElement !== editor) {
        isPointerDown.current = true
        editor.focus({preventScroll: true})
      }
      const selection = editor.ownerDocument.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    }
  }

  const handleDrop = (event) => {
    if (!accepts(event.dataTransfer)) {
      return
    }
    event.preventDefault()
    const editor = editorRef.current
    const pointed = rangeFromPoint(editor.ownerDocument, event.clientX, event.clientY)
    const range = isRangeIn(editor, pointed) ? pointed : caretRange()
    isPointerDown.current = true
    editor.focus({preventScroll: true})
    isPointerDown.current = false
    const types = Array.from(event.dataTransfer.types ?? [])
    if (types.includes(MENTION_MIME)) {
      let mention = null
      try {
        mention = asMention(JSON.parse(event.dataTransfer.getData(MENTION_MIME)))
      } catch {
        mention = null
      }
      if (mention) {
        insertMention(editor, range, makeChip(mention))
        emit()
      }
      return
    }
    const text = event.dataTransfer.getData('text/plain')
    if (text) {
      insertFragment(editor, range, insertionOf(text, makeChip, editor.ownerDocument))
      emit()
    }
  }

  // A focus from code (`/`, the bld chip, a mention) puts the caret back
  // where it was, else at the end, as a text field's does; a click places it
  // where it lands.
  const handleFocus = () => {
    const editor = editorRef.current
    if (isPointerDown.current) {
      return
    }
    const doc = editor.ownerDocument
    const place = () => {
      if (doc.activeElement !== editor) {
        return
      }
      const range = isRangeIn(editor, savedRange.current) ? savedRange.current : endRange(editor)
      const selection = doc.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    }
    place()
    // Chrome's focus() on a contenteditable puts the caret at its start
    // after the focus event has run; place it again once that's done.
    queueMicrotask(place)
  }

  const isEmpty = (value ?? '') === ''
  return (
    <>
      <Box
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        role='textbox'
        aria-multiline='true'
        aria-label={ariaLabel}
        aria-placeholder={placeholder}
        placeholder={placeholder}
        tabIndex={0}
        data-empty={isEmpty ? 'true' : 'false'}
        onInput={emit}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onCopy={(event) => handleCopy(event, false)}
        onCut={(event) => handleCopy(event, true)}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        onFocus={handleFocus}
        onPointerDown={() => {
          isPointerDown.current = true
        }}
        sx={{
          'position': 'relative',
          'flex': '1 1 auto',
          'minWidth': 0,
          'outline': 'none',
          'whiteSpace': 'pre-wrap',
          'overflowWrap': 'anywhere',
          'overflowY': 'auto',
          'cursor': 'text',
          // InputBase's own padding and one line's height, so the field is
          // the same size as before until a second line is typed.
          'py': 0.5,
          'minHeight': '1lh',
          'maxHeight': `calc(${MAX_LINES} * 1lh)`,
          '&[data-empty="true"]::before': {
            content: 'attr(placeholder)',
            position: 'absolute',
            pointerEvents: 'none',
            // InputBase's placeholder: the ink, lightened as MUI does.
            color: 'currentColor',
            opacity: theme.palette.mode === 'light' ? PLACEHOLDER_OPACITY_LIGHT : PLACEHOLDER_OPACITY_DARK,
          },
          ...sx,
        }}
        data-testid='BotChat-MentionInput'
      />
      {/* The chip each mention is cloned from: the assistant's chip, drawn
          once so its styles are on the page. */}
      <Box sx={{display: 'none'}} aria-hidden='true'>
        <Chip
          ref={templateRef}
          component='span'
          size='small'
          variant='outlined'
          icon={<ElementIcon/>}
          label=''
          aria-hidden='true'
          sx={REF_CHIP_SX}
        />
      </Box>
    </>
  )
}
