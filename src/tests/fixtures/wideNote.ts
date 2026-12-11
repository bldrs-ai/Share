// A hosted Notes issue and comment whose markdown is wider than any panel
// (interface-200, #2586): a fenced code block with a long line, an inline
// code span, a long unbroken URL and hash, and a wide table. The MSW GitHub
// handlers (__mocks__/api-handlers-github.ts) add them to the home model's
// notes while this cookie is set, the way versionHistory's cookie advances
// the branch, so no other spec's issue list changes.
export const WIDE_NOTE_COOKIE = 'mockWideNote'

const LONG_LINE = 'const deckGaugeCheckedAgainstTheStructuralDrawingsForEveryBeamBetweenGridLinesAAndFAtLevelThree = 20'
const LONG_URL = 'https://example.com/projects/very/long/path/segments/that/never/break/and/keep/going/' +
  'on/and/on/model.ifc?element=0123456789abcdef0123456789abcdef0123456789abcdef'
const TABLE = [
  '| Level | Element | Gauge | Span | Load | Reviewer | Status | Remarks |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  '| Three | Beam B-17 | 20 | 7.5 m | 3.2 kN/m | Fixture reviewer | Checked | Between the two beams |',
].join('\n')

export const WIDE_NOTE = {
  id: 127,
  title: 'Wide content check',
  body: [
    'Code and links that must stay in the panel.',
    '',
    '```js',
    LONG_LINE,
    '```',
    '',
    `Inline \`${ LONG_LINE }\` and a URL ${ LONG_URL}`,
    '',
    TABLE,
  ].join('\n'),
}
export const WIDE_COMMENT_BODY = ['A comment with a block.', '', '```', LONG_LINE, '```', '', LONG_URL].join('\n')
