import {
  MENTION_LABEL_ATTR,
  MENTION_REF_ATTR,
  endRange,
  insertFragment,
  insertMention,
  insertionOf,
  isMentionNode,
  rangeText,
  render,
  serialize,
} from './mentionDom'


/**
 * A chip as the composer makes one, without its look.
 *
 * @param {object} mention
 * @return {HTMLElement}
 */
function makeChip({label, ref}) {
  const chip = document.createElement('span')
  chip.setAttribute('contenteditable', 'false')
  chip.setAttribute(MENTION_REF_ATTR, ref)
  chip.setAttribute(MENTION_LABEL_ATTR, label)
  // Inner text is never read back: a screen reader's prefix, the label.
  chip.textContent = `Element: ${label}`
  return chip
}


/**
 * @param {Node} node
 * @param {number} offset
 * @return {Range}
 */
function caretAt(node, offset) {
  const range = document.createRange()
  range.setStart(node, offset)
  range.collapse(true)
  return range
}


describe('Components/Bot/mentionDom', () => {
  let editor

  beforeEach(() => {
    editor = document.createElement('div')
    editor.setAttribute('contenteditable', 'true')
    document.body.appendChild(editor)
  })

  afterEach(() => {
    editor.remove()
  })

  it('writes words, chips and line breaks in, and reads the same text back', () => {
    const text = 'see [Wand-036](ref:e36) now\nand [Door](ref:e12) '
    render(editor, text, makeChip)
    const chips = Array.from(editor.childNodes).filter(isMentionNode)
    expect(chips.map((chip) => chip.getAttribute(MENTION_LABEL_ATTR))).toEqual(['Wand-036', 'Door'])
    expect(editor.querySelectorAll('br')).toHaveLength(1)
    expect(serialize(editor)).toBe(text)
  })

  it('gives a chip at the very end a caret <br>, which reads back as nothing', () => {
    render(editor, 'x [Door](ref:e12)', makeChip)
    expect(editor.lastChild.nodeName).toBe('BR')
    expect(serialize(editor)).toBe('x [Door](ref:e12)')
  })

  it('reads a browser\'s non-breaking spaces and block lines as plain text', () => {
    editor.innerHTML = 'a b<div>c</div>'
    expect(serialize(editor)).toBe('a b\nc')
  })

  it('inserts a mention at the caret between two words, spaced from both', () => {
    render(editor, 'before after', makeChip)
    insertMention(editor, caretAt(editor.firstChild, 'before'.length), makeChip({label: 'Wand-036', ref: 'e36'}))
    expect(serialize(editor)).toBe('before [Wand-036](ref:e36) after')
  })

  it('inserts inside a word with a space either side', () => {
    render(editor, 'seewall', makeChip)
    insertMention(editor, caretAt(editor.firstChild, 'see'.length), makeChip({label: 'W', ref: 'e1'}))
    expect(serialize(editor)).toBe('see [W](ref:e1) wall')
  })

  it('inserts at the end, with a space after so typing goes on after the chip', () => {
    render(editor, 'look at', makeChip)
    insertMention(editor, endRange(editor), makeChip({label: 'W', ref: 'e1'}))
    expect(serialize(editor)).toBe('look at [W](ref:e1) ')
    // The caret stands after what was inserted.
    const range = document.getSelection().getRangeAt(0)
    expect(range.collapsed).toBe(true)
    expect(editor.contains(range.startContainer)).toBe(true)
  })

  // A restored draft that ends in a chip or a line break has a caret <br>
  // after it; the end is before that <br>, so nothing lands after it (where
  // it would read back as one more line break).
  it('puts the end of a draft that ends in a chip before its caret <br>', () => {
    render(editor, 'see [W](ref:e1)', makeChip)
    insertFragment(editor, endRange(editor), insertionOf('x', makeChip))
    expect(serialize(editor)).toBe('see [W](ref:e1)x')
    insertMention(editor, endRange(editor), makeChip({label: 'D', ref: 'e2'}))
    expect(serialize(editor)).not.toContain('\n')
  })

  it('keeps exactly one line break when typing goes on after a draft that ends in one', () => {
    render(editor, 'one\n', makeChip)
    insertFragment(editor, endRange(editor), insertionOf('two', makeChip))
    expect(serialize(editor)).toBe('one\ntwo')
  })

  // An insert carries no caret <br> of its own: in the middle of text it
  // would read back as a second line break.
  it('inserts text that ends in a line break mid-line as one line break', () => {
    render(editor, 'leftright', makeChip)
    insertFragment(editor, caretAt(editor.firstChild, 'left'.length), insertionOf('pasted\n', makeChip))
    expect(serialize(editor)).toBe('leftpasted\nright')
  })

  // At the very end the inserted line break would be the editor's last child
  // and read back as nothing: a caret <br> goes after it.
  it('keeps a line break inserted at the very end, with a caret <br> after it', () => {
    render(editor, 'x', makeChip)
    insertFragment(editor, endRange(editor), insertionOf('a\n', makeChip))
    expect(serialize(editor)).toBe('xa\n')
    expect(editor.lastChild.nodeName).toBe('BR')
    expect(editor.lastChild.previousSibling.nodeName).toBe('BR')
    // Typing at the end goes on on the new line.
    insertFragment(editor, endRange(editor), insertionOf('b', makeChip))
    expect(serialize(editor)).toBe('xa\nb')
  })

  it('gives a chip inserted at the very end a caret <br>', () => {
    render(editor, 'x ', makeChip)
    insertFragment(editor, endRange(editor), insertionOf('[W](ref:e1)', makeChip))
    expect(serialize(editor)).toBe('x [W](ref:e1)')
    expect(editor.lastChild.nodeName).toBe('BR')
    expect(isMentionNode(editor.lastChild.previousSibling)).toBe(true)
  })

  describe('rangeText (what a copy or cut takes)', () => {
    /**
     * @param {Node} startNode
     * @param {number} startOffset
     * @param {Node} endNode
     * @param {number} endOffset
     * @return {Range}
     */
    function span(startNode, startOffset, endNode, endOffset) {
      const range = document.createRange()
      range.setStart(startNode, startOffset)
      range.setEnd(endNode, endOffset)
      return range
    }

    it('keeps a line break at the end of a selection inside the text', () => {
      render(editor, 'first\nsecond', makeChip)
      // "first" and the <br> after it.
      expect(rangeText(editor, span(editor.firstChild, 0, editor, 2))).toBe('first\n')
    })

    it('does not count the caret <br> of a select-all', () => {
      render(editor, 'first\n', makeChip)
      const all = document.createRange()
      all.selectNodeContents(editor)
      expect(rangeText(editor, all)).toBe('first\n')
    })

    it('adds no line break to a select-all that ends in a chip', () => {
      render(editor, 'abc [W](ref:e1)', makeChip)
      const all = document.createRange()
      all.selectNodeContents(editor)
      expect(rangeText(editor, all)).toBe('abc [W](ref:e1)')
    })

    it('leaves a selection that ends mid-text as it is', () => {
      render(editor, 'first\nsecond', makeChip)
      expect(rangeText(editor, span(editor.firstChild, 1, editor.lastChild, 3))).toBe('irst\nsec')
    })
  })

  // The browser deletes a contenteditable=false node whole (Backspace,
  // Delete); the text then has neither its label nor its ref.
  it('loses the whole mention, label and ref, when its node goes', () => {
    render(editor, 'a [Wand-036](ref:e36) b', makeChip)
    const chip = Array.from(editor.childNodes).find(isMentionNode)
    expect(chip.getAttribute('contenteditable')).toBe('false')
    chip.remove()
    expect(serialize(editor)).toBe('a  b')
  })
})
