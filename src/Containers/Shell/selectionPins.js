import {decodeIFCString} from '@bldrs-ai/ifclib'
import {nodeName, nodesById, resolveRefs} from '../../tools/refs'
import {selectionRefs} from '../../tools/viewTools'
import {parseRef} from '../../model/visibilityRefs'
import {currentSelectedElement} from './selectionChipState'


/**
 * Pinned selection chips (design/new/interface-shell.md §2.3, "Follow-up
 * AA", #2487). A pin keeps a selection's chip in the bottom bar after the
 * selection moves on; clicking it selects the same element(s) again,
 * through the assistant's element chips' call (tools/viewTools.js
 * #selectAndFrame), so the scene, the tree, Properties, the crumb and the
 * link follow as for any selection.
 *
 * A pin is `{key, refs, label, count}`:
 * - `key`: the selection as the tools name it on this load
 *   (viewTools.js#selectionRefs, sorted), so the bar can tell which chip is
 *   the selection on screen whichever way it was made.
 * - `refs`: what a click selects. Stable refs (model-edit.md §5): an IFC
 *   element's `g<GlobalId>` where the load has it and it resolves to that
 *   element, a STEP occurrence's `o` path, a scene graph's `n` name path;
 *   else the tools' `e` ref (an IFC element on a GLB cache hit, whose index
 *   carries no GlobalIds, §5.1). Never a bare express id or batch id.
 * - `label`: the chip's text when pinned, kept so it doesn't change under
 *   the user (an unnamed element's "Selection 3" keeps its number).
 * - `count`: elements in it, for the tooltip.
 *
 * Where pins live (D18): per model (routes/modelIdentity), in page memory
 * here, for the page's life. Not in the store's per-model fields, not in
 * storage and not in the URL: a reload forgets them and a link recipient
 * gets none. An in-app switch shows the other model's pins, and a return
 * shows this model's again. Nothing about a pin goes to analytics or
 * Sentry.
 *
 * The rules are pure functions, tested on their own; the page-memory
 * store below them is an external store for `useSyncExternalStore`.
 */


/** Chips drawn before the rest go into the `+N` chip's menu (D16) */
export const SELECTION_CHIPS_MAX_DESKTOP = 3
/** The same on a phone, where the bar also holds the bld chip and the eye */
export const SELECTION_CHIPS_MAX_PHONE = 1


/**
 * @param {Array<string>} refs
 * @return {string} the selection's key: its refs, sorted, so the same
 *   elements selected in another order are one pin; '' for none
 */
export function selectionKey(refs) {
  return [...(refs ?? [])].map(String).sort().join(' ')
}


/**
 * Pin a selection. Pinning one already pinned (the same key) changes
 * nothing: one selection is one chip.
 *
 * @param {Array<object>} pins in pin order
 * @param {object} pin
 * @return {Array<object>} the same array when nothing changed
 */
export function addPin(pins, pin) {
  if (!pin || !pin.key || !Array.isArray(pin.refs) || pin.refs.length === 0 ||
    pins.some((held) => held.key === pin.key)) {
    return pins
  }
  return [...pins, pin]
}


/**
 * @param {Array<object>} pins
 * @param {string} key
 * @return {Array<object>} without that pin; the same array when it wasn't
 */
export function removePin(pins, key) {
  return pins.some((pin) => pin.key === key) ? pins.filter((pin) => pin.key !== key) : pins
}


/**
 * The pins drawn now. A pin whose refs don't all resolve in the model on
 * screen (an edit deleted its element; the model isn't ready yet) is left
 * out while they don't, and kept: it comes back if they resolve again (the
 * edit is undone). A pin is never redirected to another element.
 *
 * @param {Array<object>} pins
 * @param {Function} resolves `(pin) => boolean`
 * @return {Array<object>}
 */
export function shownPins(pins, resolves) {
  return pins.filter((pin) => resolves(pin))
}


/**
 * The bottom bar's row of selection chips, in order: the pinned chips in the
 * order they were pinned, then the selection's own chip when it isn't
 * pinned (nearest the eye, where it was before pins). The chip of the
 * selection on screen is marked active, pinned or not.
 *
 * Past `max` chips (D16), the selection's chip always stays, the most
 * recently pinned fill the other places, and the rest, oldest first, go to
 * the `+N` chip's menu.
 *
 * @param {object} args
 * @param {Array<object>} args.pins shown pins, in pin order
 * @param {string} args.activeKey the selection's key ('' while it has no
 *   refs yet: the model's tree isn't there)
 * @param {boolean} [args.hasActive] something is selected; by default, a
 *   key was given
 * @param {number} args.max chips drawn before the rest overflow
 * @return {object} `{chips, overflow}`: `chips` each `{pin, isActive}`,
 *   `pin` null for the unpinned selection's chip; `overflow` the pins in
 *   the `+N` menu
 */
