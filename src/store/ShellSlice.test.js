/* eslint-disable no-magic-numbers */
import createStore from 'zustand/vanilla'
import createShellSlice, {
  PANEL_COLUMN_RIGHT,
  PANEL_WIDTH_DEFAULT,
  PANEL_WIDTH_MAX,
  PANEL_WIDTH_MIN,
  CHAT_WIDTH_MIN,
  PANEL_COLUMN_CHAT,
  PANEL_COLUMN_LEFT,
  PANEL_COLUMN_SESSIONS,
  SHEET_FULL,
  SHEET_HALF,
  clampPanelWidth,
  clampWidth,
} from './ShellSlice'


/** @return {object} vanilla store containing only ShellSlice */
function makeStore() {
  return createStore((set) => createShellSlice(set))
}


describe('store/ShellSlice', () => {
  it('starts with nothing open, the default column width and a half sheet', () => {
    const state = makeStore().getState()
    expect(state.openPanels).toEqual([])
    expect(state.pinnedPanels).toEqual([])
    expect(state.minimizedPanels).toEqual([])
    expect(state.panelWidths).toEqual({[PANEL_COLUMN_RIGHT]: PANEL_WIDTH_DEFAULT})
    expect(state.sheetHeight).toBe(SHEET_HALF)
  })


  describe('the width clamp', () => {
    it('keeps a width inside 180–560 and rounds it', () => {
      expect(clampPanelWidth(PANEL_WIDTH_MIN - 1)).toBe(180)
      expect(clampPanelWidth(PANEL_WIDTH_MAX + 1)).toBe(560)
      expect(clampPanelWidth(300.6)).toBe(301)
      expect(clampPanelWidth(180)).toBe(180)
      expect(clampPanelWidth(560)).toBe(560)
    })

    it('setPanelWidth clamps what it stores', () => {
      const store = makeStore()
      store.getState().setPanelWidth(PANEL_COLUMN_RIGHT, 10)
      expect(store.getState().panelWidths[PANEL_COLUMN_RIGHT]).toBe(180)
      store.getState().setPanelWidth(PANEL_COLUMN_RIGHT, 9000)
      expect(store.getState().panelWidths[PANEL_COLUMN_RIGHT]).toBe(560)
      store.getState().setPanelWidth(PANEL_COLUMN_RIGHT, 320)
      expect(store.getState().panelWidths[PANEL_COLUMN_RIGHT]).toBe(320)
    })

    it('clampWidth keeps a width inside the limits it is given, and rounds it', () => {
      expect(clampWidth(199, 200, 480)).toBe(200)
      expect(clampWidth(481, 200, 480)).toBe(480)
      expect(clampWidth(300.4, 200, 480)).toBe(300)
    })

    it('setPanelWidth clamps to a column\'s own limits when given them (the drawers, Follow-up I)', () => {
      const store = makeStore()
      const limits = {min: 200, max: 480}
      store.getState().setPanelWidth(PANEL_COLUMN_SESSIONS, 190, limits)
      expect(store.getState().panelWidths[PANEL_COLUMN_SESSIONS]).toBe(200)
      store.getState().setPanelWidth(PANEL_COLUMN_SESSIONS, 520, limits)
      expect(store.getState().panelWidths[PANEL_COLUMN_SESSIONS]).toBe(480)
      // Not the panels' 180–560: 190 and 520 would pass those.
      store.getState().setPanelWidth(PANEL_COLUMN_SESSIONS, 300, limits)
      expect(store.getState().panelWidths[PANEL_COLUMN_SESSIONS]).toBe(300)
      // The right-hand stack's width is left alone.
      expect(store.getState().panelWidths[PANEL_COLUMN_RIGHT]).toBe(PANEL_WIDTH_DEFAULT)
    })
  })


  describe('open and close', () => {
    it('opens panels in order on a desktop, once each', () => {
      const store = makeStore()
      store.getState().openPanel('notes')
      store.getState().openPanel('props')
      store.getState().openPanel('notes')
      expect(store.getState().openPanels).toEqual(['notes', 'props'])
    })

    it('replaces the open sheet on a phone, and starts it at half height', () => {
      const store = makeStore()
      store.getState().openPanel('notes', true)
      store.getState().setSheetHeight(SHEET_FULL)
      store.getState().openPanel('props', true)
      expect(store.getState().openPanels).toEqual(['props'])
      expect(store.getState().sheetHeight).toBe(SHEET_HALF)
    })

    it('a phone replace drops the replaced panels from the pinned and minimized lists', () => {
      const store = makeStore()
      store.getState().openPanel('notes')
      store.getState().openPanel('props')
      store.getState().pinPanel('notes')
      store.getState().toggleMinimized('notes')
      store.getState().pinPanel('props')
      store.getState().openPanel('chat', true)
      const {openPanels, pinnedPanels, minimizedPanels} = store.getState()
      expect(openPanels).toEqual(['chat'])
      expect(pinnedPanels.every((id) => openPanels.includes(id))).toBe(true)
      expect(minimizedPanels.every((id) => pinnedPanels.includes(id))).toBe(true)
      // The replaced panel opens floating when it comes back.
      store.getState().openPanel('notes', true)
      store.getState().openPanel('notes')
      expect(store.getState().pinnedPanels).toEqual([])
      expect(store.getState().minimizedPanels).toEqual([])
    })

    it('leaves the sheet\'s height alone when the open sheet is opened again', () => {
      const store = makeStore()
      store.getState().openPanel('notes', true)
      store.getState().setSheetHeight(SHEET_FULL)
      store.getState().openPanel('notes', true)
      expect(store.getState().sheetHeight).toBe(SHEET_FULL)
    })

    it('closing a pinned, minimized panel also unpins and restores it', () => {
      const store = makeStore()
      store.getState().openPanel('notes')
      store.getState().pinPanel('notes')
      store.getState().toggleMinimized('notes')
      store.getState().closePanel('notes')
      expect(store.getState().openPanels).toEqual([])
      expect(store.getState().pinnedPanels).toEqual([])
      expect(store.getState().minimizedPanels).toEqual([])
    })
  })


  describe('pin, unpin and minimize', () => {
    it('pins only an open panel, once', () => {
      const store = makeStore()
      store.getState().pinPanel('notes')
      expect(store.getState().pinnedPanels).toEqual([])
      store.getState().openPanel('notes')
      store.getState().pinPanel('notes')
      store.getState().pinPanel('notes')
      expect(store.getState().pinnedPanels).toEqual(['notes'])
    })

    it('minimizes only a pinned panel, and toggles back', () => {
      const store = makeStore()
      store.getState().openPanel('notes')
      store.getState().toggleMinimized('notes')
      expect(store.getState().minimizedPanels).toEqual([])
      store.getState().pinPanel('notes')
      store.getState().toggleMinimized('notes')
      expect(store.getState().minimizedPanels).toEqual(['notes'])
      store.getState().toggleMinimized('notes')
      expect(store.getState().minimizedPanels).toEqual([])
    })

    it('unpinning floats the panel again, open and restored', () => {
      const store = makeStore()
      store.getState().openPanel('notes')
      store.getState().pinPanel('notes')
      store.getState().toggleMinimized('notes')
      store.getState().unpinPanel('notes')
      expect(store.getState().openPanels).toEqual(['notes'])
      expect(store.getState().pinnedPanels).toEqual([])
      expect(store.getState().minimizedPanels).toEqual([])
    })
  })


  // Slice 9 (#2469): one Present mode, not a flag per bar (D1).
  describe('the chat\'s width (Follow-up D review)', () => {
    it('keeps the chat to its own floor, and the right-hand column to the panels\'', () => {
      const store = makeStore()
      store.getState().setPanelWidth(PANEL_COLUMN_CHAT, PANEL_WIDTH_MIN)
      expect(store.getState().panelWidths[PANEL_COLUMN_CHAT]).toBe(CHAT_WIDTH_MIN)
      store.getState().setPanelWidth(PANEL_COLUMN_CHAT, CHAT_WIDTH_MIN + 1)
      expect(store.getState().panelWidths[PANEL_COLUMN_CHAT]).toBe(CHAT_WIDTH_MIN + 1)
      store.getState().setPanelWidth(PANEL_COLUMN_RIGHT, PANEL_WIDTH_MIN)
      expect(store.getState().panelWidths[PANEL_COLUMN_RIGHT]).toBe(PANEL_WIDTH_MIN)
    })
  })


  describe('the stacked panels\' split (Follow-up X, #2552)', () => {
    it('starts with no split kept, and keeps one per column, rounded', () => {
      const store = makeStore()
      expect(store.getState().panelSplits).toEqual({})
      store.getState().setPanelSplit(PANEL_COLUMN_LEFT, 250.6)
      store.getState().setPanelSplit(PANEL_COLUMN_RIGHT, 300)
      expect(store.getState().panelSplits).toEqual({[PANEL_COLUMN_LEFT]: 251, [PANEL_COLUMN_RIGHT]: 300})
    })
  })


  describe('the chat\'s opacity switches (Follow-up D)', () => {
    it('starts with the windowed backing off and the full-scene veil on, each switched on its own', () => {
      const store = makeStore()
      expect(store.getState().isChatBackingOn).toBe(false)
      expect(store.getState().isChatVeilOn).toBe(true)
      store.getState().setIsChatBackingOn(true)
      expect(store.getState().isChatBackingOn).toBe(true)
      expect(store.getState().isChatVeilOn).toBe(true)
      store.getState().setIsChatVeilOn(false)
      expect(store.getState().isChatVeilOn).toBe(false)
      expect(store.getState().isChatBackingOn).toBe(true)
    })
  })


  describe('Present mode', () => {
    it('starts off with no bar peeked', () => {
      const state = makeStore().getState()
      expect(state.isPresentMode).toBe(false)
      expect(state.peekBars).toEqual({top: false, bottom: false})
    })

    it('peeks a bar only in Present mode, one edge at a time', () => {
      const store = makeStore()
      store.getState().setPeekBar('bottom', true)
      expect(store.getState().peekBars).toEqual({top: false, bottom: false})
      store.getState().setIsPresentMode(true)
      store.getState().setPeekBar('bottom', true)
      expect(store.getState().peekBars).toEqual({top: false, bottom: true})
      store.getState().setPeekBar('top', true)
      store.getState().setPeekBar('bottom', false)
      expect(store.getState().peekBars).toEqual({top: true, bottom: false})
    })

    it('keeps the peeks object when nothing changes, so a pointer moving in the zone re-renders nothing', () => {
      const store = makeStore()
      store.getState().setIsPresentMode(true)
      store.getState().setPeekBar('top', true)
      const before = store.getState().peekBars
      store.getState().setPeekBar('top', true)
      store.getState().clearPeekBars()
      store.getState().clearPeekBars()
      const cleared = store.getState().peekBars
      expect(cleared).not.toBe(before)
      store.getState().clearPeekBars()
      expect(store.getState().peekBars).toBe(cleared)
    })

    it('drops every peek on entering and on leaving', () => {
      const store = makeStore()
      store.getState().setIsPresentMode(true)
      store.getState().setPeekBar('top', true)
      store.getState().setIsPresentMode(false)
      expect(store.getState().peekBars).toEqual({top: false, bottom: false})
      store.getState().setIsPresentMode(true)
      expect(store.getState().peekBars).toEqual({top: false, bottom: false})
    })
  })


  describe('the view menu\'s edge (Follow-up U)', () => {
    it('starts null, takes an edge, keeps the object for an equal one, and clears', () => {
      const store = makeStore()
      expect(store.getState().viewMenuEdge).toBeNull()
      store.getState().setViewMenuEdge({fromRight: 300, fromBottom: 400})
      const edge = store.getState().viewMenuEdge
      expect(edge).toEqual({fromRight: 300, fromBottom: 400})
      store.getState().setViewMenuEdge({fromRight: 300, fromBottom: 400})
      expect(store.getState().viewMenuEdge).toBe(edge)
      store.getState().setViewMenuEdge({fromRight: 320, fromBottom: 400})
      expect(store.getState().viewMenuEdge).toEqual({fromRight: 320, fromBottom: 400})
      store.getState().setViewMenuEdge(null)
      expect(store.getState().viewMenuEdge).toBeNull()
    })
  })
})
