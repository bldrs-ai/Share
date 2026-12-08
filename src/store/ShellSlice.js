/**
 * The new app shell's chrome state (`?feature=shell2`; design/new/
 * interface-shell.md §2.4, §6, Slice 2): which panels are open, which are
 * pinned or minimized, how wide the right-hand column is, and the phone
 * sheet's height; since slice 6, the Sessions drawer's chrome; since slice
 * 8, the Apps drawer's; since slice 9, Present mode.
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
 * keeps one edge (the mocks' single `wRight`). A region that sizes apart
 * from it takes a key of its own (the chat, slice 7). The Apps drawer
 * (slice 8) is the spec's fixed 280px and takes none.
 */
export const PANEL_COLUMN_RIGHT = 'right'


/**
 * The chat's `panelWidths` key (§2.6, Slice 7): the chat sizes apart from
 * the right-hand stack, from its own edge on the left.
 */
export const PANEL_COLUMN_CHAT = 'chat'


/**
 * The Sessions drawer's `panelWidths` key (Follow-up I, #2506): the drawer
 * resizes from its right edge on a desktop. Its default, floor and ceiling
 * are Shell/shellLayout.js's SESSIONS_DRAWER_WIDTH*; read it with
 * shellLayout.js#sessionsDrawerWidthOf.
 */
export const PANEL_COLUMN_SESSIONS = 'sessions'


/**
 * The Apps drawer's `panelWidths` key (Follow-up I, #2506): floating or
 * pinned, it resizes from its left edge on a desktop and keeps one width
 * across a pin. Its limits are shellLayout.js's APPS_DRAWER_WIDTH*; read it
 * with shellLayout.js#appsDrawerWidthOf.
 */
export const PANEL_COLUMN_APPS = 'apps'


/**
 * The left column's `panelSplits` key (Follow-up X, #2552): the pinned tree
 * over the chat. The column's width is the chat's, PANEL_COLUMN_CHAT, which
 * the pinned tree shares, so the column keeps one edge as the right-hand
 * stack does. The right-hand column's split is kept under
 * PANEL_COLUMN_RIGHT.
 */
export const PANEL_COLUMN_LEFT = 'left'


/** The chat's width on a desktop before the user resizes it (§2.6: 440px). */
export const CHAT_WIDTH_DEFAULT = 440


/**
 * The chat's narrowest on a desktop (Follow-up D review, #2493): the
 * floating header's controls, with the opacity slider dropped and its
 * switch kept, fit at this width with the title whole (Shell/shellLayout.js
 * CHAT_SLIDER_MIN_CHAT_WIDTH has the sum). The rest of the panels' 180px
 * would push the trailing buttons out of the frame.
 */
export const CHAT_WIDTH_MIN = 264


/**
 * The chat's opacity slider (§2.6): how opaque the full-scene veil, and
 * the windowed chat's backing once switched on (Follow-up D, #2493), start,
 * from 0 (the model shows through untouched) to 1 (hidden). The spec gives
 * no value; this one keeps the model visible behind the text.
 */
export const CHAT_VEIL_OPACITY_DEFAULT = 0.85


/**
 * The landing page's stages (design/new/interface-shell.md §2.9). It is
 * off unless the page was opened at the bare root under `?feature=shell2`
 * (BaseRoutes marks it), so a link to a model never shows it.
 */
export const LANDING_OFF = 'off'


/** The landing page is over the canvas; the shell's chrome is hidden. */
export const LANDING_SHOWN = 'shown'


/**
 * Another model is opening from the landing page: its veil closes over
 * the canvas and stays closed until the new model has something to show,
 * so the swap of models is never seen.
 */
export const LANDING_COVERING = 'covering'


/**
 * The workspace is coming in: the veil lifts off the model while the
 * shell's chrome fades in. A prompt sent from the page comes straight
 * here, since its model is already on screen.
 */
export const LANDING_LEAVING = 'leaving'


/** A phone sheet at 46% of the height. */
export const SHEET_HALF = 'half'


/** A phone sheet at the full height. */
export const SHEET_FULL = 'full'


/** The Cut card (`viewCard`), and the phone's Cut planes panel id. */
export const VIEW_CARD_CUT = 'cut'


/** The Display card (`viewCard`), and the phone's Display panel id. */
export const VIEW_CARD_DISPLAY = 'display'


/**
 * @param {object} state Store state
 * @return {number} the desktop chat's width in px
 */
export function chatWidthOf(state) {
  return Math.max(CHAT_WIDTH_MIN, state.panelWidths[PANEL_COLUMN_CHAT] ?? CHAT_WIDTH_DEFAULT)
}


/**
 * @param {number} px
 * @param {number} min
 * @param {number} max
 * @return {number} px rounded and clamped to [min, max]
 */
export function clampWidth(px, min, max) {
  return Math.max(min, Math.min(max, Math.round(px)))
}


