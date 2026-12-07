import {MENTION_LABEL_ATTR, MENTION_REF_ATTR, endRange, insertMention, isMentionNode, render, serialize} from './mentionDom'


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
