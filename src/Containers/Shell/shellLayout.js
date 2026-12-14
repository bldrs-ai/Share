import {PANEL_COLUMN_APPS, PANEL_COLUMN_SESSIONS, clampWidth} from '../../store/ShellSlice'


/**
 * The new shell's bar geometry (design/new/interface-shell.md §2.1, §2.3,
 * sizes from the owner's mocks). Numbers rather than theme values because
 * the theme has no bar heights; the colours and the radius do come from the
 * theme (§3.3).
 */


/** Desktop top bar: a ~40px row of floating capsules */
export const TOP_BAR_HEIGHT_DESKTOP = 40


/** Desktop bottom bar: a ~36px row of floating capsules */
export const BOTTOM_BAR_HEIGHT_DESKTOP = 36


/** Both bars on a phone: 52px, so a capsule inside can be a 44px target */
export const BAR_HEIGHT_PHONE = 52


/** A capsule's gap to its bar's edges and to its neighbours */
export const BAR_INSET = 4


/** A capsule's hairline: its width, in px (Capsule.jsx) */
export const CAPSULE_BORDER = 1


/**
 * How far a capsule control's wash (its Active, open or hover fill) is kept
 * from the capsule's hairline, the same on all four sides (Follow-up J,
 * #2507; Capsule.jsx#capsuleControlSx). The owner asked for an even inset
 * and gave no value; half a BAR_INSET.
 */
export const CAPSULE_WASH_INSET = 2


/**
 * @param {boolean} isMobile
 * @return {{top: number, bottom: number}} the two bars' heights
 */
export function barHeights(isMobile) {
  return isMobile ?
    {top: BAR_HEIGHT_PHONE, bottom: BAR_HEIGHT_PHONE} :
    {top: TOP_BAR_HEIGHT_DESKTOP, bottom: BOTTOM_BAR_HEIGHT_DESKTOP}
}


/** A control's size on a phone: the 44px touch target (§3.4, §8) */
export const TOUCH_TARGET = 44


/**
 * The desktop top bar's group of the path: it takes the width the other two
 * groups leave, from this basis, and holds the path at its left end, so the
 * actions sit at the bar's right end and the path starts by Sessions (the
 * mocks' `flex: 1 1 240px` breadcrumb region, Follow-up A).
 */
export const PATH_GROUP_BASIS = 240


/**
 * An icon's size in the shell's icon buttons, per control group (the mocks'
 * glyphs, Follow-up A): 20px in the desktop top bar's buttons, 18px in the
 * desktop bottom bar's, 16px in a desktop panel header's, 22px in a phone's
 * 44px targets, and 20px in a phone menu's rows. Picked by the button's size
 * (shellIconSize); a button can name its own.
 */
export const ICON_SIZE_TOP_DESKTOP = 20


/** The desktop bottom bar's icon buttons' glyph (see ICON_SIZE_TOP_DESKTOP) */
export const ICON_SIZE_BOTTOM_DESKTOP = 18


/** A desktop panel header's icon buttons' glyph (see ICON_SIZE_TOP_DESKTOP) */
export const ICON_SIZE_PANEL_DESKTOP = 16


/** A phone's 44px icon buttons' glyph (see ICON_SIZE_TOP_DESKTOP) */
export const ICON_SIZE_PHONE = 22


/** A phone menu row's leading glyph, as the Mobile board's More menu (see ICON_SIZE_TOP_DESKTOP) */
export const ICON_SIZE_MENU_PHONE = 20


/** A desktop panel header's height, from the mocks */
export const PANEL_HEADER_HEIGHT_DESKTOP = 30


/** A desktop panel header's buttons, from the mocks */
export const PANEL_BUTTON_DESKTOP = 26


/**
 * The glyph for an icon button of this size: the control group a size
 * belongs to (ICON_SIZE_TOP_DESKTOP). A desktop panel header's buttons are
 * PANEL_BUTTON_DESKTOP; the bottom bar's are its capsule's height (28px);
 * the top bar's theirs (32px); a phone's are TOUCH_TARGET.
 *
 * @param {number} buttonSize The button's width and height, in px
 * @return {number} the icon's size, in px
 */
