import {mentionMarkdown, parseMentions} from './chatMentions'


/**
 * The DOM side of the new shell's composer (MentionInput.jsx; design/new/
 * interface-shell.md "Follow-up G"): a contenteditable whose content is text
 * nodes, `<br>` line breaks and mention chips. A chip is an element marked
 * `data-mention-ref` and `contenteditable="false"`, so the browser treats it
 * as one character: the caret steps over it, and Backspace or Delete takes
 * it whole. Its label and ref live in attributes; its inner markup (the
 * cloned chip look, a screen-reader prefix) is never read back.
 *
 * The composer's value is the message text (chatMentions.js): `render` writes
 * a value into the editor, `serialize` reads one back out.
 */


/** The attribute that marks a chip and holds its ref. */
export const MENTION_REF_ATTR = 'data-mention-ref'

/** The attribute that holds a chip's label. */
export const MENTION_LABEL_ATTR = 'data-mention-label'

// Elements a browser may put in a contenteditable as a line of its own
// (Chrome wraps lines in <div> on some paste and undo paths).
const BLOCK_TAGS = new Set(['DIV', 'P', 'LI'])

// Space the browser puts in a contenteditable so a run of spaces shows.
const NBSP = /\u00A0/g


/**
 * @param {Node} node
 * @return {boolean} it is a mention chip
 */
export function isMentionNode(node) {
  return node?.nodeType === Node.ELEMENT_NODE && node.hasAttribute(MENTION_REF_ATTR)
}


/**
 * Read an editor (or a fragment of one, for a copy) back into message text.
 * A `<br>` is a line break, except the one a browser leaves as the last
 * child so an empty last line can hold the caret.
 *
 * @param {Node} root the editor, or a DocumentFragment
 * @return {string}
 */
export function serialize(root) {
  let out = ''
  const walk = (parent) => {
    const children = Array.from(parent.childNodes)
    children.forEach((node, index) => {
      if (node.nodeType === Node.TEXT_NODE) {
        out += node.nodeValue.replace(NBSP, ' ')
      } else if (isMentionNode(node)) {
        out += mentionMarkdown({
          label: node.getAttribute(MENTION_LABEL_ATTR) ?? '',
          ref: node.getAttribute(MENTION_REF_ATTR) ?? '',
        })
      } else if (node.nodeName === 'BR') {
        const isTrailing = parent === root && index === children.length - 1
        if (!isTrailing) {
          out += '\n'
        }
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        if (BLOCK_TAGS.has(node.nodeName) && out !== '' && !out.endsWith('\n')) {
          out += '\n'
        }
        walk(node)
      }
    })
  }
  walk(root)
  return out
}


/**
 * @param {Document} doc
 * @param {string} text plain text, which may hold line breaks
 * @return {Array<Node>} text nodes and `<br>`s
 */
function textNodes(doc, text) {
  const nodes = []
  text.split('\n').forEach((line, index) => {
    if (index > 0) {
      nodes.push(doc.createElement('br'))
    }
    if (line !== '') {
      nodes.push(doc.createTextNode(line))
    }
  })
  return nodes
}


/**
 * @param {string} text message text
 * @param {Function} makeChip `({label, ref}) => Element`
 * @param {Document} [doc]
 * @return {DocumentFragment} the text as editor content
 */
export function fragmentOf(text, makeChip, doc = document) {
  const fragment = doc.createDocumentFragment()
  for (const segment of parseMentions(text)) {
    if (segment.type === 'mention') {
      fragment.appendChild(makeChip(segment))
    } else {
      textNodes(doc, segment.text).forEach((node) => fragment.appendChild(node))
    }
  }
  // A last line break, or a chip at the very end, needs a <br> after it for
  // the caret to have somewhere to stand.
  const last = fragment.lastChild
  if (last && (last.nodeName === 'BR' || isMentionNode(last))) {
    fragment.appendChild(doc.createElement('br'))
  }
  return fragment
}


/**
 * Replace the editor's content with `text`.
 *
 * @param {Element} editor
 * @param {string} text
 * @param {Function} makeChip
 */
export function render(editor, text, makeChip) {
  editor.replaceChildren(fragmentOf(text, makeChip, editor.ownerDocument))
}


/**
 * @param {Element} editor
 * @return {Range} a collapsed range at the editor's end
 */
