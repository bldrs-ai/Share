import {isEditableTarget} from './editableTarget'


describe('utils/editableTarget', () => {
  it('is true for the fields a user types in', () => {
    for (const tag of ['input', 'textarea', 'select']) {
      expect(isEditableTarget(document.createElement(tag))).toBe(true)
    }
    // jsdom doesn't compute isContentEditable; a browser does.
    expect(isEditableTarget({tagName: 'DIV', isContentEditable: true})).toBe(true)
  })

  it('is false for anything else', () => {
    expect(isEditableTarget(null)).toBe(false)
    expect(isEditableTarget(window)).toBe(false)
    expect(isEditableTarget(document.body)).toBe(false)
    expect(isEditableTarget(document.createElement('button'))).toBe(false)
  })
})