export function shellIconSize(buttonSize) {
  if (buttonSize >= TOUCH_TARGET) {
    return ICON_SIZE_PHONE
  }
  if (buttonSize <= PANEL_BUTTON_DESKTOP) {
    return ICON_SIZE_PANEL_DESKTOP
  }
  if (buttonSize <= BOTTOM_BAR_HEIGHT_DESKTOP - (2 * BAR_INSET)) {
    return ICON_SIZE_BOTTOM_DESKTOP
  }
  return ICON_SIZE_TOP_DESKTOP
}


/** The gap between a panel header's title and its buttons, from the mocks */
export const PANEL_HEADER_GAP = 2


/** The space after a desktop panel header's last button, from the mocks */
export const PANEL_HEADER_PAD_END = '6px'


/**
 * The hosted Notes panel's body padding (Follow-up B, #2485): the mocks'
 * panel body, a little more on the start side, where the resize handle is
 */
export const NOTES_BODY_PAD = '12px 12px 12px 16px'


/** The gap between the hosted Notes panel's issues, from the mocks */
export const NOTES_ROW_GAP = '8px'


/** An issue row's padding in the hosted Notes panel, from the mocks */
export const NOTE_ROW_PAD = '6px 8px'


/** The gap between an issue row's head, its text and its chips, from the mocks */
export const NOTE_ROW_INNER_GAP = '5px'


/** An author's avatar in a hosted note on a desktop, from the mocks */
export const NOTE_AVATAR_DESKTOP = 20


/** An author's avatar in a hosted note on a phone, from the Mobile board */
export const NOTE_AVATAR_PHONE = 32


/** A note's chip (placemark, camera), from the mocks' placemark chip */
export const NOTE_CHIP_HEIGHT = 22


/** The rule down the left of an opened issue's comments: its width, from the mocks */
export const NOTE_THREAD_RULE = '2px'


/** The inset of a composer (the new-issue row, a comment's input), from the mocks */
export const NOTE_COMPOSER_PAD = '3px'


/**
 * The gap between the bottom bar's tool chips, from the mocks. Not before
 * the first since Follow-up J: a chip's wash is inset from the capsule's
 * hairline already (CAPSULE_WASH_INSET).
 */
export const TOOL_CHIPS_GAP = '2px'


/** The Vision menu's width, from the mocks */
export const VISION_MENU_WIDTH = 240


/** The selection menu's width, from the Mobile board */
export const SELECTION_MENU_WIDTH = 220


/** The hairline between the path's crumbs and Properties: its width, in px */
export const PATH_DIVIDER_WIDTH = '1px'


/** The hairline between the path's crumbs and Properties: its height, from the mocks */
export const PATH_DIVIDER_HEIGHT = '20px'


/**
 * The widest a crumb other than the last may grow in the path capsule; the
 * last takes what is left and ellipsizes first (the Mobile board's rule).
 * On a phone, a share of the path capsule, which stretches to the actions
 * and so has a width of its own.
 */
export const PATH_CRUMB_MAX_WIDTH = '40%'


/**
 * The same on a desktop: a share of the path's group (TopBar2-PathGroup, a
 * size container), not of the capsule (Follow-up J, #2507). The desktop
 * capsule is as wide as its content, so a percentage of it was circular:
 * the capsule took the crumb's whole width, then the crumb was cut to 40%
 * of that, and the difference was left empty at the capsule's right end.
 */
export const PATH_CRUMB_MAX_WIDTH_DESKTOP = '40cqw'


/**
 * The path capsule's padding at either end, between its hairline and what
 * it draws first and last (a desktop's source chip, the magnifier), from
 * the mocks' `padding: 0 8px`
 */
export const PATH_CAPSULE_PAD = 8


/**
 * The load report's card, hanging from the format chip (§2.1, Follow-up C):
 * its width, from the mocks. A phone never shows it (the format chip is a
 * desktop affordance).
 */
