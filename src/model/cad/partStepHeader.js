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
 * The most JSON the header carries: a part over this (a tree near its node
 * and point caps) is still built and opened, just without its source.
 */
export const MAX_PART_ENTRY_CHARS = 256 * 1024 // eslint-disable-line no-magic-numbers

/**
 * How much of a file's start a reader needs to find the entry: the cap plus
 * the rest of a header, with room for escapes.
 */
export const PART_HEADER_READ_BYTES = 2 * MAX_PART_ENTRY_CHARS

const FILE_DESCRIPTION = /FILE_DESCRIPTION\s*\(\s*\(/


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
  const header = headerOf(step)
  const match = header === null ? null : FILE_DESCRIPTION.exec(header)
  if (!match) {
    return {step, isEmbedded: false}
  }
  // First in the list, so a reader stopping at the first string finds it;
  // the writer's own description follows. The match is in the header's
  // slice, which starts at HEADER;.
  const at = step.indexOf('HEADER;') + match.index + match[0].length
  const literal = `'${entry.replace(/\\/g, '\\\\').replace(/'/g, '\'\'')}'`
  const rest = step.slice(at).trimStart()
  const separator = rest.startsWith(')') ? '' : ','
  return {step: `${step.slice(0, at)}${literal}${separator}${step.slice(at)}`, isEmbedded: true}
}


/**
 * @param {string} text the start of a STEP file (at least its header)
 * @return {?{name: string, tree: object}} the part it was built from, or
 *   null when it holds none, or one this reader refuses
 */
export function readPartFromStep(text) {
  const header = headerOf(text)
  const match = header === null ? null : FILE_DESCRIPTION.exec(header)
  if (!match) {
    return null
  }
  // The list's strings, in order, until its closing parenthesis.
  let i = match.index + match[0].length
  while (i < header.length) {
    while (/[\s,]/.test(header[i])) {
      i++
    }
    if (header[i] !== '\'') {
      return null
    }
    const literal = readStringLiteral(header, i)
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
 * @param {string} text
 * @return {?string} the HEADER section's body, or null without one
 */
function headerOf(text) {
  const start = text.indexOf('HEADER;')
  if (start < 0) {
    return null
  }
  const end = text.indexOf('ENDSEC;', start)
  return end < 0 ? null : text.slice(start, end)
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
