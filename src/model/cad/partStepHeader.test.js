/* eslint-disable no-magic-numbers */
import {MAX_PART_ENTRY_CHARS, PART_ENTRY_PREFIX, embedPartInStep, readPartFromStep} from './partStepHeader'


// The header SMLib's toStep writes, with a stand-in DATA section.
const SMLIB_STEP = [
  'ISO-10303-21;',
  'HEADER;',
  'FILE_DESCRIPTION((\'smlibwasm model\'),\'2;1\');',
  'FILE_NAME(\'\',\'2026-12-09T18:59:19\',(\'\'),(\'\'),\'smlibwasm\',\'smlibwasm (SMLib kernel)\',\'\');',
  'FILE_SCHEMA((\'AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }\'));',
  'ENDSEC;',
  'DATA;',
  '#1=CARTESIAN_POINT(\'\',(0.,0.,0.));',
  'ENDSEC;',
  'END-ISO-10303-21;',
  '',
].join('\n')

const BRACKET = {
  op: 'fillet', radius: 2, edges: 'parallelZ',
  child: {op: 'subtract', children: [
    {op: 'box', size: [60, 40, 8]},
    {op: 'cylinder', radius: 4, height: 20, translate: [-20, 0, 0]},
  ]},
}


/**
 * @param {string} entry the decoded FILE_DESCRIPTION string to put first
 * @return {string} SMLIB_STEP with it, escaped as Part 21 wants
 */
function withEntry(entry) {
  const literal = `'${entry.replace(/\\/g, '\\\\').replace(/'/g, '\'\'')}'`
  return SMLIB_STEP.replace('FILE_DESCRIPTION((', `FILE_DESCRIPTION((${literal},`)
}