export const LOAD_REPORT_WIDTH = 348


/**
 * The viewport height the load report's card leaves free, so on a short
 * window it ends inside the viewport and scrolls inside (#2486 review): the
 * top bar and the inset above it, the 4px BarDropdown hangs the card under
 * the chip (one BAR_INSET), and two insets below the card. Its full log
 * still caps itself at LOAD_REPORT_LOG_MAX_HEIGHT.
 */
export const LOAD_REPORT_VIEWPORT_MARGIN = TOP_BAR_HEIGHT_DESKTOP + (4 * BAR_INSET)


/** The load report's label column (Model, Geometry, Units), from the mocks */
export const LOAD_REPORT_LABEL_WIDTH = 72


/** The tallest the load report's full log grows before it scrolls, from the mocks */
export const LOAD_REPORT_LOG_MAX_HEIGHT = 180


/** A Versions row's least height: two lines, the message and who and when, from the mocks */
export const VERSION_ROW_MIN_HEIGHT = 40


/** The radio dot at a Versions row's start, from the mocks */
export const VERSION_DOT_SIZE = 8


/** How far one Left/Right press on a resize handle moves it (§2.4) */
export const RESIZE_STEP = 16


/** The resize handle's grab width on a panel's edge, from the mocks */
export const RESIZE_HANDLE_WIDTH = 6


/** A phone sheet's height when half open (§2.4); full is 100% */
export const SHEET_HALF_HEIGHT = '46%'


/**
 * The shell's motion (§3.2): the bars' hide and show, and the phone sheet's
 * half/full change, which the mocks time the same. The curve is the theme's
 * `transitions.easing.easeInOut`, `cubic-bezier(0.4, 0, 0.2, 1)`.
 */
export const SHELL_MOTION_MS = 280


/**
 * How far a drag on the phone sheet's handle has to travel before it
 * changes the sheet's height; a shorter one is a tap and does nothing.
 */
export const SHEET_DRAG_THRESHOLD = 24


/**
 * How far a phone sheet at half height has to be dragged down before it
 * closes (Follow-up AH, #2596; Shell/panelClose.js#panelSheetDragOutcome).
 * Longer than a change of height: a sheet closed by mistake loses its
 * place (a scrolled list, an open issue).
 */
export const SHEET_DISMISS_THRESHOLD = 64


/** The path dropdown's width on a desktop (§2.2; the mocks' 320px, as Properties) */
export const PATH_DROPDOWN_WIDTH = 320


/**
 * The path dropdown's tallest (the mocks' 420px). Both modes fit their
 * content up to it: results by their own height, the tree by its row count
 * (Follow-up V, #2543; PathDropdown.jsx#treeBoxHeight). A longer tree
 * scrolls inside it.
 */
export const PATH_DROPDOWN_MAX_HEIGHT = 420


/**
 * The path dropdown's tallest on a phone: the mocks' 420px where the screen
 * has it, else most of what is left under the top bar, so the scene stays
 * visible under it. Content shorter than this fits, as on a desktop.
 */
export const PATH_DROPDOWN_HEIGHT_PHONE = `min(${PATH_DROPDOWN_MAX_HEIGHT}px, 60vh)`


/** The path dropdown's rows (the list/tree switch, a result, Up to parent), from the mocks */
export const PATH_ROW_HEIGHT = 28


/**
 * The path dropdown's search field (Follow-up C): the white field holding
 * the list/tree switch, the input and Close, from the mocks. A phone's is
 * TOUCH_TARGET.
 */
export const PATH_FIELD_HEIGHT = 28


/** A button inside the path dropdown's field (the switch's halves, Close), from the mocks */
export const PATH_FIELD_BUTTON = 22


/** The path dropdown's Structure / Type tabs on a desktop, from the mocks; a phone's are TOUCH_TARGET */
export const PATH_TAB_HEIGHT = 26


/** How far each depth of the path dropdown's tree is indented on a desktop, from the mocks */
export const PATH_TREE_INDENT = 14


