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

  it('still asks when the model\'s input is not the shape the tool wants', () => {
    expect(approvalQuestion('edit.move', {refs: 'e1', by: ['a', 1]})).toBe('Move 0 elements?')
    expect(approvalQuestion('edit.createBox', null)).toBe('Add a box?')
    expect(approvalQuestion('notes.add', {text: 'hi'})).toBe('Run notes.add?')
  })
})
