import {alpha} from '@mui/material/styles'
import {mentionLabel} from '../../Components/Bot/chatMentions'
import {REF_SCHEME, refOfLinkUri} from '../../tools/refLinks'
import {refMaker, resolveRefs} from '../../tools/refs'
import {selectionRefs} from '../../tools/viewTools'
import {SELECTION_WASH_ALPHA, SELECTION_WASH_ALPHA_ACTIVE} from './shellLayout'


/**
 * The selection chip's small decisions (design/new/interface-shell.md §2.3,
 * "Follow-up G", #2498), kept out of SelectionChip.jsx so each is tested on
 * its own: what it says, its wash, and the mention it carries into the chat.
 */


/**
 * What the chip says. One element: its name, the same string its card's
 * first line shows (`name`, the top bar's element crumb,
 * pathCrumbs.js#elementCrumb, whose fallback for an unnamed element is its
 * type and express id, "Wall: 123"). Several, or one whose properties
 * haven't arrived yet: the count, "Selected N" on a desktop and "N" on a
 * phone, as before.
 *
 * @param {object} args
 * @param {number} args.count elements selected
 * @param {string|null} args.name the element crumb's label, for one
 * @param {boolean} args.isMobile
 * @return {{text: string, isName: boolean, label: string}} `text` drawn,
 *   `label` the accessible name and tooltip
 */
export function selectionChipLabel({count, name, isMobile}) {
  if (count === 1 && name) {
    return {text: name, isName: true, label: `The selection: ${name}`}
  }
  const label = `The selection: ${count} ${count === 1 ? 'element' : 'elements'}`
  return {text: isMobile ? String(count) : `Selected ${count}`, isName: false, label}
}


/**
 * The chip's tint: the scene's selection colour, from the one value the
 * viewer's selection material is set from (theme/Palette.js
 * `primary.sceneHighlight`, Containers/viewerTheme.js
 * #applySelectionMaterials), at a wash's alpha. Derived, not a second
 * literal, so the chip and the selected element can't drift apart.
 *
 * @param {object} theme the MUI theme
 * @param {boolean} [isActive] the card is open or the pointer is over it
 * @return {string} a CSS colour
 */
export function selectionWash(theme, isActive = false) {
  return alpha(theme.palette.primary.sceneHighlight, isActive ? SELECTION_WASH_ALPHA_ACTIVE : SELECTION_WASH_ALPHA)
}


// IFC's compressed GUID, canonical: 22 characters, the first `0`–`3`
// (model-edit.md §5).
const CANONICAL_GLOBAL_ID = /^[0-3][0-9A-Za-z_$]{21}$/


/**
 * The ref a mention of the one selected element carries: a stable ref
 * where the model gives one (model-edit.md §5), else the ref the
 * assistant's tools return for it (tools/viewTools.js#selectionRefs: `n` for
 * a scene graph, `o` for a STEP occurrence, `e` otherwise). Never a bare
 * express id.
 *
 * - IFC: `g<GlobalId>` when the element carries a canonical GlobalId and it
 *   resolves to this element now. On a GLB cache hit the search index has no
 *   GlobalIds (§5.1), so a `g` ref would not resolve: there the ref is `e`,
 *   as the assistant's own chips are on the same load.
 * - Everything else: the tools' ref, which their own chips use.
 *
 * @param {object} state the store's
 * @param {string} name the chip's label
 * @return {{label: string, ref: string}|null} null unless exactly one
 *   element is selected and it has a ref
 */
export function selectionMention(state, name) {
  const {viewer, rootElement, searchIndex, selectedElement} = state
  const label = mentionLabel(name)
  if ((state.selectedElements ?? []).length !== 1 || label === '' || !viewer) {
    return null
  }
  const refs = selectionRefs(viewer)
  if (refs.length !== 1) {
    return null
  }
  let ref = refs[0]
  const globalId = selectedElement?.GlobalId?.value
  const anchor = Number((state.selectedAnchorIds ?? [])[0])
  if (ref[0] !== 'o' && typeof globalId === 'string' && CANONICAL_GLOBAL_ID.test(globalId) && rootElement) {
    const {targets} = resolveRefs([`g${globalId}`], {viewer, rootElement, searchIndex})
    if (targets.length === 1 && targets[0].id === anchor && refMaker(viewer)(anchor) === ref) {
      ref = `g${globalId}`
    }
  }
  return refOfLinkUri(`${REF_SCHEME}${ref}`) === null ? null : {label, ref}
}
