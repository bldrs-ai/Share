import React from 'react'
import {render, screen} from '@testing-library/react'
import {ThemeCtx} from '../../theme/Theme.fixture'
import NoteContent from './NoteContent'


const LONG_LINE = 'const deckGaugeCheckedAgainstTheStructuralDrawingsForEveryBeamBetweenGridLinesAAndFAtLevelThree = 20'
const LONG_URL = 'https://example.com/projects/very/long/path/segments/that/never/break/model.ifc?element=0123456789abcdef'
const MARKDOWN = [
  '```js',
  LONG_LINE,
  '```',
  '',
  `Inline \`${LONG_LINE}\` and ${LONG_URL}`,
  '',
  '| A | B | C | D | E | F |',
  '| - | - | - | - | - | - |',
  '| aaaaaaaaaaaaaaaaaaaa | bbbbbbbbbbbbbbbbbbbb | cccccccccccccccccccc | dddddddddddddddddddd | eeeeeeee | ffffffff |',
  '',
  '![wide](https://example.com/wide.png)',
].join('\n')


/**
 * @param {object} props NoteContent's props beyond the markdown
 * @return {HTMLElement} the content, rendered in a 240px container as a narrow panel is
 */
function renderNarrow(props) {
  render(
    <ThemeCtx>
      <div style={{width: '240px'}} data-testid='narrow'>
        <NoteContent markdownContent={MARKDOWN} {...props}/>
      </div>
    </ThemeCtx>)
  return screen.getByTestId('narrow')
}


describe('Notes/NoteContent in the new shell (hosted), #2586', () => {
  it('wraps a fenced code block inside the panel, in mono, and breaks its unbroken lines', () => {
    const container = renderNarrow({isHosted: true})
    const pre = container.querySelector('pre')
    expect(pre).toHaveTextContent(LONG_LINE)
    expect(pre).toHaveStyle({whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxWidth: '100%', fontFamily: 'monospace'})
  })

  it('wraps inline code the same way', () => {
    const container = renderNarrow({isHosted: true})
    const inline = [...container.querySelectorAll('code')].find((el) => el.closest('pre') === null)
    expect(inline).toHaveStyle({whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontFamily: 'monospace'})
  })

  it('lets the wrapper shrink, breaks a long URL, wraps wide table text and shrinks images', () => {
    const container = renderNarrow({isHosted: true})
    const content = screen.getByTestId('note-content')
    expect(content).toHaveStyle({minWidth: '0', maxWidth: '100%', overflowWrap: 'anywhere'})
    // Markdown here has no table extension, so a GitHub table arrives as a
    // paragraph of pipes: it wraps under the wrapper's rule. (The table rule
    // is for when a GFM plugin is added; see hostedContainSx.)
    expect(content).toHaveTextContent('aaaaaaaaaaaaaaaaaaaa | bbbbbbbbbbbbbbbbbbbb')
    expect(container.querySelector('img')).toHaveStyle({maxWidth: '100%'})
    // The URL is plain text in the wrapper, so the wrapper's rule breaks it.
    expect(content).toHaveTextContent(LONG_URL)
  })

  it('leaves the old shell\'s content alone', () => {
    const container = renderNarrow({isHosted: false})
    expect(screen.queryByTestId('note-content')).toBeNull()
    expect(container.querySelector('pre')).not.toHaveStyle({whiteSpace: 'pre-wrap'})
  })
})