export function chipRow({pins, activeKey, hasActive = activeKey !== '', max}) {
  const isPinnedActive = hasActive && activeKey !== '' && pins.some((pin) => pin.key === activeKey)
  const entries = pins.map((pin) => ({pin, isActive: isPinnedActive && pin.key === activeKey}))
  if (hasActive && !isPinnedActive) {
    entries.push({pin: null, isActive: true})
  }
  if (entries.length <= max) {
    return {chips: entries, overflow: []}
  }
  const keep = new Set(entries.filter((entry) => entry.isActive))
  for (let i = entries.length - 1; i >= 0 && keep.size < max; i--) {
    keep.add(entries[i])
  }
  return {
    chips: entries.filter((entry) => keep.has(entry)),
    overflow: entries.filter((entry) => !keep.has(entry)).map((entry) => entry.pin),
  }
}


// IFC's compressed GUID, canonical: 22 characters, the first `0`–`3`
// (model-edit.md §5).
const CANONICAL_GLOBAL_ID = /^[0-3][0-9A-Za-z_$]{21}$/


/**
 * The selection on screen as the chips key it: the tools' refs for it
 * (viewTools.js#selectionRefs), sorted (#selectionKey). All the row needs at
 * render, to mark the active chip and find its pin; nothing is resolved.
 *
 * @param {object} state the store's
 * @return {string} '' with nothing selected or no viewer
 */
export function selectionPinKey(state) {
  return state.viewer ? selectionKey(selectionRefs(state.viewer)) : ''
}


/**
 * The selection on screen as a pin's refs: the tools' refs for it
 * (viewTools.js#selectionRefs: `o` for a STEP occurrence, a multi-selection's
 * own occurrences included, `n` on a scene graph, else `e`), each `e`
 * upgraded to `g<GlobalId>` when the element carries a canonical GlobalId
 * that resolves back to it now. The same rule as a chat mention's ref
 * (selectionChipState.js#selectionMention), for every element.
 *
 * Worked out when the user pins, not at render (review of #2592), and in
 * one resolveRefs call for the whole selection: each call indexes the
 * model's tree and geometry (refs.js#resolveRefs), so a call per element
 * cost the selection's size times the model's. resolveRefs drops a repeated
 * ref, so two elements whose GlobalIds are the same share one answer, and
 * only the element it names takes the `g` ref, as a call each gave.
 *
 * @param {object} state the store's
 * @return {{key: string, refs: Array<string>}} key '' and no refs with
 *   nothing selected or no viewer
 */
export function selectionPinRefs(state) {
  const {viewer, rootElement, searchIndex, editContext} = state
  const selectedElement = currentSelectedElement(state)
  if (!viewer) {
    return {key: '', refs: []}
  }
  const canonical = selectionRefs(viewer)
  const key = selectionKey(canonical)
  if (!rootElement) {
    return {key, refs: canonical}
  }
  // Each `e` ref's candidate `g` ref, or null.
  const candidates = canonical.map((ref) => {
    const parsed = parseRef(ref)
    if (parsed?.kind !== 'e') {
      return null
    }
    const fromIndex = searchIndex?.getGlobalIdByExpressId?.(String(parsed.id))
    const fromProps = Number(selectedElement?.expressID) === parsed.id ? selectedElement?.GlobalId?.value : null
    const globalId = typeof fromIndex === 'string' ? fromIndex : fromProps
    if (typeof globalId !== 'string' || !CANONICAL_GLOBAL_ID.test(globalId)) {
      return null
    }
    return {id: parsed.id, ref: `g${globalId}`}
  })
  const asked = candidates.filter(Boolean).map(({ref}) => ref)
  if (asked.length === 0) {
    return {key, refs: canonical}
  }
  let idOf
  try {
    const {targets} = resolveRefs(asked, {viewer, rootElement, searchIndex, editContext})
    idOf = new Map(targets.filter((target) => target.kind === 'id').map((target) => [target.ref, target.id]))
  } catch {
    return {key, refs: canonical}
  }
  const refs = canonical.map((ref, i) => {
    const candidate = candidates[i]
    return (candidate && idOf.get(candidate.ref) === candidate.id) ? candidate.ref : ref
  })
  return {key, refs}
}


/**
 * The selection's name, for its chip (D17): one element's own name; for
 * several, the first named element's, in anchor order. CadView reads
 * properties for the last anchor only (`selectedElement`, what Properties
 * shows), so that one's name comes from them and the others' from the
 * tree. `isKnown` is false until the properties for this selection have
 * arrived, so a chip doesn't take a "Selection N" serial for a name that is
 * on its way. Properties left from the selection before count as not
 * arrived (selectionChipState.js#currentSelectedElement), or the chip and a
 * pin would take that element's name.
 *
 * @param {object} state the store's
 * @return {object} `{name, isKnown}`, `name` null for none
 */