/** How far each depth of the tree is indented on a phone, from the Mobile board */
export const PATH_TREE_INDENT_PHONE = 16


/** The tree's caret column on a desktop (a leaf keeps it empty), from the mocks */
export const PATH_TREE_CARET_WIDTH = 18


/** The tree's caret column on a phone, the Mobile board's 36px by the row's 44px */
export const PATH_TREE_CARET_WIDTH_PHONE = 36


/**
 * The inset around the path dropdown's tree list (its sides and bottom, and
 * above "Up to parent"), the theme's half step. Named because the tree's
 * box height is derived from it (PathDropdown.jsx#treeBoxHeight).
 */
export const PATH_TREE_PAD = 4


/**
 * The least a panel in a split column is drawn (Follow-up X, #2552): its
 * header and a few rows. Sized for the tallest header stack the splits
 * hold, the pinned tree's (its panel header, the Structure / Type tabs,
 * three of the tree's rows and the inset under them); Properties, Notes
 * and the chat show their header and a few lines in the same height.
 */
export const PANEL_SPLIT_MIN_HEIGHT = PANEL_HEADER_HEIGHT_DESKTOP + PATH_TAB_HEIGHT + (3 * PATH_ROW_HEIGHT) + PATH_TREE_PAD


/**
 * The most search results the list draws at once. A search for a type
 * (`IfcWall`, say) can match thousands of elements, which a plain list
 * can't draw quickly; the rest are named by a line under it.
 */
export const PATH_RESULTS_MAX = 200


/**
 * The Sessions drawer's width on a desktop before the user resizes it (§2.5;
 * the mocks' 264px). A phone's is the screen.
 */
export const SESSIONS_DRAWER_WIDTH = 264


/**
 * The narrowest a desktop Sessions drawer drags to (Follow-up I, #2506):
 * a session row still shows about a dozen characters of its label beside
 * its model count and its 26px More button, and the header its title
 * beside the collapse button. The mocks give no value.
 */
export const SESSIONS_DRAWER_WIDTH_MIN = 200


/**
 * The widest a desktop Sessions drawer drags to (Follow-up I): wide enough
 * for a long summary or file name whole, while a 1280px window keeps most of
 * its width for the scene. Past this the drawer is a page, not a column.
 */
export const SESSIONS_DRAWER_WIDTH_MAX = 480


/**
 * @param {object} state Store state
 * @return {number} the desktop Sessions drawer's width in px: the one the
 *   user dragged it to (ShellSlice `panelWidths`), clamped, else the default
 */
export function sessionsDrawerWidthOf(state) {
  return clampWidth(
    state.panelWidths[PANEL_COLUMN_SESSIONS] ?? SESSIONS_DRAWER_WIDTH,
    SESSIONS_DRAWER_WIDTH_MIN, SESSIONS_DRAWER_WIDTH_MAX)
}


/** A desktop drawer row (the Apps drawer's rows, which take it), from the mocks; a phone's is TOUCH_TARGET */
export const SESSIONS_ROW_HEIGHT = 28


/**
 * The Sessions drawer's type and spacing, from the mocks' Sessions drawer
 * (interface-shell.md "Follow-up O", #2520, has the table and each value's
 * token): `Main.dc.html` for a desktop, `Mobile.dc.html` for a phone, whose
 * rows are all TOUCH_TARGET tall. Sizes are px. The theme's type scale is
 * one 16px size, so the drawer's 15px, 14px and 12px text has no token:
 * these are the shell's own, here rather than in the drawer's `sx`. A
 * desktop's body and title are the owner's 15px (#2535, 2026-12-07: "sessions
 * drawer 15px where it's currently 13px"), not the mock's 13px; the line
 * height and row heights stay the mock's, which 15px text fits.
 *
 * Where the owner decided against the mock in Follow-up I (#2506) the
 * decision stands: session rows start at the list's edge (the phone mock
 * indents them), model rows keep their light, italic, secondary name, and
 * the drawer resizes. Group headings take the mock's caret on the left.
 */
