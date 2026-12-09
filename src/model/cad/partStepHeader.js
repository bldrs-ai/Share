import {partTreeError} from './partTree'


/**
 * A built part's source, kept in its own STEP file (create-320, #2576
 * follow-up; design/new/create-engine.md §"Tier 2: SMLib"): the part tree
 * cad.buildPart was given, so the assistant can read it back and build a
 * changed version, after a reload or in another chat.
 *
 * It rides in the header, as one more string of FILE_DESCRIPTION's list
 * (ISO 10303-21 §8.2.1: "an informal description of the contents"). That is
 * where other STEP tools expect free description and keep it, and it costs
 * the DATA section nothing: conway and every other reader still see SMLib's
 * records unchanged. The entry is
 *
 *   'bldrs-part/1:{"name":"Bracket","tree":{...}}'
 *
 * JSON with every character outside printable ASCII escaped as `\uXXXX`, so
 * the STEP string needs only Part 21's two escapes (`'` doubled, `\`
 * doubled) and no `\X2\` encoding. The reader accepts only that shape: any
 * other directive in the string, JSON that doesn't parse, or a tree
 * partTree.js refuses, and the file holds no part. A file is untrusted
 * input however it arrived (a download, a hand edit), so the tree is
 * checked again on read, exactly as a tree from the assistant is.
 */

export const PART_ENTRY_PREFIX = 'bldrs-part/1:'

/**
 * The most the header carries: a part over this (a tree of long polygons,
 * near the node and point caps) is still built and opened, just without its
 * source, and the build says `editable: false`. Sized by what cad.part can
 * hand back, not by STEP: the assistant registry refuses a tool result over
 * 32,000 characters (assist/registry.ts DEFAULT_MAX_RESULT_CHARS), so a
 * bigger tree would be kept here and never readable (codex on #2579).
 * cad.part's result is the entry's JSON (non-ASCII shorter, as raw
 * characters) plus a short wrapper and echo; cadTools.test.js reads the
 * largest part this allows through the real registry.
 */
export const MAX_PART_ENTRY_CHARS = 30000

/**
 * How much of a file's start a reader needs to find the entry: the cap plus
 * the rest of a header, with room for escapes.
 */
export const PART_HEADER_READ_BYTES = 2 * MAX_PART_ENTRY_CHARS

/**
 * @param {string} step a STEP file as SMLib's toStep writes it
 * @param {{name: string, tree: object}} part
 * @return {{step: string, isEmbedded: boolean}} the file with the entry in
 *   its header, or unchanged (isEmbedded false) when the part is too big or
 *   the header has no FILE_DESCRIPTION to add it to
 */
export function embedPartInStep(step, {name, tree}) {
  const json = JSON.stringify({name, tree}).replace(/[^\x20-\x7e]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) // eslint-disable-line no-magic-numbers
  const entry = `${PART_ENTRY_PREFIX}${json}`
  if (entry.length > MAX_PART_ENTRY_CHARS) {
    return {step, isEmbedded: false}
  }
  const at = descriptionListStart(step)
  if (at === null) {
    return {step, isEmbedded: false}
  }
  // First in the list, so a reader stopping at the first string finds it;
  // the writer's own description follows.
  const literal = `'${entry.replace(/\\/g, '\\\\').replace(/'/g, '\'\'')}'`
  const next = skipBlank(step, at)
  const separator = next !== null && step[next] === ')' ? '' : ','
  return {step: `${step.slice(0, at)}${literal}${separator}${step.slice(at)}`, isEmbedded: true}
}


/**
 * @param {string} text the start of a STEP file (at least its header)
 * @return {?{name: string, tree: object}} the part it was built from, or
 *   null when it holds none, or one this reader refuses
 */
