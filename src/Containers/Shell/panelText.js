/**
 * The type a panel's body is set in (interface-shell.md "Panel bodies", the
 * 2026-12-11 redesign pass). The theme has one 16px size, so these are the
 * shell's own, and they are the Sessions drawer's (shellLayout.js
 * SESSIONS_METRICS_*): the owner's 15px body on a desktop (#2535), 14px on
 * a phone, 12px for a section label or a secondary line, all on a 20px line.
 * Sizes are px.
 */
export const PANEL_TEXT_DESKTOP = Object.freeze({textSize: 15, lineHeight: 20, smallTextSize: 12})
export const PANEL_TEXT_PHONE = Object.freeze({textSize: 14, lineHeight: 20, smallTextSize: 12})


/**
 * @param {boolean} isMobile
 * @return {{textSize: number, lineHeight: number, smallTextSize: number}}
 */
export function panelText(isMobile) {
  return isMobile ? PANEL_TEXT_PHONE : PANEL_TEXT_DESKTOP
}
