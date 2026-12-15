import {getHashParams, getObjectParams} from '../../utils/location'
import {occurrenceElementPathIds, resolveElementPathOccurrence} from '../../utils/occurrencePaths'
import {
  applyHiddenDiff,
  diffHidden,
  elementRef,
  occurrenceRef,
  parseRef,
  sceneGraphNamePaths,
} from '../../model/visibilityRefs'
import {HASH_PREFIX_DISPLAY, mergeDisplayTerms} from './displayHash'


/**
 * visibilityHash — hide and isolate state in the `#d:` permalink token
 * (#1250, design/new/model-display-controls.md §6.3), next to the Display
 * menu's `color` / `wire` / `res`:
 *
 *   #d:hide=e1234+e5678                  IFC: two elements hidden
 *   #d:hide=o1020254.367733              STEP: one occurrence hidden
 *   #d:hide=nUpper%20Jaw/teeth/Tooth_07  ADF: one tooth hidden
 *   #d:show=nUpper%20Jaw/facc            ADF: a default-hidden overlay shown
 *   #d:iso=e1234                         isolating one element
 *   #d:iso=o1020254.367733               isolating one STEP occurrence
 *   #d:hide=e7+o12+o13                   STEP: a whole product hidden, its
 *                                        own root-level geometry by its row
 *                                        id, its two children by path
 *   #d:color=src,hide=e12,iso=e34        with display terms
 *
 * Each term is a `+`-separated list of refs; visibilityRefs.js has the ref
 * vocabulary and how `hide` / `show` diff the hidden set against the loader's
 * defaults. `+` is free: `,` separates terms, and ref segments are
 * percent-escaped.
 *
 * A link with none of these terms leaves visibility alone when it loads, so a
 * model reloaded in place (a theme change) keeps what the user had.
 */


/** The `#d:` keys this module owns. */
export const VISIBILITY_KEYS = ['hide', 'show', 'iso']

/**
 * Past this many characters of visibility terms the link carries none of
 * them (§6.2's cap), rather than a partial state that looks complete.
 */
export const VISIBILITY_TERMS_MAX_CHARS = 1500

const LIST_SEP = '+'


/**
 * The refs describing the viewer's current hide / isolate state.
 *
 * @param {object} viewer ShareViewer, or null
 * @return {{hide: Array<string>, show: Array<string>, iso: Array<string>}}
 */
export function visibilityRefs(viewer) {
  const refs = {hide: [], show: [], iso: []}
  const isolator = viewer?.isolator
  const model = isolator?.ifcModel
  if (!model) {
    return refs
  }
  const names = isolator._isSceneGraphModel() ? sceneGraphNamePaths(model) : null
  const refOf = (id) => names?.refOf(id) ?? elementRef(id)
  const {hide, show} = typeof isolator.elementRuleEntries === 'function' ?
    ruleRefs(isolator) :
    diffHidden({
      childrenOf: isolator.spatialStructure,
      hiddenIds: isolator.hiddenIds,
      defaultHiddenIds: isolator.defaultHiddenIds,
      elementIds: isolator.visualElementsIds,
    })
  refs.hide = hide.map(refOf)
  refs.show = show.map(refOf)
  // The root is the selection permalink's first id; this token has no root.
  // An EMPTY path is a top-level STEP product's own root-level geometry,
  // which has no path to write: it goes by the product's row id, an `e` ref
  // `applyVisibilityHash` reads back as that geometry (#1924). Its children
  // were split off into occurrences of their own, written by path
  // (`IfcIsolator#splitProductOccurrences`).
  const occurrenceRefOf = ({nodeId, occurrencePath, solidExpressId}) => (occurrencePath.length === 0 ?
    elementRef(nodeId) :
    occurrenceRef(occurrenceElementPathIds(0, occurrencePath, solidExpressId).slice(1)))
  // Hides switched off (#2609) are left out: the link carries what is drawn,
  // so its recipient sees what the sender sees. A return keeps them, off
  // (visibilityState.js).
  const hidesOn = isolator.areHidesOff?.() !== true
  for (const occurrence of hidesOn ? isolator.hiddenOccurrencePaths.values() : []) {
    if (occurrence.occurrencePath) {
      refs.hide.push(occurrenceRefOf(occurrence))
    }
  }
  // An occurrence shown under a hidden one, or outside the isolation (#2546).
  for (const occurrence of hidesOn ? isolator.shownOccurrencePaths?.values() ?? [] : []) {
    if (occurrence.occurrencePath) {
      refs.show.push(occurrenceRefOf(occurrence))
    }
  }
  // An isolation switched off (#2609) is not drawn, so not written: as for
  // the hides above.
  if (isolator.tempIsolationModeOn) {
    // STEP occurrences isolate by path, like their hides.
    refs.iso = isolator.isolatedOccurrences ?
      isolator.isolatedOccurrences.map(occurrenceRefOf) :
      isolator.isolatedIds.map(refOf)
  }
  return refs
}