export function selectionName(state) {
  const {rootElement} = state
  const selectedElement = currentSelectedElement(state)
  if (!selectedElement) {
    return {name: null, isKnown: false}
  }
  let own = ''
  try {
    own = decodeIFCString(String(selectedElement.Name?.value ?? '')).trim()
  } catch {
    own = String(selectedElement.Name?.value ?? '').trim()
  }
  const anchors = (state.selectedAnchorIds ?? []).map(Number)
  if (anchors.length > 1 && rootElement) {
    const nodes = nodesById(rootElement)
    const ownId = Number(selectedElement.expressID)
    for (const id of anchors) {
      const name = (id === ownId && own !== '') ? own : nodeName(nodes.get(id))
      if (name !== '') {
        return {name, isKnown: true}
      }
    }
  }
  return {name: own !== '' ? own : null, isKnown: true}
}


/**
 * @param {object} state the store's
 * @return {number} elements selected, as the chip counts them: the anchors
 *   (a selected container is one), else the selected ids
 */
export function selectionCount(state) {
  const anchors = state.selectedAnchorIds ?? []
  return anchors.length > 0 ? anchors.length : (state.selectedElements ?? []).length
}


/**
 * The pins whose every ref resolves in the model on screen, in one
 * resolveRefs call for all of them (review of #2592): each call indexes the
 * model's tree and geometry, so a call per pin, or per element, would cost
 * that many passes over the model at every render of the row.
 *
 * @param {Array<object>} pins
 * @param {object} state the store's
 * @return {Set<string>} the keys of the pins that resolve
 */
export function resolvingPinKeys(pins, state) {
  const {viewer, rootElement, searchIndex, editContext, isModelReady} = state
  if (pins.length === 0 || !isModelReady || !viewer?.isolator || !rootElement) {
    return new Set()
  }
  let unresolved
  try {
    const refs = [...new Set(pins.flatMap((pin) => pin.refs))]
    unresolved = new Set(resolveRefs(refs, {viewer, rootElement, searchIndex, editContext}).unresolved.map(({ref}) => ref))
  } catch {
    return new Set()
  }
  return new Set(pins.filter((pin) => pin.refs.every((ref) => !unresolved.has(ref))).map((pin) => pin.key))
}


/**
 * @param {object} pin
 * @param {object} state the store's
 * @return {boolean} every ref of the pin resolves in the model on screen
 */
export function pinResolves(pin, state) {
  return resolvingPinKeys([pin], state).has(pin.key)
}


// The page-memory store: pins per model, and the serials of unnamed
// selections (one counter for the page, so "Selection 2" is never two
// selections on a page).
const EMPTY = Object.freeze([])
let pinsByModel = new Map()
let serials = new Map()
let nextSerial = 1
const listeners = new Set()


/** @param {Map} next */
function publish(next) {
  pinsByModel = next
  listeners.forEach((cb) => cb())
}


/**
 * @param {string|null} modelId routes/modelIdentity's
 * @return {Array<object>} that model's pins, in pin order; the same array
 *   until they change
 */
export function pinsOf(modelId) {
  return (modelId && pinsByModel.get(modelId)) || EMPTY
}


/**
 * @param {string|null} modelId
 * @param {object} pin
 */
export function pinSelection(modelId, pin) {
  if (!modelId) {
    return
  }
  const before = pinsOf(modelId)
  const after = addPin(before, pin)
  if (after !== before) {
    publish(new Map(pinsByModel).set(modelId, after))
  }
}


/**
 * @param {string|null} modelId
 * @param {string} key
 */
export function unpinSelection(modelId, key) {
  const before = pinsOf(modelId)
  const after = removePin(before, key)
  if (after !== before) {
    publish(new Map(pinsByModel).set(modelId, after))
  }
}


/**
 * An unnamed selection's number, "Selection <serial>". The same selection
 * of the same model keeps its number for the page's life; each new one
 * takes the next.
 *
 * @param {string|null} modelId
 * @param {string} key
 * @return {number}
 */
export function serialFor(modelId, key) {
  const id = `${modelId ?? ''} ${key}`
  if (!serials.has(id)) {
    serials.set(id, nextSerial++)
  }
  return serials.get(id)
}


/**
 * @param {Function} cb
 * @return {Function} unsubscribe
 */
export function subscribePins(cb) {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}


/** For tests: forget every pin and serial. */
export function resetSelectionPins() {
  serials = new Map()
  nextSerial = 1
  publish(new Map())
}