const SESSIONS_METRICS_DESKTOP = Object.freeze({
  // Text: the owner's 15px (#2535; the mock's was 13px), on the mock's 20px
  // line; the title medium weight.
  textSize: 15,
  lineHeight: 20,
  titleSize: 15,
  titleLineHeight: 20,
  // A group heading's and a count's text.
  smallTextSize: 12,
  // The header: its title 12px in (BAR_INSET and this).
  titlePadStart: 8,
  // The list: 8px at the sides, 6px above, 8px below, 2px between rows.
  listPadX: 8,
  listPadTop: 6,
  listPadBottom: 8,
  rowGap: 2,
  // New and Search: 28px rows, an 18px icon 6px in, 8px to the label.
  actionRowHeight: 28,
  actionPadStart: 6,
  actionPadEnd: 8,
  actionGap: 8,
  actionIconSize: 18,
  searchGapBelow: 4,
  // A group heading: 26px, its 16px caret 2px in, 2px to the name.
  groupRowHeight: 26,
  groupPadStart: 2,
  groupPadEnd: 8,
  groupGap: 2,
  caretSize: 16,
  // A session: 28px, 8px at the sides, 8px to its count.
  sessionRowHeight: 28,
  sessionPadX: 8,
  sessionGap: 8,
  // Its count: a 12px box, 1px, then the number.
  countIconSize: 12,
  countGap: 1,
  // A session's models and Add model: 26px, 22px in, a 14px icon, 6px to the name.
  modelRowHeight: 26,
  modelPadStart: 22,
  modelGap: 6,
  modelIconSize: 14,
})
const SESSIONS_METRICS_PHONE = Object.freeze({
  ...SESSIONS_METRICS_DESKTOP,
  textSize: 14,
  titleSize: 16,
  titleLineHeight: 24,
  // The phone mock's 16px, with the bar's own BAR_INSET.
  titlePadStart: 12,
  listPadTop: 0,
  actionRowHeight: TOUCH_TARGET,
  actionIconSize: ICON_SIZE_MENU_PHONE,
  groupRowHeight: TOUCH_TARGET,
  caretSize: 18,
  sessionRowHeight: TOUCH_TARGET,
  sessionPadX: 12,
  modelRowHeight: TOUCH_TARGET,
  modelPadStart: 40,
  modelGap: 8,
  modelIconSize: 16,
})


/**
 * @param {boolean} isMobile
 * @return {object} the Sessions drawer's type and spacing for the form
 *   factor (see SESSIONS_METRICS_DESKTOP's comment)
 */
export function sessionsDrawerMetrics(isMobile) {
  return isMobile ? SESSIONS_METRICS_PHONE : SESSIONS_METRICS_DESKTOP
}


/** The Sessions drawer's menus' width (a group's or a row's More, the Bldrs mark), as the bars' menus */
export const DRAWER_MENU_WIDTH = 220


/**
 * The floating chat's height on a desktop (§2.6 gives its width, 440px,
 * not its height): the whole space between the bars, less a BAR_INSET
 * above and below, so a reply's bubbles show whole (the owner, #2501;
 * Follow-up H). It was a fixed 560px, which cut the upper bubbles off
 * while the screen above was free. The frame is anchored to the bottom
 * bar, so its top lands one inset under the top bar. There is no stored
 * height: the chat resizes only in width.
 *
 * Under a pinned tree (Follow-up X, #2552) the chat fits below it:
 * `top` is how far down the left column the tree reaches
 * (panelSplit.js#leftColumnLayout), and the frame's top lands one inset
 * under that instead.
 *
 * @param {{top: number, bottom: number}} bars barHeights' for a desktop
 * @param {number} [top] px of the left column above the chat, 0 for none
 * @return {string} a CSS length, against the shell's scene
 */
export function chatFloatHeight(bars, top = 0) {
  return `calc(100% - ${bars.top + top + bars.bottom + (2 * BAR_INSET)}px)`
}


/**
 * The floating chat's opacity slider in its header (Follow-up D, #2493;
 * the mocks' 144px): its width when there is room ...
 */