export function endRange(editor) {
  const range = editor.ownerDocument.createRange()
  range.selectNodeContents(editor)
  // Before a trailing caret <br>, so what is inserted is not after it.
  const last = editor.lastChild
  if (last?.nodeName === 'BR' && last.previousSibling) {
    range.setStartBefore(last)
  }
  range.collapse(false)
  return range
}


/**
 * @param {Element} editor
 * @param {Range|null} range
 * @return {boolean} the range lies inside the editor
 */
export function isRangeIn(editor, range) {
  return Boolean(range) && editor.contains(range.startContainer) && editor.contains(range.endContainer)
}


/**
 * Where a drop at a point lands: the text position under the pointer, as a
 * native text drag would place it.
 *
 * @param {Document} doc
 * @param {number} x client x
 * @param {number} y client y
 * @return {Range|null} null where the browser can't say
 */
export function rangeFromPoint(doc, x, y) {
  if (typeof doc.caretRangeFromPoint === 'function') {
    return doc.caretRangeFromPoint(x, y) ?? null
  }
  if (typeof doc.caretPositionFromPoint === 'function') {
    const position = doc.caretPositionFromPoint(x, y)
    if (!position) {
      return null
    }
    const range = doc.createRange()
    range.setStart(position.offsetNode, position.offset)
    range.collapse(true)
    return range
  }
  return null
}


/**
 * @param {Range} range collapsed
 * @return {{before: string, after: string}} the character either side of
 *   it, '' at an edge or next to a chip or line break
 */
function neighbours(range) {
  const {startContainer: node, startOffset: offset} = range
  if (node.nodeType === Node.TEXT_NODE) {
    return {
      before: offset > 0 ? node.nodeValue[offset - 1] : charOf(node.previousSibling, true),
      after: offset < node.nodeValue.length ? node.nodeValue[offset] : charOf(node.nextSibling, false),
    }
  }
  return {before: charOf(node.childNodes[offset - 1], true), after: charOf(node.childNodes[offset], false)}
}


/**
 * @param {Node|undefined} node
 * @param {boolean} fromEnd its last character, else its first
 * @return {string}
 */
function charOf(node, fromEnd) {
  if (node?.nodeType !== Node.TEXT_NODE || node.nodeValue === '') {
    return ''
  }
  return fromEnd ? node.nodeValue[node.nodeValue.length - 1] : node.nodeValue[0]
}


/**
 * Insert nodes at a range, keeping the browser's undo history where it can:
 * through `execCommand('insertHTML')` when the editor is focused and the
 * command is there (every browser Share supports), else (jsdom) by Range.
 * Either way the caret ends just after what was inserted.
 *
 * @param {Element} editor
 * @param {Range} range where
 * @param {DocumentFragment} fragment what
 * @return {void}
 */
export function insertFragment(editor, range, fragment) {
  const doc = editor.ownerDocument
  const selection = doc.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
  const holder = doc.createElement('div')
  holder.appendChild(fragment.cloneNode(true))
  let isDone = false
  if (doc.activeElement === editor && typeof doc.execCommand === 'function') {
    try {
      isDone = doc.execCommand('insertHTML', false, holder.innerHTML)
    } catch {
      isDone = false
    }
  }
  if (isDone) {
    return
  }
  const last = fragment.lastChild
  range.deleteContents()
  range.insertNode(fragment)
  if (last) {
    const after = doc.createRange()
    after.setStartAfter(last)
    after.collapse(true)
    selection.removeAllRanges()
    selection.addRange(after)
  }
}


/**
 * Insert a mention chip at a range, with a space either side where the text
 * there isn't already a space or an edge, so the chip never runs into a word
 * ("see|wall" becomes "see [chip] wall").
 *
 * @param {Element} editor
 * @param {Range} range collapsed
 * @param {Element} chip from the composer's chip maker
 */
export function insertMention(editor, range, chip) {
  const doc = editor.ownerDocument
  const {before, after} = neighbours(range)
  const fragment = doc.createDocumentFragment()
  if (before !== '' && !/\s/.test(before)) {
    fragment.appendChild(doc.createTextNode(' '))
  }
  fragment.appendChild(chip)
  if (after === '' || !/\s/.test(after)) {
    fragment.appendChild(doc.createTextNode(' '))
  }
  insertFragment(editor, range, fragment)
}
