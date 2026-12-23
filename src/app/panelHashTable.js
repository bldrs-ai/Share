import {HASH_PREFIX_ABOUT} from '../Components/About/hashState'
import {appsHashStep, appsHashValue, isAppsInLink} from '../Components/Apps/appsListState'
import {HASH_PREFIX_APPS} from '../Components/Apps/hashState'
import {HASH_PREFIX_BOT} from '../Components/Bot/hashState'
import {HASH_PREFIX_HELP} from '../Components/Help/hashState'
import {HASH_PREFIX_NAV_TREE} from '../Components/NavTree/hashState'
import {HASH_PREFIX_NOTES} from '../Components/Notes/hashState'
import {HASH_PREFIX_OPEN_MODEL} from '../Components/Open/hashState'
import {HASH_PREFIX_PROPERTIES} from '../Components/Properties/hashState'
import {HASH_PREFIX_SEARCH} from '../Components/Search/hashState'
import {HASH_PREFIX_SHARE} from '../Components/Share/hashState'
import {HASH_PREFIX_VERSIONS} from '../Components/Versions/hashState'


/**
 * Which panels have a token in the URL, and what each token follows. The one
 * table of the page's panel hashes: owner is the page (DESIGN.md
 * §"Controllers are not components"), the connector is
 * app/PanelHashes.jsx, mounted once by Share.jsx. A panel that is open in
 * the URL is open in the store (each slice reads its `hashState.js`
 * `isVisibleInitially` when the page starts), and from then on the flag
 * writes the token (hooks/useHashState.js: the flag wins), in either shell.
 * A new panel with a link adds one entry here and nothing to any button or
 * shell.
 *
 * Both shells (RootLandscape and `?feature=shell2`) draw their own buttons
 * and dialogs, and each button only flips its flag. Before this table each
 * button carried its own copy of the binding
 * (`ControlButtonWithHashState`), and the new shell had a second copy per
 * panel in Shell/ShellMounts.jsx, so a panel added to one was missing in the
 * other.
 *
 * @typedef {object} PanelHash
 * @property {string} id For tests and logs
 * @property {string} prefix The hash prefix (each feature's `hashState.js`)
 * @property {Function} isOpen `(state) => boolean`: the store's flag for the
 *   panel
 * @property {Function} isBound `(state, ctx) => boolean`: whether this page
 *   shows the panel at all, so owns its token. Where the answer is no the
 *   token is left exactly as the link had it
 * @property {Function} [value] `(state) => string`: for a panel whose token
 *   also says what it is open on (`apps:railing`), that value, '' for none.
 *   The slice reads it when the page starts, as it reads the flag, and the
 *   token follows it from then on. Without it the token's value is not this
 *   table's (hooks/useHashState.js)
 * @property {Function} [step] `(state) => string`: with `value`, the part
 *   of it whose change is a new history entry (which app is open); a change
 *   to the rest of the value (an app's state) rewrites the entry in place.
 *   Without it every change of value is an entry
 */


/**
 * What `isBound` may ask about the page beyond the store.
 *
 * @typedef {object} PanelHashContext
 * @property {boolean} isShell2 The new shell is on (`?feature=shell2`)
 * @property {boolean} isWorkspace The workspace shell is on (implied by shell2)
 * @property {boolean} isAssist The assistant is on (`?feature=assist`, implied
 *   by shell2)
 */


/**
 * The workspace shell without shell2 (`?feature=workspace`) moved Search and
 * About out of the places that carried their hashes (the over-canvas search
 * button, the bottom bar's logo) and into TopBar's own search and
 * LogoMenu, which write no token. The new shell writes them again.
 *
 * @param {PanelHashContext} ctx
 * @return {boolean}
 */
const isWhereBottomBarAndSearchButtonAre = (ctx) => !ctx.isWorkspace || ctx.isShell2


/** @type {Array<PanelHash>} */
export const PANEL_HASHES = [
  {
    id: 'notes',
    prefix: HASH_PREFIX_NOTES,
    isOpen: (state) => state.isNotesVisible,
    isBound: (state) => state.isNotesEnabled,
  },
  {
    id: 'properties',
    prefix: HASH_PREFIX_PROPERTIES,
    isOpen: (state) => state.isPropertiesVisible,
    // The old shell draws its Properties button only while an element is
    // selected (OperationsGroup), and the token followed the button. The new
    // shell's top-bar button is always there, so its token is kept whether or
    // not an element is selected.
    isBound: (state, ctx) => state.isPropertiesEnabled && (ctx.isShell2 || state.selectedElement !== null),
  },
  {
    id: 'versions',
    prefix: HASH_PREFIX_VERSIONS,
    isOpen: (state) => state.isVersionsVisible,
    isBound: (state) => state.isVersionsEnabled,
  },
  {
    // Under shell2 `isSearchBarVisible` means the path dropdown is open on
    // its results (Shell/pathDropdownState.js).
    id: 'search',
    prefix: HASH_PREFIX_SEARCH,
    isOpen: (state) => state.isSearchBarVisible,
    isBound: (state, ctx) => state.isSearchEnabled && isWhereBottomBarAndSearchButtonAre(ctx),
  },
  {
    // Under shell2 `isNavTreeVisible` means the path dropdown is open on the
    // tree.
    id: 'navTree',
    prefix: HASH_PREFIX_NAV_TREE,
    isOpen: (state) => state.isNavTreeVisible,
    isBound: (state) => state.isNavTreeEnabled,
  },
  {
    id: 'open',
    prefix: HASH_PREFIX_OPEN_MODEL,
    isOpen: (state) => state.isOpenModelVisible,
    isBound: (state) => state.isOpenEnabled,
  },
  {
    // The store opens About on a first visit as well as on `#about:`
    // (About/hashState.js#isVisibleInitially), so a first visit writes the
    // token.
    id: 'about',
    prefix: HASH_PREFIX_ABOUT,
    isOpen: (state) => state.isAboutVisible,
    isBound: (state, ctx) => isWhereBottomBarAndSearchButtonAre(ctx),
  },
  {
    // `apps:` is the listing, `apps:railing~<state>,events` an open app
    // with its state and another running beside it (AppsSlice reads it at
    // the page's start; Apps/appsLink.js has the grammar).
    id: 'apps',
    prefix: HASH_PREFIX_APPS,
    // The term outlives a closed Apps on an app's live model, whose inputs
    // it holds (appsListState.js#isAppsInLink).
    isOpen: isAppsInLink,
    isBound: (state) => state.isAppsEnabled,
    value: appsHashValue,
    step: appsHashStep,
  },
  {
    id: 'bot',
    prefix: HASH_PREFIX_BOT,
    isOpen: (state) => state.isBotVisible,
    isBound: (state, ctx) => ctx.isAssist,
  },
  {
    // ShareControl swaps the button for a gate on a local file, and mounts
    // no dialog then, so a flag left over from another model must not write
    // `#share:` for a dialog that can't open.
    id: 'share',
    prefix: HASH_PREFIX_SHARE,
    isOpen: (state) => state.isShareVisible,
    isBound: (state) => state.isShareEnabled && state.modelPath?.isUploadedFile !== true,
  },
  {
    // The old shell's HelpControl only ever read `#help:`, so a link's token
    // stayed in the URL after the dialog closed; the new shell's Bldrs menu
    // opens it and this keeps the token in step.
    id: 'help',
    prefix: HASH_PREFIX_HELP,
    isOpen: (state) => state.isHelpVisible,
    isBound: (state, ctx) => ctx.isShell2,
  },
]