export function readPartFromStep(text) {
  let i = descriptionListStart(text)
  // The list's strings, in order, until its closing parenthesis.
  while (i !== null && i < text.length) {
    i = skipBlank(text, i, true)
    if (i === null || text[i] !== '\'') {
      return null
    }
    const literal = readStringLiteral(text, i)
    if (literal === null) {
      return null
    }
    if (literal.value.startsWith(PART_ENTRY_PREFIX)) {
      return literal.isForeign ? null : parseEntry(literal.value.slice(PART_ENTRY_PREFIX.length))
    }
    i = literal.end
  }
  return null
}


/**
 * @param {string} json the entry after its prefix
 * @return {?{name: string, tree: object}}
 */
function parseEntry(json) {
  let value
  try {
    value = JSON.parse(json)
  } catch {
    return null
  }
  if (!value || typeof value !== 'object' || typeof value.name !== 'string' || partTreeError(value.tree) !== null) {
    return null
  }
  return {name: value.name, tree: value.tree}
}


/**
 * Where FILE_DESCRIPTION's list of strings starts (just past its two
 * opening parentheses), found by reading the file as Part 21 tokens from
 * the top: strings and `/* … *\/` comments are stepped over, so a
 * FILE_DESCRIPTION or an `ENDSEC;` inside either is not one (codex on
 * #2579: a commented-out record was matched, and a part named `ENDSEC;`
 * ended the header early). Only the HEADER section is searched.
 *
 * @param {string} text
 * @return {?number} the index, or null with no such record in the header
 */
function descriptionListStart(text) {
  let isInHeader = false
  let i = 0
  while (i < text.length) {
    i = skipBlank(text, i)
    if (i === null || i >= text.length) {
      return null
    }
    if (text[i] === '\'') {
      const literal = readStringLiteral(text, i)
      if (literal === null) {
        return null
      }
      i = literal.end
      continue
    }
    const word = /^[A-Z_][A-Z0-9_-]*/i.exec(text.slice(i, i + MAX_KEYWORD_CHARS))?.[0]
    if (!word) {
      i++
      continue
    }
    const upper = word.toUpperCase()
    if (upper === 'HEADER') {
      isInHeader = true
    } else if (upper === 'ENDSEC' && isInHeader) {
      return null
    } else if (upper === 'FILE_DESCRIPTION' && isInHeader) {
      const first = skipBlank(text, i + word.length)
      const second = first !== null && text[first] === '(' ? skipBlank(text, first + 1) : null
      return second !== null && text[second] === '(' ? second + 1 : null
    }
    i += word.length
  }
  return null
}

// Longer than any Part 21 keyword this reader looks for.
const MAX_KEYWORD_CHARS = 64


/**
 * @param {string} text
 * @param {number} start
 * @param {boolean} [isList] step over commas too, between a list's items
 * @return {?number} the next index that is not whitespace or a comment;
 *   null inside an unterminated comment
 */
function skipBlank(text, start, isList = false) {
  let i = start
  while (i < text.length) {
    if (/\s/.test(text[i]) || (isList && text[i] === ',')) {
      i++
    } else if (text.startsWith('/*', i)) {
      const close = text.indexOf('*/', i + 2)
      if (close < 0) {
        return null
      }
      i = close + 2
    } else {
      break
    }
  }
  return i
}


/**
 * A Part 21 string literal starting at `start` (its opening quote), decoding
 * only the two escapes the writer uses. Any other `\` directive (`\X2\`,
 * `\S\`, ...) is left as it is and marks the string foreign: one this
 * module didn't write, skipped over but never read as a part.
 *
 * @param {string} text
 * @param {number} start
 * @return {?{value: string, end: number, isForeign: boolean}} the value, the
 *   index past the closing quote; null for an unterminated string
 */
function readStringLiteral(text, start) {
  let value = ''
  let isForeign = false
  let i = start + 1
  while (i < text.length) {
    const c = text[i]
    if (c === '\'') {
      if (text[i + 1] === '\'') {
        value += '\''
        i += 2
        continue
      }
      return {value, end: i + 1, isForeign}
    }
    if (c === '\\' && text[i + 1] === '\\') {
      value += '\\'
      i += 2
      continue
    }
    if (c === '\\') {
      isForeign = true
    }
    value += c
    i++
  }
  return null
}
