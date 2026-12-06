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


/**
 * @param {boolean} isMobile
 * @return {{top: number, bottom: number}} the two bars' heights
 */
export function barHeights(isMobile) {
  return isMobile ?
    {top: BAR_HEIGHT_PHONE, bottom: BAR_HEIGHT_PHONE} :
    {top: TOP_BAR_HEIGHT_DESKTOP, bottom: BOTTOM_BAR_HEIGHT_DESKTOP}
}
