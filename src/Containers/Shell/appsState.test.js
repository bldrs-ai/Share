import {
  APPS_CLOSED,
  APPS_COLLAPSED,
  APPS_FLOATING,
  APPS_PINNED,
  APPS_SHEET,
  appsMode,
  appsOverlayWidth,
  appsSlotWidth,
  appsViewCubeInset,
} from './appsState'
import {APPS_DRAWER_WIDTH, APP_BAR_WIDTH, BAR_INSET, RESIZE_STEP} from './shellLayout'


describe('appsState', () => {
  const state = (over) => ({isAppsEnabled: true, isAppsVisible: false, isAppsPinned: false, pinnedAppNames: [], ...over})


  describe('appsMode', () => {
    it.each([
      [{}, false, APPS_CLOSED],
      [{isAppsVisible: true}, false, APPS_FLOATING],
      [{isAppsVisible: true, isAppsPinned: true}, false, APPS_PINNED],
      [{isAppsPinned: true}, false, APPS_COLLAPSED],
      [{isAppsVisible: true}, true, APPS_SHEET],
      // A phone has no column or bar: pinned is a desktop's chrome.
      [{isAppsVisible: true, isAppsPinned: true}, true, APPS_SHEET],
      [{isAppsPinned: true}, true, APPS_CLOSED],
      // A pinned app gives a closed Apps its bar, and opens floating from it.
      [{pinnedAppNames: ['Railing']}, false, APPS_COLLAPSED],
      [{pinnedAppNames: ['Railing'], isAppsVisible: true}, false, APPS_FLOATING],
      [{pinnedAppNames: ['Railing']}, true, APPS_CLOSED],
      // A pin for an app this deploy doesn't list names nothing.
      [{pinnedAppNames: ['Gone']}, false, APPS_CLOSED],
    ])('%j on a phone %s is %s', (over, isMobile, mode) => {
      expect(appsMode(state(over), isMobile)).toBe(mode)
    })

    it.each([false, true])('is closed whatever else while Apps is disabled (phone %s)', (isMobile) => {
      for (const over of [
        {isAppsVisible: true}, {isAppsPinned: true}, {isAppsVisible: true, isAppsPinned: true}, {pinnedAppNames: ['Railing']},
      ]) {
        expect(appsMode(state({...over, isAppsEnabled: false}), isMobile)).toBe(APPS_CLOSED)
      }
    })
  })


  it('takes the row\'s width only while pinned: the column, or the app bar', () => {
    expect(appsSlotWidth(APPS_PINNED)).toBe(APPS_DRAWER_WIDTH)
    expect(appsSlotWidth(APPS_COLLAPSED)).toBe(APP_BAR_WIDTH)
    for (const mode of [APPS_CLOSED, APPS_FLOATING, APPS_SHEET]) {
      expect(appsSlotWidth(mode)).toBe(0)
    }
  })

  it('keeps main\'s right edge clear only for a floating drawer', () => {
    expect(appsOverlayWidth(APPS_FLOATING)).toBe(APPS_DRAWER_WIDTH + BAR_INSET)
    for (const mode of [APPS_CLOSED, APPS_PINNED, APPS_COLLAPSED, APPS_SHEET]) {
      expect(appsOverlayWidth(mode)).toBe(0)
    }
  })

  it('keeps the ViewCube clear of the drawer\'s real width, pinned or floating, and nothing else', () => {
    const resized = APPS_DRAWER_WIDTH + RESIZE_STEP
    expect(appsViewCubeInset(APPS_PINNED, resized)).toBe(resized)
    expect(appsViewCubeInset(APPS_FLOATING, resized)).toBe(resized + BAR_INSET)
    // The app bar is the cube's useAppsRail share; closed and a phone take none.
    for (const mode of [APPS_CLOSED, APPS_COLLAPSED, APPS_SHEET]) {
      expect(appsViewCubeInset(mode, resized)).toBe(0)
    }
  })

  it('follows the drawer\'s resized width, pinned or floating (Follow-up I)', () => {
    const resized = APPS_DRAWER_WIDTH + RESIZE_STEP
    expect(appsSlotWidth(APPS_PINNED, resized)).toBe(resized)
    expect(appsOverlayWidth(APPS_FLOATING, resized)).toBe(resized + BAR_INSET)
    // The app bar keeps its own width.
    expect(appsSlotWidth(APPS_COLLAPSED, resized)).toBe(APP_BAR_WIDTH)
  })
})
