import {SHEET_FULL, SHEET_HALF} from '../../store/ShellSlice'
import {SHEET_DRAG_CLOSE, isTextEntry, panelSheetDragOutcome, panelSheetDragStyle} from './panelClose'
import {SHEET_DISMISS_THRESHOLD, SHEET_DRAG_THRESHOLD} from './shellLayout'


// The pure helpers are under test; the registry and the More menu (which
// pull in every tenant and Auth0) only lend panelClose.js two ids each.
jest.mock('./panels', () => ({PANEL_NOTES: 'notes', PANEL_APPS: 'apps'}))
jest.mock('./MoreMenu', () => ({MORE_BUTTON_ID: 'TopBar2-MoreButton'}))


// Follow-up AH (#2596): a phone sheet's swipe.
describe('Shell/panelClose', () => {
  describe('panelSheetDragOutcome', () => {
    it('closes a half sheet dragged down past the dismiss threshold, and snaps back short of it', () => {
      expect(panelSheetDragOutcome(SHEET_HALF, SHEET_DISMISS_THRESHOLD)).toBe(SHEET_DRAG_CLOSE)
      expect(panelSheetDragOutcome(SHEET_HALF, SHEET_DISMISS_THRESHOLD - 1)).toBeNull()
    })

    it('halves a full sheet dragged down past the threshold; a second swipe then closes it', () => {
      expect(panelSheetDragOutcome(SHEET_FULL, SHEET_DRAG_THRESHOLD)).toBe(SHEET_HALF)
      expect(panelSheetDragOutcome(SHEET_FULL, SHEET_DISMISS_THRESHOLD * 4)).toBe(SHEET_HALF)
      expect(panelSheetDragOutcome(SHEET_FULL, SHEET_DRAG_THRESHOLD - 1)).toBeNull()
    })

    it('makes a half sheet dragged up past the threshold full, and leaves a full one', () => {
      expect(panelSheetDragOutcome(SHEET_HALF, -SHEET_DRAG_THRESHOLD)).toBe(SHEET_FULL)
      expect(panelSheetDragOutcome(SHEET_HALF, 1 - SHEET_DRAG_THRESHOLD)).toBeNull()
      expect(panelSheetDragOutcome(SHEET_FULL, -SHEET_DISMISS_THRESHOLD)).toBeNull()
    })
  })

  describe('panelSheetDragStyle', () => {
    const dy = 30
    it('slides the sheet down with the pointer', () => {
      expect(panelSheetDragStyle(SHEET_HALF, dy, '46%')).toEqual({transform: `translateY(${dy}px)`, height: undefined})
      expect(panelSheetDragStyle(SHEET_FULL, dy, '46%')).toEqual({transform: `translateY(${dy}px)`, height: undefined})
    })

    it('grows a half sheet dragged up, to the slot\'s height at most, and moves a full one not at all', () => {
      expect(panelSheetDragStyle(SHEET_HALF, -dy, '46%')).toEqual({transform: 'none', height: `min(100%, calc(46% + ${dy}px))`})
      expect(panelSheetDragStyle(SHEET_FULL, -dy, '46%')).toEqual({transform: 'none', height: undefined})
    })
  })

  describe('isTextEntry', () => {
    it('is true for an input, a textarea and a contenteditable, and false for a button', () => {
      const input = document.createElement('input')
      const textarea = document.createElement('textarea')
      const editable = document.createElement('div')
      editable.setAttribute('contenteditable', 'true')
      expect([input, textarea, editable].map(isTextEntry)).toEqual([true, true, true])
      expect(isTextEntry(document.createElement('button'))).toBe(false)
      expect(isTextEntry(null)).toBe(false)
    })
  })
})