export const CHAT_VEIL_SLIDER_WIDTH = 144


/** ... and the least it shrinks to first, so the title never does (the mocks' 36px) */
export const CHAT_VEIL_SLIDER_MIN_WIDTH = 36


/**
 * The floating chat's width below which its header drops the opacity
 * slider and keeps the switch (Follow-up D review, #2493), so the controls
 * stay inside the frame. The windowed header without the slider: padding
 * 16 + 6, the title about 24, the switch 26, five 26px icon buttons
 * (Settings, Full scene, Pin, Minimize, Close; New chat left it in
 * Follow-up E) each with the theme's 5px button margin each side
 * (theme/Components.js) 180, six 2px gaps 12: 264, so the chat's floor is
 * 264 (ShellSlice CHAT_WIDTH_MIN; interface-shell.md "Follow-up F"). The
 * slider at its least adds 36 and a gap: 302, rounded up to a resize step
 * from the floor (264 + 3 x 16). The full-scene header has no Pin or
 * Minimize, so it keeps the slider down to its floor
 * (CHAT_FULL_SCENE_MIN_WIDTH, about 230 needed).
 */
export const CHAT_SLIDER_MIN_CHAT_WIDTH = 312


/** The veil's opacity slider moves in steps of this much (of 0 to 1) */
export const CHAT_VEIL_SLIDER_STEP = 0.05


/**
 * The floating chat's glass frame (Follow-up D, #2493): the mocks' strip
 * behind the header and the chat while it is hovered or focused, the
 * workspace paper at this alpha (the mocks' `#f5f5f5a0`, 0xa0 / 0xff) ...
 */
export const CHAT_GLASS_ALPHA = 0.63


/** ... blurring what is behind it by this many px, as the mocks' bubbles and frame do */
export const CHAT_GLASS_BLUR = 1


/**
 * The opacity switch beside the slider (the mocks' "Opacity on"): a ring
 * this wide, with a dot of CHAT_SWITCH_DOT inside it while on.
 */
export const CHAT_SWITCH_RING = 14


/** The opacity switch's dot, from the mocks */
export const CHAT_SWITCH_DOT = 7


/** The opacity switch's ring: its stroke, from the mocks */
export const CHAT_SWITCH_STROKE = 1.5


/**
 * The full-scene chat's narrowest (Follow-up D): it gives the right-hand
 * panels, the Cut/Display card and a floating Apps drawer their width, but
 * not past this, where a panel overlaps it instead. Wide enough for the
 * header's controls and a readable line; the mocks give no value.
 */
export const CHAT_FULL_SCENE_MIN_WIDTH = 320


/** The bld chip's widest on a desktop: its summary ellipsizes past it */
export const BLD_CHIP_MAX_WIDTH = 360


/**
 * The usage meter in the bld chip with the chat open: a bare track, its
 * sentence in the tooltip and the usage card (the mocks' 44x4 track,
 * Follow-up A). Its width.
 */
export const BLD_METER_TRACK_WIDTH = 44


/** The bld chip's meter track: its height, as the mocks' */
export const BLD_METER_TRACK_HEIGHT = 4


/** The hairline between the bld chip's meter and its model button: its height, from the mocks */
export const BLD_DIVIDER_HEIGHT = 14


/** The bld chip's model button: its label ellipsizes past this, from the mocks */
export const BLD_MODEL_MAX_WIDTH = 150


/** The usage card the bld chip's meter opens: its width, from the mocks */
export const BLD_USAGE_CARD_WIDTH = 264


/** The most characters of the last reply the bld chip shows before it ellipsizes */
export const BLD_SUMMARY_MAX_CHARS = 80


/** The chip's model settings dropdown: the width of the bars' other panels (the path dropdown, Properties) */
export const BLD_SETTINGS_WIDTH = PATH_DROPDOWN_WIDTH


/** The bld chip's `/` key cap: its side, a desktop chip's inner height less the capsule's padding */
export const BLD_KEY_CAP_SIZE = 18


/**
 * The Apps drawer's width on a desktop, floating or pinned, before the user
 * resizes it (§2.7; the mocks' 280px)
 */
