import {
  PANEL_COLUMN_APPS,
  PANEL_COLUMN_RIGHT,
  PANEL_COLUMN_SESSIONS,
  PANEL_WIDTH_DEFAULT,
  PANEL_WIDTH_MAX,
} from '../../store/ShellSlice'
import {
  APPS_DRAWER_WIDTH,
  APPS_DRAWER_WIDTH_MAX,
  APPS_DRAWER_WIDTH_MIN,
  SESSIONS_DRAWER_WIDTH,
  SESSIONS_DRAWER_WIDTH_MAX,
  SESSIONS_DRAWER_WIDTH_MIN,
  RESIZE_STEP,
  TOUCH_TARGET,
  appsDrawerWidthOf,
  sessionsDrawerMetrics,
  sessionsDrawerWidthOf,
} from './shellLayout'


/**
 * @param {object} widths ShellSlice `panelWidths` entries
 * @return {object} the part of the store the width selectors read
 */
function stateWith(widths) {
  return {panelWidths: {[PANEL_COLUMN_RIGHT]: PANEL_WIDTH_DEFAULT, ...widths}}
}


describe('shellLayout drawer widths (Follow-up I, #2506)', () => {
  it('keeps each default inside its own limits', () => {
    expect(SESSIONS_DRAWER_WIDTH_MIN).toBeLessThan(SESSIONS_DRAWER_WIDTH)
    expect(SESSIONS_DRAWER_WIDTH).toBeLessThan(SESSIONS_DRAWER_WIDTH_MAX)
    expect(APPS_DRAWER_WIDTH_MIN).toBeLessThan(APPS_DRAWER_WIDTH)
    expect(APPS_DRAWER_WIDTH).toBeLessThan(APPS_DRAWER_WIDTH_MAX)
    // The Apps drawer's ceiling is the panels' (an app's frame is a page).
    expect(APPS_DRAWER_WIDTH_MAX).toBe(PANEL_WIDTH_MAX)
  })

  it('reads the default until the drawer is resized', () => {
    expect(sessionsDrawerWidthOf(stateWith({}))).toBe(SESSIONS_DRAWER_WIDTH)
    expect(appsDrawerWidthOf(stateWith({}))).toBe(APPS_DRAWER_WIDTH)
  })

  it('reads each drawer\'s own stored width', () => {
    const sessions = SESSIONS_DRAWER_WIDTH + RESIZE_STEP
    const apps = APPS_DRAWER_WIDTH - RESIZE_STEP
    const state = stateWith({[PANEL_COLUMN_SESSIONS]: sessions, [PANEL_COLUMN_APPS]: apps})
    expect(sessionsDrawerWidthOf(state)).toBe(sessions)
    expect(appsDrawerWidthOf(state)).toBe(apps)
  })

  it('clamps a stored width to the drawer\'s limits', () => {
    expect(sessionsDrawerWidthOf(stateWith({[PANEL_COLUMN_SESSIONS]: 10}))).toBe(SESSIONS_DRAWER_WIDTH_MIN)
    expect(sessionsDrawerWidthOf(stateWith({[PANEL_COLUMN_SESSIONS]: 9000}))).toBe(SESSIONS_DRAWER_WIDTH_MAX)
    expect(appsDrawerWidthOf(stateWith({[PANEL_COLUMN_APPS]: 10}))).toBe(APPS_DRAWER_WIDTH_MIN)
    expect(appsDrawerWidthOf(stateWith({[PANEL_COLUMN_APPS]: 9000}))).toBe(APPS_DRAWER_WIDTH_MAX)
  })
})


describe('shellLayout Sessions drawer metrics (Follow-up O, #2520)', () => {
  const ROWS = ['actionRowHeight', 'groupRowHeight', 'sessionRowHeight', 'modelRowHeight']

  it('gives every phone row at least a touch target', () => {
    const phone = sessionsDrawerMetrics(true)
    for (const row of ROWS) {
      expect(phone[row]).toBeGreaterThanOrEqual(TOUCH_TARGET)
    }
  })

  // A desktop's body and title: the owner's 15px (#2535), not the mock's 13px.
  it('takes the drawer\'s smaller type on a desktop, under the theme\'s one 16px size', () => {
    const desktop = sessionsDrawerMetrics(false)
    const phone = sessionsDrawerMetrics(true)
    // eslint-disable-next-line no-magic-numbers
    expect([desktop.textSize, desktop.titleSize, desktop.smallTextSize]).toEqual([15, 15, 12])
    // eslint-disable-next-line no-magic-numbers
    expect([phone.textSize, phone.titleSize, phone.smallTextSize]).toEqual([14, 16, 12])
    // A model's icon is no bigger than its name's line, so it weighs what the name does.
    for (const metrics of [desktop, phone]) {
      expect(metrics.modelIconSize).toBeLessThanOrEqual(metrics.lineHeight)
      expect(metrics.countIconSize).toBe(metrics.smallTextSize)
    }
  })

  it('indents a session\'s models past its own text, and puts a group\'s caret before its name', () => {
    for (const metrics of [sessionsDrawerMetrics(false), sessionsDrawerMetrics(true)]) {
      expect(metrics.modelPadStart).toBeGreaterThan(metrics.sessionPadX)
      expect(metrics.groupPadStart + metrics.caretSize).toBeLessThan(metrics.modelPadStart)
    }
  })
})