/**
 * The element rules as `hide` / `show` ids (#2546): each rule as it is, so
 * the recipient's rules are the sender's, and a hide made inside an
 * isolation still holds there once it ends. Against the loader's defaults,
 * which the reader starts from: a default hide is written only once it is
 * gone, as a `show`, which the reader takes as removing the default hide
 * (IfcIsolator#applyVisibilityRules: a `show` no hide above needs is
 * dropped). Not where a hide of the user's above it hides the node anyway
 * (Show all on an ADF, then its jaw hidden): there a `show` would be a rule
 * the reader draws the overlay by, which the sender did not, and the
 * reader's default hide draws the same (review of #2604, round 4). Under
 * such a hide it is written only while the sender draws the node, which an
 * isolation at or below the hide does (the jaw hidden, then the overlay
 * isolated): left out, the reader's default hide would sit inside the
 * isolation and blank it (round 5). As on main, the link under a hide of
 * the user's can't say the default went, only what is drawn: its recipient
 * differs from the sender once that hide or that isolation is taken away.
 *
 * Old readers read these right too: their cascade (visibilityRefs.js) is
 * the nearest rule, so a rule set read as a hidden-set diff draws the same.
 *
 * @param {object} isolator IfcIsolator
 * @return {{hide: Array<number>, show: Array<number>}}
 */
function ruleRefs(isolator) {
  const seeded = new Set(isolator.loadHiddenRoots?.() ?? [])
  // Switched off (#2609), the rules draw nothing, the loader's defaults
  // included: the link says so, which for a model that hides parts from its
  // load is a show on each default that is drawn (`isElementDrawn` below
  // reads the switches as the sender has them, so the recipient, who gets
  // no switch, draws what the sender draws).
  const rules = new Map(isolator.areHidesOff?.() === true ? [] : isolator.elementRuleEntries())
  const hide = []
  const show = []
  for (const [id, rule] of rules) {
    if (rule === 'show') {
      show.push(id)
    } else if (!seeded.has(id)) {
      hide.push(id)
    }
  }
  for (const id of seeded) {
    if (!rules.has(id) && (isolator.hasHideAbove?.(id) !== true || isolator.isElementDrawn?.(id) === true)) {
      show.push(id)
    }
  }
  return {hide, show}
}


/**
 * @param {{hide: Array<string>, show: Array<string>, iso: Array<string>}} refs
 * @return {object} `#d:` terms, key → value, '' for an empty list
 */
export function visibilityTerms(refs) {
  return Object.fromEntries(VISIBILITY_KEYS.map((key) => [key, (refs[key] ?? []).join(LIST_SEP)]))
}


/**
 * @param {object} terms from {@link visibilityTerms}
 * @return {boolean} true when the terms fit the link
 */
export function visibilityTermsFit(terms) {
  const length = Object.entries(terms)
    .reduce((sum, [key, value]) => sum + (value ? key.length + 1 + value.length : 0), 0)
  return length <= VISIBILITY_TERMS_MAX_CHARS
}


/**
 * Write the viewer's hide / isolate state into `#d:`, leaving the display
 * terms as they are. Past the size cap the visibility terms are dropped. A
 * no-op until the isolator has a model.
 *
 * @param {object} location window.location
 * @param {object} viewer ShareViewer
 * @param {object} [options] `{inPlace}`, as displayHash.js#mergeDisplayTerms
 * @return {boolean} false when the state was too large for the link
 */
export function writeVisibilityHash(location, viewer, options = {}) {
  // No model in the isolator yet: nothing to describe, and writing the empty
  // state would strip an incoming link's terms before they were applied.
  if (!viewer?.isolator?.ifcModel) {
    return true
  }
  const terms = visibilityTerms(visibilityRefs(viewer))
  const exact = visibilityRefsAreExact(viewer)
  const fits = exact && visibilityTermsFit(terms)
  if (!exact) {
    console.warn('visibilityHash: part of the hidden / isolated state has no exact ref; leaving it out')
  } else if (!fits) {
    console.warn('visibilityHash: hidden / isolated state is too large for the link; leaving it out')
  }
  mergeDisplayTerms(location, fits ? terms : Object.fromEntries(VISIBILITY_KEYS.map((key) => [key, null])), options)
  return fits
}


