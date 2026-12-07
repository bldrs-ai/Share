import {useEffect, useState} from 'react'


/**
 * The landing prompt's typed demo (design/new/interface-shell.md §2.9):
 * the box starts on its placeholder, types and erases each example query
 * once, and ends on the placeholder for good. One pass only, so a visitor
 * who reads slowly is not chased by a loop.
 */


/** The questions the demo types, in order. */
export const DEMO_QUERIES = [
  'How many doors are on the second floor?',
  'Show me every wall thicker than 300 mm',
  'Hide the roof and cut a section through the stairs',
  'Which parts of this assembly are steel?',
]


/** How long the placeholder shows before the first query. */
const PLACEHOLDER_HOLD_MS = 3000


/** Per character typed. */
const TYPE_MS = 45


/** Per character erased. */
const ERASE_MS = 20


/** How long a whole query stays before it is erased. */
const QUERY_HOLD_MS = 1600


/**
 * The demo as a list of frames. `text` null is the placeholder; a string,
 * the empty one included, is an example query in progress (the caret shows
 * only then: the placeholder is not something a person types).
 *
 * @param {Array<string>} [queries]
 * @return {Array<{text: ?string, ms: number}>} each frame and how long it stays
 */
export function demoFrames(queries = DEMO_QUERIES) {
  const frames = [{text: null, ms: PLACEHOLDER_HOLD_MS}]
  queries.forEach((query) => {
    for (let n = 1; n <= query.length; n++) {
      frames.push({text: query.slice(0, n), ms: n === query.length ? QUERY_HOLD_MS : TYPE_MS})
    }
    for (let n = query.length - 1; n >= 0; n--) {
      frames.push({text: query.slice(0, n), ms: ERASE_MS})
    }
  })
  frames.push({text: null, ms: 0})
  return frames
}


/**
 * Plays the demo while `isEnabled`. Turning it off (the user focused the
 * box, or prefers reduced motion) ends it for the page: it does not start
 * over under someone who came back to the box.
 *
 * @param {boolean} isEnabled
 * @return {?string} the query text to draw, or null for the placeholder
 */
export function useTypedDemo(isEnabled) {
  const [text, setText] = useState(null)
  useEffect(() => {
    if (!isEnabled) {
      setText(null)
      return undefined
    }
    const frames = demoFrames()
    let index = 0
    let timer = null
    const step = () => {
      const frame = frames[index]
      setText(frame.text)
      index++
      if (index < frames.length) {
        timer = setTimeout(step, frame.ms)
      }
    }
    step()
    return () => clearTimeout(timer)
  }, [isEnabled])
  return text
}
