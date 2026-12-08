import {isFeatureEnabled} from '../../FeatureFlags'
import {HoverLook} from './hoverOverlay'


/**
 * The look of a tree row's preview in the scene (#2555,
 * design/new/interface-shell.md Follow-up Y), in one place so it can be
 * swapped: the x-ray outline (the owner's words, xrayOutline.js), or with
 * `?feature=rowHoverFill` the scene's own hover fill, for comparing the two.
 *
 * @param {string} [search] the page's query; defaults to the location's
 * @return {string} a `HoverLook`
 */
export function treeRowHoverLook(search) {
  return isFeatureEnabled('rowHoverFill', search) ? HoverLook.FILL : HoverLook.OUTLINE
}
