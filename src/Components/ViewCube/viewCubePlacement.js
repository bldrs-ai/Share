/**
 * Where the ViewCube widget sits (ViewCube.jsx): one rule for everything that
 * can take the window's right or bottom edge from it (design/new/
 * interface-shell.md "Follow-up U", #2535).
 *
 * - **Drawers** (`drawerInset`): the old shell's right drawer, the Apps
 *   drawer (the new shell's real width, appsState.js#appsViewCubeInset) and
 *   the Apps rail, summed by ViewCube.jsx as before. A right-anchored cube
 *   sits that far in from its usual margin.
 * - **The new shell's chat** (`leftInset`, Follow-up AI, #2597): pinned or
 *   floating on the left, it is cleared by a left-anchored cube, which sits
 *   its usual margin from the chat's right edge
 *   (Containers/Shell/chatState.js#chatViewCubeInset). It is never in
 *   `drawerInset`: a right-anchored cube doesn't move for it.
 * - **The open view menu** (`menuEdge`, the new shell only): the Cut or
 *   Display card on a desktop, the Cut or Display sheet on a phone, measured
 *   where it is drawn (Containers/Shell/viewMenuEdge.js), so a card moved
 *   left of a panel or a floating Apps drawer, or grown by its rows, is
 *   still cleared. On a desktop a right-anchored cube moves to the card's
 *   left, `VIEW_CUBE_MENU_GAP` clear of it, at its usual height: the card
 *   already sits left of every drawer and panel, so its edge and the
 *   drawers' inset are compared, never added. On a phone the sheet spans
 *   the width, so the cube moves up above it instead, and is hidden when
 *   the sheet leaves it no room (a full-height sheet).
 *
 * The cube's container is the viewer's, which CadView keeps at the window's
 * size (interface-shell.md §2.4), so an edge measured from the window is an
 * edge measured from the cube's container.
 */


/** The cube's square: the cube and its ring of buttons. */
export const WIDGET_SIZE_PX = 200


/** The cube's distance from the top or bottom edge, clear of the toolbars. */
export const VERTICAL_INSET_PX = 80


/** The cube's distance from the left or right edge. */
export const MARGIN_PX = 20


/**
 * The gap between the cube and an open view menu: the same as its margin to
 * the window's edge, so beside the card it looks as it does at the edge.
 */
export const VIEW_CUBE_MENU_GAP = MARGIN_PX


const RIGHT_ANCHORED = new Set(['upper-right', 'bottom-right'])
const BOTTOM_ANCHORED = new Set(['bottom-left', 'bottom-right'])


/**
 * @param {object} args
 * @param {string} args.position One of ViewCube.jsx's corner keys
 * @param {boolean} args.isMobile The phone form factor
 * @param {number} args.drawerInset px the drawers take at the right edge
 * @param {{fromRight: number, fromBottom: number}|null} args.menuEdge The
 *   open view menu's left and top edges, in px from the window's right and
 *   bottom; null with none open
 * @param {number} args.viewportHeight The window's height in px
 * @param {number} [args.leftInset] px the chat takes at the left edge (the
 *   new shell only; 0 in the old shell)
 * @return {{left: number, right: number, top: number, bottom: number, isHidden: boolean}}
 *   px offsets for the anchored sides, and whether to hide the widget
 */
export function viewCubePlacement({position, isMobile, drawerInset, menuEdge, viewportHeight, leftInset = 0}) {
  const placement = {
    left: MARGIN_PX + (isMobile ? 0 : leftInset),
    right: MARGIN_PX + (isMobile ? 0 : drawerInset),
    top: VERTICAL_INSET_PX,
    bottom: VERTICAL_INSET_PX,
    isHidden: false,
  }
  if (!menuEdge) {
    return placement
  }
  if (!isMobile) {
    if (RIGHT_ANCHORED.has(position)) {
      placement.right = Math.max(placement.right, menuEdge.fromRight + VIEW_CUBE_MENU_GAP)
    }
    return placement
  }
  // A phone's sheet is the window's width: every corner is under it or
  // above it.
  const sheetTop = viewportHeight - menuEdge.fromBottom
  if (BOTTOM_ANCHORED.has(position)) {
    placement.bottom = Math.max(placement.bottom, menuEdge.fromBottom + VIEW_CUBE_MENU_GAP)
    const cubeTop = viewportHeight - placement.bottom - WIDGET_SIZE_PX
    placement.isHidden = cubeTop < VERTICAL_INSET_PX
  } else {
    placement.isHidden = placement.top + WIDGET_SIZE_PX + VIEW_CUBE_MENU_GAP > sheetTop
  }
  return placement
}