/**
 * Whether the refs `visibilityRefs` writes read back as exactly the state
 * held. A STEP occurrence entry marked `inexact` holds some of what its ref
 * names and not the rest: geometry at an assembly's own path, split from a
 * whole-product selection, that no row or geometry piece names alone
 * (`occurrencePaths.coverInstancesByOccurrences`, codex on #2001). Written
 * anyway, its ref would reopen more than was hidden. The link then carries
 * none of the state, as past the size cap, rather than a state that looks
 * complete.
 *
 * @param {object} viewer ShareViewer
 * @return {boolean}
 */
export function visibilityRefsAreExact(viewer) {
  const isolator = viewer?.isolator
  if (!isolator) {
    return true
  }
  const hiddenExact = isolator.areHidesOff?.() === true ||
    [...(isolator.hiddenOccurrencePaths?.values() ?? []),
      ...(isolator.shownOccurrencePaths?.values() ?? [])].every(({inexact}) => inexact !== true)
  const isolatedExact = !isolator.tempIsolationModeOn ||
    (isolator.isolatedOccurrences ?? []).every(({inexact}) => inexact !== true)
  return hiddenExact && isolatedExact
}


/**
 * Read the visibility terms from `#d:`.
 *
 * @param {object} location window.location
 * @return {{hide: Array<string>, show: Array<string>, iso: Array<string>}|null}
 *   null when the token has none of them
 */
export function readVisibilityHash(location) {
  const token = getHashParams(location, HASH_PREFIX_DISPLAY)
  const obj = token ? getObjectParams(token) : {}
  if (!VISIBILITY_KEYS.some((key) => typeof obj[key] === 'string')) {
    return null
  }
  return Object.fromEntries(VISIBILITY_KEYS.map((key) => [
    key, typeof obj[key] === 'string' ? obj[key].split(LIST_SEP).filter(Boolean) : [],
  ]))
}


/**
 * Apply a link's hide / isolate terms to the loaded model. A no-op when the
 * link has none. Refs that don't resolve against this model are skipped and
 * returned, so a stale or hand-edited link applies what it can.
 *
 * Call once the model, its NavTree root and the isolator are ready, and
 * after any in-place hidden-state reapply (`CadView#onViewer`), which this
 * replaces.
 *
 * @param {object} location window.location
 * @param {object} viewer ShareViewer
 * @param {object|null} rootElement the NavTree root, for STEP occurrence refs
 * @return {Array<string>} refs that didn't resolve
 */
