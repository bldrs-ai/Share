/**
 * The new app shell's chrome state (`?feature=shell2`; design/new/
 * interface-shell.md §2.4, §6, Slice 2): which panels are open, which are
 * pinned or minimized, how wide the right-hand column is, and the phone
 * sheet's height; since slice 6, the Sessions drawer's chrome.
 *
 * Per page, not per model: none of these fields opts in to
 * session/modelStateFields.js, so an in-app switch to another model keeps
 * the chrome as the user left it. Not in links either (§3.5): a panel that
 * has a hash prefix keeps it through its own visibility flag, which
 * Containers/Shell/usePanelSync.js keeps in step with `openPanels`.
 */


/** The narrowest a resizable panel gets, from the mocks' clamp. */
export const PANEL_WIDTH_MIN = 180


/** The widest a resizable panel gets. */
export const PANEL_WIDTH_MAX = 560


/**
 * The right-hand stack's width before the user resizes it (the mocks'
 * `wRight`).
 */
export const PANEL_WIDTH_DEFAULT = 304


/**
 * The `panelWidths` key the right-hand stack's one width is kept under.
 * Every panel in the stack, pinned or floating, shares it, so the column
 * keeps one edge (the mocks' single `wRight`). Regions that size apart from
 * it (the chat, slice 7; Apps, slice 8) take keys of their own.
 */
export const PANEL_COLUMN_RIGHT = 'right'


/** A phone sheet at 46% of the height. */
export const SHEET_HALF = 'half'


/** A phone sheet at the full height. */
export const SHEET_FULL = 'full'


/** The Cut card (`viewCard`), and the phone's Cut planes panel id. */
export const VIEW_CARD_CUT = 'cut'


/** The Display card (`viewCard`), and the phone's Display panel id. */
export const VIEW_CARD_DISPLAY = 'display'


/**
 * @param {number} px
 * @return {number} px rounded and clamped to [PANEL_WIDTH_MIN, PANEL_WIDTH_MAX]
 */
export function clampPanelWidth(px) {
  return Math.max(PANEL_WIDTH_MIN, Math.min(PANEL_WIDTH_MAX, Math.round(px)))
}


/**
 * @param {Function} set
 * @return {object} Zustand slice.
 */
export default function createShellSlice(set) {
  return {
    // In the order they were opened; the last is the newest.
    openPanels: [],
    pinnedPanels: [],
    minimizedPanels: [],
    panelWidths: {[PANEL_COLUMN_RIGHT]: PANEL_WIDTH_DEFAULT},
    sheetHeight: SHEET_HALF,
    // The bottom bar's view card (§2.3, Slice 4): VIEW_CARD_CUT,
    // VIEW_CARD_DISPLAY or null. A card above the bar on a desktop; on a
    // phone the panel of the same id follows it (Shell/ViewTools.jsx).
    viewCard: null,
    // The Sessions drawer (§2.5, Slice 6): open or closed, starting closed
    // on both form factors. Its search text and whether Recents is collapsed
    // live here too, not in the drawer, so closing it, or a resize that
    // crosses the phone breakpoint, keeps them. Project groups' collapse is
    // WorkspaceSlice's `expandedProjectIds`, shared with ProjectsDrawer.
    isSessionsDrawerOpen: false,
    sessionsQuery: '',
    isRecentsCollapsed: false,
    // The Bldrs menu's Shortcuts dialog (D7). Here rather than in the menu,
    // which is mounted only while open: ShellMounts draws the dialog.
    isShortcutsVisible: false,

    // Open a panel at the end of the order (an open one stays put). A
    // phone shows one sheet at a time, so with `isPhone` the panel replaces
    // whatever was open; the replaced panel's own visibility flag follows
    // through usePanelSync. A newly shown sheet starts at half height.
    openPanel: (id, isPhone = false) => set((state) => {
      if (isPhone) {
        const isSame = state.openPanels.length === 1 && state.openPanels[0] === id
        // The replaced panels leave the pinned and minimized lists too, or
        // one would reopen pinned or minimized.
        return isSame ? {} : {
          openPanels: [id],
          pinnedPanels: state.pinnedPanels.filter((p) => p === id),
          minimizedPanels: state.minimizedPanels.filter((p) => p === id),
          sheetHeight: SHEET_HALF,
        }
      }
      return state.openPanels.includes(id) ? {} : {openPanels: [...state.openPanels, id]}
    }),

    // Close a panel. It also leaves the pinned column and its minimized
    // state: a panel opened again opens floating, as the mocks' Notes
    // button does.
    closePanel: (id) => set((state) => (state.openPanels.includes(id) ? {
      openPanels: state.openPanels.filter((p) => p !== id),
      pinnedPanels: state.pinnedPanels.filter((p) => p !== id),
      minimizedPanels: state.minimizedPanels.filter((p) => p !== id),
    } : {})),

    // An open panel moves into the pinned column.
    pinPanel: (id) => set((state) => (
      (state.openPanels.includes(id) && !state.pinnedPanels.includes(id)) ?
        {pinnedPanels: [...state.pinnedPanels, id]} :
        {})),

    // A pinned panel floats again, restored if it was minimized.
    unpinPanel: (id) => set((state) => ({
      pinnedPanels: state.pinnedPanels.filter((p) => p !== id),
      minimizedPanels: state.minimizedPanels.filter((p) => p !== id),
    })),

    // `id` is a `panelWidths` key (PANEL_COLUMN_RIGHT for the right-hand
    // stack); `px` is clamped to [PANEL_WIDTH_MIN, PANEL_WIDTH_MAX].
    setPanelWidth: (id, px) => set((state) => ({
      panelWidths: {...state.panelWidths, [id]: clampPanelWidth(px)},
    })),

    // Minimize a pinned panel to its header, or restore it. Only a pinned
    // panel minimizes; a floating one closes instead.
    toggleMinimized: (id) => set((state) => {
      if (state.minimizedPanels.includes(id)) {
        return {minimizedPanels: state.minimizedPanels.filter((p) => p !== id)}
      }
      return state.pinnedPanels.includes(id) ? {minimizedPanels: [...state.minimizedPanels, id]} : {}
    }),

    // SHEET_HALF or SHEET_FULL.
    setSheetHeight: (height) => set(() => ({sheetHeight: height})),

    // VIEW_CARD_CUT, VIEW_CARD_DISPLAY or null: one card at a time.
    setViewCard: (card) => set(() => ({viewCard: card})),

    setIsSessionsDrawerOpen: (is) => set(() => ({isSessionsDrawerOpen: is})),
    setSessionsQuery: (query) => set(() => ({sessionsQuery: query})),
    setIsRecentsCollapsed: (is) => set(() => ({isRecentsCollapsed: is})),
    setIsShortcutsVisible: (is) => set(() => ({isShortcutsVisible: is})),
  }
}
