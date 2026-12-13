/* eslint-disable no-magic-numbers */
import {approvalQuestion, runningLabel} from './taskLabels'


describe('taskLabels', () => {
  it('names a running write tool', () => {
    expect(runningLabel('edit.createBox')).toBe('Adding a box…')
  })

  it('asks what a write tool would change, in the user\'s words', () => {
    expect(approvalQuestion('edit.delete', {refs: ['e1']})).toBe('Delete 1 element?')
    expect(approvalQuestion('edit.delete', {refs: ['e1', 'e2']})).toBe('Delete 2 elements?')
    expect(approvalQuestion('edit.move', {refs: ['e1'], by: [1, 0, -2.50004]})).toBe('Move 1 element by (1, 0, -2.5)?')
    expect(approvalQuestion('edit.duplicate', {refs: ['e1', 'e2']})).toBe('Copy 2 elements?')
    expect(approvalQuestion('edit.duplicate', {refs: ['e1'], by: [0, 5, 0]})).toBe('Copy 1 element, offset by (0, 5, 0)?')
    expect(approvalQuestion('edit.createBox', {size: [1, 1, 2], center: [4, 5, 6]})).toBe('Add a 1 × 1 × 2 box at (4, 5, 6)?')
  })

  it('says which solid an extrusion would add', () => {
    const base = [4, 5, 6]
    expect(approvalQuestion('edit.createExtrusion', {profile: {type: 'circle', radius: 0.25}, height: 3, base, name: 'Column'}))
      .toBe('Add a cylinder of radius 0.25 "Column", 3 high at (4, 5, 6)?')
    expect(approvalQuestion('edit.createExtrusion', {profile: {type: 'rectangle', xDim: 5, yDim: 0.2}, height: 2.7, base}))
      .toBe('Add a 5 × 0.2 rectangular solid, 2.7 high at (4, 5, 6)?')
    expect(approvalQuestion('edit.createExtrusion', {profile: {type: 'polygon', points: [[0, 0], [1, 0], [0, 1]]}, height: 1}))
      .toBe('Add a 3-sided solid, 1 high?')
    // A sweep that is not up is said: it is a different solid to approve.
    const rect = {type: 'rectangle', xDim: 1, yDim: 1}
    expect(approvalQuestion('edit.createExtrusion', {profile: rect, height: 3, direction: [0, 2, 0]}))
      .toBe('Add a 1 × 1 rectangular solid, 3 high?')
    expect(approvalQuestion('edit.createExtrusion', {profile: rect, height: 3, direction: [1, 0, 0]}))
      .toBe('Add a 1 × 1 rectangular solid, 3 long along (1, 0, 0)?')
    expect(approvalQuestion('edit.createExtrusion', {profile: rect, height: 3, direction: [0, -1, 0], base: [0, 0, 0]}))
      .toBe('Add a 1 × 1 rectangular solid, 3 long along (0, -1, 0) at (0, 0, 0)?')
    expect(approvalQuestion('edit.createExtrusion', {profile: rect, direction: 'sideways'}))
      .toBe('Add a 1 × 1 rectangular solid, swept?')
    // Unvalidated input: a long name is cut, a profile it cannot read is "a solid".
    expect(approvalQuestion('edit.createExtrusion', {profile: 'round', name: 'n'.repeat(500)}))
      .toBe(`Add a solid "${'n'.repeat(40)}"?`)
    expect(approvalQuestion('edit.createExtrusion', {profile: {type: 'rectangle'}})).toBe('Add a ? × ? rectangular solid?')
  })

  it('says a built part replaces the model on screen', () => {
    expect(runningLabel('cad.buildPart')).toBe('Building the part…')
    expect(runningLabel('cad.part')).toBe('Reading the part…')
    expect(approvalQuestion('cad.buildPart', {name: 'Bracket', tree: {}}))
      .toBe('Build the part "Bracket" and open it in place of this model?')
    expect(approvalQuestion('cad.buildPart', {tree: {}})).toBe('Build the part and open it in place of this model?')
  })

  it('still asks when the model\'s input is not the shape the tool wants', () => {
    expect(approvalQuestion('edit.move', {refs: 'e1', by: ['a', 1]})).toBe('Move 0 elements?')
    expect(approvalQuestion('edit.createBox', null)).toBe('Add a box?')
    expect(approvalQuestion('notes.add', {text: 'hi'})).toBe('Run notes.add?')
  })
})