describe('model/cad/partStepHeader', () => {
  it('keeps the part in the header and reads it back, leaving DATA as SMLib wrote it', () => {
    const {step, isEmbedded} = embedPartInStep(SMLIB_STEP, {name: 'Bracket', tree: BRACKET})
    expect(isEmbedded).toBe(true)
    expect(readPartFromStep(step)).toEqual({name: 'Bracket', tree: BRACKET})
    expect(step.slice(step.indexOf('DATA;'))).toBe(SMLIB_STEP.slice(SMLIB_STEP.indexOf('DATA;')))
    expect(step).toContain(`FILE_DESCRIPTION(('${PART_ENTRY_PREFIX}`)
    expect(step).toContain('\',\'smlibwasm model\'),\'2;1\');')
  })

  it('round-trips a name with quotes, backslashes and non-ASCII, as plain ASCII in the file', () => {
    const name = 'O\'Brien\\Ø 支架'
    const {step} = embedPartInStep(SMLIB_STEP, {name, tree: BRACKET})
    const header = step.slice(0, step.indexOf('ENDSEC;'))
    expect([...header].every((c) => c.charCodeAt(0) < 0x80)).toBe(true)
    expect(header).toContain('O\'\'Brien')
    expect(readPartFromStep(step)).toEqual({name, tree: BRACKET})
  })

  it('reads only the start of a file: the header is enough', () => {
    const {step} = embedPartInStep(SMLIB_STEP, {name: 'Bracket', tree: BRACKET})
    expect(readPartFromStep(step.slice(0, step.indexOf('DATA;')))).toEqual({name: 'Bracket', tree: BRACKET})
  })

  it('leaves a part too big for the header out, and the file as it was', () => {
    const points = Array.from({length: 1000}, (_, i) => [Math.cos(i) * 12.3456789, Math.sin(i) * 12.3456789])
    const tree = {op: 'union', children: Array.from({length: 20}, () => ({op: 'extrude', depth: 1, profile: {type: 'polygon', points}}))}
    expect(JSON.stringify(tree).length).toBeGreaterThan(MAX_PART_ENTRY_CHARS)
    expect(embedPartInStep(SMLIB_STEP, {name: 'Big', tree})).toEqual({step: SMLIB_STEP, isEmbedded: false})
  })

  it('leaves a file with no FILE_DESCRIPTION unchanged', () => {
    const step = SMLIB_STEP.replace(/FILE_DESCRIPTION.*\n/, '')
    expect(embedPartInStep(step, {name: 'X', tree: BRACKET})).toEqual({step, isEmbedded: false})
  })

  it('finds no part in a file it did not write, or one it refuses', () => {
    expect(readPartFromStep(SMLIB_STEP)).toBeNull()
    expect(readPartFromStep('not a step file')).toBeNull()
    // A tree partTree.js refuses: it is untrusted input, checked again.
    expect(readPartFromStep(withEntry(`${PART_ENTRY_PREFIX}{"name":"X","tree":{"op":"box","size":[1,1]}}`))).toBeNull()
    expect(readPartFromStep(withEntry(`${PART_ENTRY_PREFIX}{"name":"X","tree":{"op":"constructor"}}`))).toBeNull()
    expect(readPartFromStep(withEntry(`${PART_ENTRY_PREFIX}{"name":7,"tree":{"op":"box","size":[1,1,1]}}`))).toBeNull()
    expect(readPartFromStep(withEntry(`${PART_ENTRY_PREFIX}{not json`))).toBeNull()
    // A Part 21 directive this writer never emits marks the string as someone else's.
    const foreign = SMLIB_STEP.replace('FILE_DESCRIPTION((',
      `FILE_DESCRIPTION(('${PART_ENTRY_PREFIX}\\X2\\00D8\\X0\\{"name":"X","tree":{"op":"box","size":[1,1,1]}}',`)
    expect(readPartFromStep(foreign)).toBeNull()
    // An unterminated string.
    expect(readPartFromStep(SMLIB_STEP.replace('FILE_DESCRIPTION((\'smlibwasm model\')', 'FILE_DESCRIPTION((\'open'))).toBeNull()
  })

  it('reads the file as Part 21 tokens: nothing inside a comment or a string counts (codex on #2579)', () => {
    const tree = {op: 'box', size: [1, 2, 3]}
    const entry = `'${PART_ENTRY_PREFIX}{"name":"X","tree":${JSON.stringify(tree)}}'`
    // A commented-out record before the real one, which holds no part.
    const commented = SMLIB_STEP.replace('FILE_DESCRIPTION((', `/* FILE_DESCRIPTION((${entry}),'2;1'); */\nFILE_DESCRIPTION((`)
    expect(readPartFromStep(commented)).toBeNull()
    // ... and the writer puts its entry in the real record, not the comment.
    const written = embedPartInStep(commented, {name: 'Y', tree})
    expect(readPartFromStep(written.step)).toEqual({name: 'Y', tree})
    expect(written.step).toContain(`/* FILE_DESCRIPTION((${entry}),'2;1'); */`)
    // A name holding ENDSEC; or FILE_DESCRIPTION(( round-trips: neither ends or opens anything in a string.
    for (const name of ['ENDSEC;', 'FILE_DESCRIPTION((\'x\'', 'a */ b /* c']) {
      const {step, isEmbedded} = embedPartInStep(SMLIB_STEP, {name, tree})
      expect(isEmbedded).toBe(true)
      expect(readPartFromStep(step)).toEqual({name, tree})
    }
    // A comment between the list's strings, and around the parentheses.
    const spaced = SMLIB_STEP.replace('FILE_DESCRIPTION((\'smlibwasm model\')',
      `FILE_DESCRIPTION /* a */ ( /* b */ ( 'smlibwasm model' /* c */ , ${entry})`)
    expect(readPartFromStep(spaced)).toEqual({name: 'X', tree})
    // An unterminated comment ends the search.
    expect(readPartFromStep(`ISO-10303-21;\nHEADER;\n/* never closed FILE_DESCRIPTION((${entry}`)).toBeNull()
  })

  it('reads the entry after another tool\'s description, foreign escapes and all, but never from DATA', () => {
    const tree = {op: 'box', size: [1, 2, 3]}
    const entry = `'${PART_ENTRY_PREFIX}{"name":"X","tree":${JSON.stringify(tree)}}'`
    const later = SMLIB_STEP.replace('(\'smlibwasm model\')', `('other \\X2\\00D8\\X0\\ tool',${entry})`)
    expect(readPartFromStep(later)).toEqual({name: 'X', tree})
    const inData = SMLIB_STEP.replace('#1=CARTESIAN_POINT(\'\'', `#1=CARTESIAN_POINT(${entry}`)
    expect(readPartFromStep(inData)).toBeNull()
  })
})