export function applyVisibilityHash(location, viewer, rootElement) {
  const refs = readVisibilityHash(location)
  const isolator = viewer?.isolator
  const model = isolator?.ifcModel
  if (!refs || !model) {
    return []
  }
  const names = isolator._isSceneGraphModel() ? sceneGraphNamePaths(model) : null
  // Every element the model has: rendered, or a node in its tree. A link to
  // an edited revision can name an element that's gone, and isolating an id
  // the model doesn't have shows nothing at all.
  const known = new Set(isolator.visualElementsIds)
  for (const [parent, children] of Object.entries(isolator.spatialStructure)) {
    known.add(Number(parent))
    children.forEach((child) => known.add(child))
  }
  const unresolved = []
  // An `e` ref to a top-level STEP product with geometry of its own is that
  // geometry, which hides and isolates as an occurrence (see
  // `visibilityRefs`); its id owns none of it, and a one-row part's root is
  // not even in `known`.
  const productOf = (text) => {
    const ref = parseRef(text)
    return ref?.kind === 'e' && typeof isolator.productRootLevelOccurrence === 'function' ?
      isolator.productRootLevelOccurrence(ref.id, rootElement) :
      null
  }
  const resolveId = (text) => {
    const ref = parseRef(text)
    const id = ref?.kind === 'e' ? ref.id : (ref?.kind === 'n' && names ? names.idOf(ref.segments) : null)
    if (id === null || id === undefined || !known.has(id)) {
      unresolved.push(text)
      return null
    }
    return id
  }
  const occurrences = []
  const hideIds = []
  for (const text of refs.hide) {
    const product = productOf(text)
    if (product) {
      occurrences.push(product)
      continue
    }
    if (text.startsWith('o')) {
      const occurrence = resolveOccurrence(viewer, rootElement, parseRef(text))
      if (occurrence) {
        occurrences.push(occurrence)
      } else {
        unresolved.push(text)
      }
      continue
    }
    const id = resolveId(text)
    if (id !== null) {
      hideIds.push(id)
    }
  }
  const showIds = []
  const shownOccurrences = []
  for (const text of refs.show) {
    const product = productOf(text)
    if (product) {
      shownOccurrences.push(product)
      continue
    }
    if (text.startsWith('o')) {
      const occurrence = resolveOccurrence(viewer, rootElement, parseRef(text))
      if (occurrence) {
        shownOccurrences.push(occurrence)
      } else {
        unresolved.push(text)
      }
      continue
    }
    const id = resolveId(text)
    if (id !== null) {
      showIds.push(id)
    }
  }
  const isoOccurrences = []
  const isoIds = []
  for (const text of refs.iso) {
    const product = productOf(text)
    if (product) {
      isoOccurrences.push(product)
      continue
    }
    if (text.startsWith('o')) {
      const occurrence = resolveOccurrence(viewer, rootElement, parseRef(text))
      if (occurrence) {
        isoOccurrences.push(occurrence)
      } else {
        unresolved.push(text)
      }
      continue
    }
    const id = resolveId(text)
    if (id !== null) {
      isoIds.push(id)
    }
  }
  let isolation = null
  if (isoOccurrences.length > 0) {
    isolation = {occurrences: isoOccurrences}
  } else if (isoIds.length > 0) {
    isolation = {ids: isoIds}
  }

  if (typeof isolator.applyVisibilityRules === 'function') {
    // The link's terms are the rules themselves (#2546), over the loader's
    // defaults (scene-graph overlays), set at once: the one way a link and a
    // kept view state are put back.
    isolator.applyVisibilityRules({
      hide: [...(isolator.loadHiddenRoots?.() ?? []), ...hideIds],
      show: showIds,
      hiddenOccurrences: occurrences,
      shownOccurrences,
      isolation,
    })
  } else {
    const hidden = applyHiddenDiff({
      childrenOf: isolator.spatialStructure,
      hide: hideIds,
      show: showIds,
      defaultHiddenIds: isolator.defaultHiddenIds,
      elementIds: isolator.visualElementsIds,
    })
    // Start from nothing hidden or isolated, then build the link's state.
    isolator.resetTempIsolation()
    isolator.unHideAllElements()
    if (hidden.length > 0) {
      isolator.hideElementsById(hidden)
    }
    // Together, so the view is rebuilt once rather than per ref.
    if (occurrences.length > 0) {
      isolator.hideOccurrences(occurrences)
    }
    if (isolation?.occurrences) {
      isolator.isolateOccurrences(isolation.occurrences)
    } else if (isolation?.ids) {
      isolator.isolateElementsById(isolation.ids)
    }
  }
  if (unresolved.length > 0) {
    console.warn('visibilityHash: refs not found in this model:', unresolved.join(' '))
  }
  return unresolved
}


/**
 * Resolve an `o` ref the way the selection permalink resolves its element
 * path (`resolveElementPathOccurrence`), down to the instances to hide.
 * Also how the Assist view tools resolve `o` refs (tools/refs.js), so a
 * ref a tool accepts is one a permalink would.
 *
 * @param {object} viewer
 * @param {object|null} rootElement
 * @param {object|null} ref parsed `o` ref
 * @return {object|null} `{nodeId, instanceIds, occurrencePath, solidExpressId}`
 */
export function resolveOccurrence(viewer, rootElement, ref) {
  if (ref?.kind !== 'o' || typeof viewer.getInstanceIdsForOccurrencePath !== 'function') {
    return null
  }
  const instancesAt = (path, geometryExpressId, includeDescendants) =>
    viewer.getInstanceIdsForOccurrencePath(0, path, {includeDescendants, geometryExpressId})
  const {node, occurrencePath, solidExpressId} = resolveElementPathOccurrence({
    rootNode: rootElement,
    eltPathIds: ref.ids,
    hasGeometryAtPath: (path, geometryExpressId) => instancesAt(path, geometryExpressId, false).length > 0,
  })
  if (!occurrencePath) {
    return null
  }
  // Keyed like the NavTree eye (`HideToggleButton`'s `elementId`), so the
  // row's eye reads hidden: the solid when a body is meant, else the
  // occurrence's own node.
  const instanceIds = instancesAt(occurrencePath, solidExpressId, true)
  if (instanceIds.length === 0) {
    return null
  }
  return {
    nodeId: solidExpressId ?? Number(node.expressID),
    instanceIds,
    occurrencePath,
    solidExpressId,
  }
}