export const APPS_DRAWER_WIDTH = 280


/**
 * The narrowest a desktop Apps drawer drags to (Follow-up I, #2506): an open
 * app's header (Back, its icon, its name, Stop) keeps its name readable, and
 * an app's frame keeps a usable width. The mocks give no value.
 */
export const APPS_DRAWER_WIDTH_MIN = 240


/**
 * The widest a desktop Apps drawer drags to (Follow-up I): the panels'
 * ceiling (ShellSlice PANEL_WIDTH_MAX), since an app's frame is a page and
 * gains from the width as a panel's body does.
 */
export const APPS_DRAWER_WIDTH_MAX = 560


/**
 * @param {object} state Store state
 * @return {number} the desktop Apps drawer's width in px, floating or
 *   pinned: the one the user dragged it to, clamped, else the default
 */
export function appsDrawerWidthOf(state) {
  return clampWidth(
    state.panelWidths[PANEL_COLUMN_APPS] ?? APPS_DRAWER_WIDTH,
    APPS_DRAWER_WIDTH_MIN, APPS_DRAWER_WIDTH_MAX)
}


/** The pinned Apps drawer collapsed to its app bar on the right edge (§2.7; the mocks' 46px) */
export const APP_BAR_WIDTH = 46


/** A desktop Apps drawer row (a running app, the app view's header), as the Sessions drawer's */
export const APPS_ROW_HEIGHT = SESSIONS_ROW_HEIGHT


/**
 * An app's icon in the Apps drawer's rows and the app bar: the old Apps
 * rail's 27px icon (Components/Apps/AppsRail.jsx), so an app looks the same
 * in either shell
 */
export const APP_ICON_SIZE = 27


/**
 * An open app's icon in its header (Follow-up I, #2506): the top bar's
 * glyph size, smaller than a row's APP_ICON_SIZE so the header keeps a
 * panel header's 30px height (a panel header's own 16px glyphs would lose
 * the app mark's detail).
 */
export const APP_ICON_SIZE_HEADER = ICON_SIZE_TOP_DESKTOP


/**
 * Present mode's edge zone on a desktop (§2.8, §3.2, Slice 9): the pointer
 * this close to the top or bottom edge of the shell's main area peeks that
 * hidden bar (useBarPeek.js).
 */
export const PEEK_EDGE_ZONE = 20


/**
 * How long a desktop peek stays after the last thing holding it lets go
 * (the pointer leaving the bar and what hangs from it, an input in it
 * losing focus), so a pointer that overshoots the bar for a moment doesn't
 * send it away. The spec asks for "a short delay" and gives no value.
 */
export const PEEK_LEAVE_DELAY_MS = 600


/**
 * A phone's Present mode handle (§2.8): the grip drawn at a hidden bar's
 * edge, the phone sheet's grip (PanelSheet.jsx), inside a TOUCH_TARGET hit
 * area. Its width.
 */
export const PRESENT_HANDLE_WIDTH = 40


/** The Present mode handle's grip: its height, as the sheet's */
export const PRESENT_HANDLE_HEIGHT = 4


/**
 * The selection chip's label (#2498, Follow-up G): an element's name is cut
 * with an ellipsis past this on a desktop, the full name in the tooltip.
 * The mocks give no width; about two thirds of the bld chip's summary.
 */
export const SELECTION_CHIP_LABEL_MAX_DESKTOP = 160


/** The same on a phone, so the chip, the bld chip and the eye share the bar */
export const SELECTION_CHIP_LABEL_MAX_PHONE = 120


/**
 * The selection chip's wash (Follow-up G): the scene's selection colour
 * (`palette.primary.sceneHighlight`) at this alpha, the alpha the theme's
 * `secondary.selected` wash (`#00F0FF40`) gives the same cyan.
 */
export const SELECTION_WASH_ALPHA = 0.25


/** The wash while the chip's card is open or the pointer is over it */
export const SELECTION_WASH_ALPHA_ACTIVE = 0.4