/**
 * @param {number} px
 * @return {number} px rounded and clamped to [PANEL_WIDTH_MIN, PANEL_WIDTH_MAX]
 */
export function clampPanelWidth(px) {
  return clampWidth(px, PANEL_WIDTH_MIN, PANEL_WIDTH_MAX)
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
    // The chat's width joins under PANEL_COLUMN_CHAT once resized; read it
    // with chatWidthOf, which supplies the default until then.
    panelWidths: {[PANEL_COLUMN_RIGHT]: PANEL_WIDTH_DEFAULT},
    // Where two pinned panels stacked in a column meet (Follow-up X,
    // #2552): the upper one's height in px, by column (PANEL_COLUMN_LEFT,
    // PANEL_COLUMN_RIGHT), once the user has moved the border; until then
    // the column is halved. Clamped as drawn (Shell/panelSplit.js), since
    // the window may have shrunk since it was set.
    panelSplits: {},
    sheetHeight: SHEET_HALF,
    // The bottom bar's view card (§2.3, Slice 4): VIEW_CARD_CUT,
    // VIEW_CARD_DISPLAY or null. A card above the bar on a desktop; on a
    // phone the panel of the same id follows it (Shell/ViewTools.jsx).
    viewCard: null,
    // Where the open view card reaches into the window (Follow-up U,
    // #2535): `{fromRight, fromBottom}` in px from the window's right and
    // bottom edges to the card's left and top edges, measured
    // (Shell/viewMenuEdge.js), or null while no card or Cut/Display sheet is
    // open. The ViewCube keeps clear of it (ViewCube/viewCubePlacement.js).
    viewMenuEdge: null,
    // The Sessions drawer (§2.5, Slice 6): open or closed, starting closed
    // on both form factors. Its search text and whether Recents is collapsed
    // live here too, not in the drawer, so closing it, or a resize that
    // crosses the phone breakpoint, keeps them. Project groups' collapse is
    // WorkspaceSlice's `expandedProjectIds`, shared with ProjectsDrawer.
    isSessionsDrawerOpen: false,
    landingStage: LANDING_OFF,
    sessionsQuery: '',
    isRecentsCollapsed: false,
    // Follow-up W (#2547), both in memory like Recents' collapse, so a
    // reload starts from the defaults:
    // - A session's model list, opened or closed by its model count, by
    //   session key: `true` open, `false` closed; absent, the default (open
    //   for the open session only). Not persisted: it overrides a default
    //   that follows the session on screen, and kept keys would outlive
    //   their sessions.
    // - The groups listing their archived sessions (Show > Archived):
    //   project ids, '' for Recents. Not persisted, so archived sessions are
    //   out of the way again after a reload.
    sessionModelListOpen: {},
    sessionsArchivedShownIn: [],
    // The Bldrs menu's Shortcuts dialog (D7). Here rather than in the menu,
    // which is mounted only while open: ShellMounts draws the dialog.
    isShortcutsVisible: false,
    // The chat's chrome (§2.6, Slice 7). Whether it is open is BotSlice's
    // `isBotVisible`, which the `bot` hash and both shells share; these say
    // how a desktop draws it: pinned as a column on the left, minimized to
    // its header, or full-scene over a veil. A phone draws the chat as a
    // sheet and ignores them.
    isChatPinned: false,
    isChatMinimized: false,
    isChatFullScene: false,
    // The floating frame's opacity control (Follow-up D, #2493): one slider
    // value, and an on/off kept per floating state, so a windowed chat
    // starts frameless (no backing behind it) and a full-scene one starts
    // veiled, as before. Page memory only, like the rest of the chat's
    // chrome.
    chatVeilOpacity: CHAT_VEIL_OPACITY_DEFAULT,
    isChatBackingOn: false,
    isChatVeilOn: true,
    // Bumped by `/` and the bld chip to ask the chat to focus its input once
    // it is drawn (Shell/ChatPanel.jsx#ChatSession); a counter, so a second
    // ask while open still focuses.
    chatFocusRequest: 0,
    // The Apps drawer's chrome (§2.7, Slice 8). Whether Apps is open is
    // AppsSlice's `isAppsVisible`, which the `apps` hash and both shells
    // share; this says how a desktop draws it: pinned to the right edge (a
    // full-height column while open, the 46px app bar while closed), or
    // floating from the Apps button. A phone draws Apps as a sheet and
    // ignores it. The search text is here so a close, a pin or a resize
    // across the breakpoint keeps it.
    isAppsPinned: false,
    appsQuery: '',
    // Present mode (§2.8, Slice 9; D1): both bars hidden by a transform,
    // Escape or the Vision menu's row brings them back. `peekBars` says
    // which hidden bar is shown for the moment: by the pointer at its edge
    // on a desktop (Shell/useBarPeek.js), by its handle on a phone
    // (Shell/PresentMode.jsx). Per page like the rest: a reload starts with
    // both bars shown.
    isPresentMode: false,
    peekBars: {top: false, bottom: false},
    // The path dropdown's scope (Follow-up M, #2515): which crumb opened
    // it, `{kind, key, tree}` (Shell/pathDropdownState.js#togglePathScope),
    // or null for the default: the model's scope, with the tree following
    // the selection (#pathScopeOf). A link's search scope (`&in=`, #2519)
    // is set here as the element crumb's choice (PathDropdown.jsx).
    // Whether the dropdown is open stays in the search and tree flags.
    pathScope: null,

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
    // The chat's own column has its own floor, CHAT_WIDTH_MIN. A column
    // with limits of its own passes them as `{min, max}` (the drawers',
    // in Shell/shellLayout.js; Shell/PanelHost.jsx#ResizeHandle passes
    // its `minWidth` and `maxWidth`), and is clamped to those instead.
    setPanelWidth: (id, px, limits) => set((state) => {
      let width
      if (limits) {
        width = clampWidth(px, limits.min, limits.max)
      } else {
        width = id === PANEL_COLUMN_CHAT ? Math.max(CHAT_WIDTH_MIN, clampPanelWidth(px)) : clampPanelWidth(px)
      }
      return {panelWidths: {...state.panelWidths, [id]: width}}
    }),

    // `column` is a `panelSplits` key; `px` the upper panel's height, which
    // the caller has clamped against its column (Shell/SplitHandle.jsx).
    setPanelSplit: (column, px) => set((state) => ({panelSplits: {...state.panelSplits, [column]: Math.round(px)}})),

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

    // `{fromRight, fromBottom}` or null; an equal edge keeps the object, so a
    // measure that found nothing new re-renders no reader.
    setViewMenuEdge: (edge) => set((state) => {
      const prev = state.viewMenuEdge
      const isSame = (prev === null && edge === null) ||
        (prev !== null && edge !== null && prev.fromRight === edge.fromRight && prev.fromBottom === edge.fromBottom)
      return isSame ? {} : {viewMenuEdge: edge}
    }),

    setIsSessionsDrawerOpen: (is) => set(() => ({isSessionsDrawerOpen: is})),
    setLandingStage: (stage) => set(() => ({landingStage: stage})),
    setSessionsQuery: (query) => set(() => ({sessionsQuery: query})),
    setIsRecentsCollapsed: (is) => set(() => ({isRecentsCollapsed: is})),
    setSessionModelListOpen: (sessionKey, isOpen) =>
      set((state) => ({sessionModelListOpen: {...state.sessionModelListOpen, [sessionKey]: isOpen}})),
    toggleSessionsArchivedShown: (place) =>
      set((state) => ({
        sessionsArchivedShownIn: state.sessionsArchivedShownIn.includes(place) ?
          state.sessionsArchivedShownIn.filter((p) => p !== place) :
          [...state.sessionsArchivedShownIn, place],
      })),
    setIsShortcutsVisible: (is) => set(() => ({isShortcutsVisible: is})),

    // Pinning and unpinning restore a minimized chat, as a pinned panel's
    // Unpin does.
    setIsChatPinned: (is) => set(() => ({isChatPinned: is, isChatMinimized: false})),
    setIsChatMinimized: (is) => set(() => ({isChatMinimized: is})),
    setIsChatFullScene: (is) => set(() => ({isChatFullScene: is})),
    // Clamped to [0, 1].
    setChatVeilOpacity: (opacity) => set(() => ({chatVeilOpacity: Math.max(0, Math.min(1, opacity))})),
    // The windowed chat's backing, and the full-scene veil: each its own switch.
    setIsChatBackingOn: (is) => set(() => ({isChatBackingOn: is})),
    setIsChatVeilOn: (is) => set(() => ({isChatVeilOn: is})),
    requestChatFocus: () => set((state) => ({chatFocusRequest: state.chatFocusRequest + 1})),

    setIsAppsPinned: (is) => set(() => ({isAppsPinned: is})),
    setPathScope: (scope) => set(() => ({pathScope: scope})),
    setAppsQuery: (query) => set(() => ({appsQuery: query})),

    // Entering or leaving drops any peek, so Present mode always starts
    // with both bars away and leaves with none left over for the next time.
    setIsPresentMode: (is) => set(() => ({isPresentMode: is, peekBars: {top: false, bottom: false}})),
    // `edge` is 'top' or 'bottom'. Only a hidden bar peeks, so outside
    // Present mode this does nothing. Unchanged values keep the object, so
    // a pointer moving inside the zone re-renders nothing.
    setPeekBar: (edge, is) => set((state) => (
      (state.isPresentMode && state.peekBars[edge] !== is) ?
        {peekBars: {...state.peekBars, [edge]: is}} :
        {})),
    clearPeekBars: () => set((state) => (
      (state.peekBars.top || state.peekBars.bottom) ? {peekBars: {top: false, bottom: false}} : {})),
  }
}
