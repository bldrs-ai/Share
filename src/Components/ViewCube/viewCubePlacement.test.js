import {
  MARGIN_PX,
  VERTICAL_INSET_PX,
  VIEW_CUBE_MENU_GAP,
  WIDGET_SIZE_PX,
  viewCubePlacement,
} from './viewCubePlacement'


// Synthetic layout values, px.
const VIEWPORT_HEIGHT = 900
const APPS_INSET = 300
const CHAT_INSET = 444
const CARD_FROM_RIGHT = 280
const WIDE_CARD_FROM_RIGHT = 700
const HALF_SHEET = 390
const PHONE_HEIGHT = 844
const PHONE_TOP_BAR = 52


/**
 * @param {object} overrides
 * @return {object} the placement for a desktop bottom-right cube
 */
function place(overrides) {
  return viewCubePlacement({
    position: 'bottom-right',
    isMobile: false,
    drawerInset: 0,
    menuEdge: null,
    viewportHeight: VIEWPORT_HEIGHT,
    ...overrides,
  })
}


describe('ViewCube/viewCubePlacement', () => {
  describe('desktop', () => {
    it('sits at the right edge with nothing there', () => {
      expect(place({})).toEqual({left: MARGIN_PX, right: MARGIN_PX, top: VERTICAL_INSET_PX, bottom: VERTICAL_INSET_PX, isHidden: false})
    })

    it('clears the Apps drawer by its inset', () => {
      expect(place({drawerInset: APPS_INSET}).right).toBe(MARGIN_PX + APPS_INSET)
    })

    it('moves left of an open view menu, a gap clear of it, at its usual height', () => {
      const placement = place({menuEdge: {fromRight: CARD_FROM_RIGHT, fromBottom: 500}})
      expect(placement.right).toBe(CARD_FROM_RIGHT + VIEW_CUBE_MENU_GAP)
      expect(placement.bottom).toBe(VERTICAL_INSET_PX)
      expect(placement.isHidden).toBe(false)
    })

    // The card sits left of a floating Apps drawer already, so its edge
    // includes the drawer: compared, never added.
    it('with the Apps drawer and the menu both open, clears the farther of the two', () => {
      expect(place({drawerInset: APPS_INSET, menuEdge: {fromRight: WIDE_CARD_FROM_RIGHT, fromBottom: 500}}).right)
        .toBe(WIDE_CARD_FROM_RIGHT + VIEW_CUBE_MENU_GAP)
      expect(place({drawerInset: WIDE_CARD_FROM_RIGHT, menuEdge: {fromRight: CARD_FROM_RIGHT, fromBottom: 500}}).right)
        .toBe(MARGIN_PX + WIDE_CARD_FROM_RIGHT)
    })

    it('moves an upper-right cube too, and leaves a left or centred one where it is', () => {
      const menuEdge = {fromRight: CARD_FROM_RIGHT, fromBottom: 500}
      expect(place({position: 'upper-right', menuEdge}).right).toBe(CARD_FROM_RIGHT + VIEW_CUBE_MENU_GAP)
      expect(place({position: 'bottom-left', menuEdge}).right).toBe(MARGIN_PX)
    })

    // Follow-up AI (#2597): the new shell's chat, on the left.
    it('moves its left side clear of the chat by the chat\'s inset, and its right side not at all', () => {
      const placement = place({position: 'bottom-left', leftInset: CHAT_INSET})
      expect(placement.left).toBe(MARGIN_PX + CHAT_INSET)
      expect(placement.right).toBe(MARGIN_PX)
      expect(place({leftInset: CHAT_INSET}).right).toBe(MARGIN_PX)
    })
  })

  describe('phone', () => {
    const phone = {isMobile: true, viewportHeight: PHONE_HEIGHT}

    it('ignores the drawers and the chat, which are sheets there', () => {
      expect(place({...phone, drawerInset: APPS_INSET}).right).toBe(MARGIN_PX)
      expect(place({...phone, position: 'bottom-left', leftInset: CHAT_INSET}).left).toBe(MARGIN_PX)
    })

    it('moves up above a half sheet, a gap clear of it', () => {
      const placement = place({...phone, menuEdge: {fromRight: 390, fromBottom: HALF_SHEET}})
      expect(placement.bottom).toBe(HALF_SHEET + VIEW_CUBE_MENU_GAP)
      expect(placement.right).toBe(MARGIN_PX)
      expect(placement.isHidden).toBe(false)
    })

    it('hides under a full sheet, which leaves it no room', () => {
      expect(place({...phone, menuEdge: {fromRight: 390, fromBottom: PHONE_HEIGHT - PHONE_TOP_BAR}}).isHidden).toBe(true)
    })

    it('keeps an upper cube where it is above a half sheet, and hides it under a full one', () => {
      expect(place({...phone, position: 'upper-right', menuEdge: {fromRight: 390, fromBottom: HALF_SHEET}}))
        .toEqual({left: MARGIN_PX, right: MARGIN_PX, top: VERTICAL_INSET_PX, bottom: VERTICAL_INSET_PX, isHidden: false})
      const tallSheet = PHONE_HEIGHT - VERTICAL_INSET_PX - WIDGET_SIZE_PX
      expect(place({...phone, position: 'upper-right', menuEdge: {fromRight: 390, fromBottom: tallSheet}}).isHidden)
        .toBe(true)
    })
  })
})
