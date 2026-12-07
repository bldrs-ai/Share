import fs from 'fs'
import {checkPart21Parse, lineAt} from './part21Check'


const FIXTURES = 'src/tests/fixtures/createFromText'
const STEP = fs.readFileSync(`${FIXTURES}/block.step`, 'utf8')
const IFC = fs.readFileSync(`${FIXTURES}/wall.ifc`, 'utf8')


/**
 * @param {string} text
 * @return {object} checkPart21Parse's answer
 */
function check(text) {
  return checkPart21Parse(new TextEncoder().encode(text))
}


/**
 * @param {string} text
 * @param {string} from must occur once
 * @param {string} to
 * @return {string}
 */
function edit(text, from, to) {
  expect(text.split(from)).toHaveLength(2)
  return text.replace(from, to)
}


describe('engine/part21Check', () => {
  it('passes the STEP block and the IFC wall, counting their entities', () => {
    expect(check(STEP)).toEqual({ok: true, format: 'step', entities: 171})
    expect(check(IFC)).toEqual({ok: true, format: 'ifc', entities: 30})
  })

  // Files Share opens today must pass, or the check would refuse what loads.
  it.each([
    ['src/tests/fixtures/twoRootShells.step', 'step'],
    ['src/tests/fixtures/sameIdentityShells.step', 'step'],
    ['public/index.ifc', 'ifc'],
    ['src/tests/fixtures/storeyQuantities.ifc', 'ifc'],
  ])('passes %s, which loads', (path, format) => {
    expect(checkPart21Parse(new Uint8Array(fs.readFileSync(path)))).toEqual(
      expect.objectContaining({ok: true, format}))
  })

  // The preview's report (#2514): a header error reached the user as a
  // failed load. Here it is conway's own reason, before anything opens.
  it('gives conway\'s reason for a header it cannot read', () => {
    const result = check(edit(STEP, 'FILE_NAME(\'block.step\'', 'FILE_NAME(block.step'))
    expect(result).toEqual(expect.objectContaining({ok: false, stage: 'header'}))
    expect(result.message).toMatch(/STEP header syntax error at byte \d+/)
  })

  it('points at the line of a syntax error in DATA', () => {
    const broken = edit(STEP, '#20=CARTESIAN_POINT(\'\',(40.0,0.0,0.0));', '#20=CARTESIAN_POINT(\'\',(40.0,0.0,0.0);')
    const result = check(broken)
    expect(result).toEqual(expect.objectContaining({ok: false, format: 'step', stage: 'data',
      message: 'DATA section syntax error'}))
    expect(result.excerpt).toMatch(/^#2\d=/)
    expect(broken.split('\n')[result.line - 1]).toBe(result.excerpt)
  })

  it.each([
    ['too few arguments', '#34=IFCRECTANGLEPROFILEDEF(.AREA.,\'Wall profile\',#33,5.,0.2);',
      '#34=IFCRECTANGLEPROFILEDEF(.AREA.,\'Wall profile\',#33,5.);',
      {id: 34, type: 'IFCRECTANGLEPROFILEDEF', attribute: 'YDim'}, /too few fields/],
    ['a reference to a missing record', '#35=IFCEXTRUDEDAREASOLID(#34,#9,#7,3.);',
      '#35=IFCEXTRUDEDAREASOLID(#99,#9,#7,3.);',
      {id: 35, type: 'IFCEXTRUDEDAREASOLID', attribute: 'SweptArea'}, /#99 is not in the index/],
  ])('names the entity and attribute for %s', (_, from, to, where, message) => {
    const result = check(edit(IFC, from, to))
    expect(result).toEqual(expect.objectContaining({ok: false, stage: 'entities'}))
    expect(result.problems).toEqual([expect.objectContaining({...where, message: expect.stringMatching(message)})])
  })

  it('names an entity type the schema does not have', () => {
    const result = check(edit(IFC, '#38=IFCWALL(', '#38=IFCWALLZ('))
    expect(result.problems).toEqual(expect.arrayContaining([
      {id: 38, type: 'IFCWALLZ', message: 'unknown entity type IFCWALLZ in this schema'},
    ]))
  })

  it('finds the line an offset falls on', () => {
    expect(lineAt('a;\nbb;\nccc;', 4)).toEqual({line: 2, excerpt: 'bb;'})
    expect(lineAt('a;\nbb;', 0)).toEqual({line: 1, excerpt: 'a;'})
  })
})
