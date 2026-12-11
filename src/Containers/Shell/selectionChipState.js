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
 * The store's `selectedElement` when it describes the selection on screen,
 * else null.
 *
 * CadView's properties effect (CadView.jsx, the one that awaits
 * `getItemProperties` and then calls `setSelectedElement`) does not clear
 * `selectedElement` when the selection changes. It keeps the previous
 * element's properties until the read for the new one lands, so for a moment
 * after selecting B the store still holds A's. Anything that names the
 * selection from it (the chip's label, a pin's label, a mention) must not
 * take A's name for B (review of #2592).
 *
 * The properties are current when their `expressID` is one of the two ids
 * that effect reads them for:
 *
 * - the last anchor (`selectedAnchorIds`, else `selectedElements`), its
 *   `lastId`. A created element's properties
 *   (editedTree.js#createdElementProperties) carry that id too.
 * - the leaf of `selectedOccurrencePath`, which the effect reads when
 *   `lastId` misses: a STEP scene pick on a cached GLB, where `lastId` is
 *   the shared shape and the leaf is the part's tree node.
 *
 * Properties without a numeric `expressID` (a molecule's,
 * loader/pdb.js) can't be checked, and are taken as current, as before.
 * They carry no Name, so a stale one names nothing.
 *
 * @param {object} state the store's
 * @return {object|null}
 */
export function currentSelectedElement(state) {
  const props = state.selectedElement ?? null
  if (!props) {
    return null
  }
  const id = Number(props.expressID)
  if (props.expressID === undefined || props.expressID === null || !Number.isFinite(id)) {
    return props
  }
  const anchors = (state.selectedAnchorIds?.length > 0) ? state.selectedAnchorIds : (state.selectedElements ?? [])
  if (anchors.length > 0 && Number(anchors[anchors.length - 1]) === id) {
    return props
  }
  const path = state.selectedOccurrencePath
  if (Array.isArray(path) && path.length > 0 && Number(path[path.length - 1]) === id) {
    return props
  }
  return null
}


/**
 * What the chip says (Follow-up G, #2498; the rule for several and for no
 * name from #2487, D17):
 *
 * - One element with a name: the name.
 * - Several: the first named element's name and how many more, "Wall A +3".
 * - None of them named, once that is known: "Selection <serial>", the
 *   serial from selectionPins.js#serialFor, so the same selection keeps its
 *   number on the page.
 * - While the name is on its way (the first element's properties haven't
 *   arrived): the count, "Selected N" on a desktop and "N" on a phone, as
 *   before.
 *
 * @param {object} args
 * @param {number} args.count elements selected
 * @param {string|null} args.name the selection's name (selectionPins.js
 *   #selectionName), null for none or not yet
 * @param {number|null} [args.serial] given when the selection is known to
 *   have no name
 * @param {boolean} args.isMobile
 * @return {{text: string, isName: boolean, label: string}} `text` drawn,
 *   `label` the accessible name and tooltip; `isName` when `text` is a name
 *   or "Selection N", the forms a pin keeps
 */
export function selectionChipLabel({count, name, serial = null, isMobile}) {
  const many = count > 1 ? ` (${count} elements)` : ''
  if (count >= 1 && name) {
    const text = count === 1 ? name : `${name} +${count - 1}`
    return {text, isName: true, label: `The selection: ${text}${many}`}
  }
  if (count >= 1 && Number.isInteger(serial)) {
    const text = `Selection ${serial}`
    return {text, isName: true, label: `The selection: ${text}${many}`}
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
  const {viewer, rootElement, searchIndex} = state
  const selectedElement = currentSelectedElement(state)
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
