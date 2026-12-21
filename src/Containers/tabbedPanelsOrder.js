import {HASH_PREFIX_APPS} from '../Components/Apps/hashState'
import {HASH_PREFIX_BOT} from '../Components/Bot/hashState'
import {HASH_PREFIX_NAV_TREE} from '../Components/NavTree/hashState'
import {HASH_PREFIX_NOTES} from '../Components/Notes/hashState'
import {HASH_PREFIX_PROPERTIES} from '../Components/Properties/hashState'
import {HASH_PREFIX_VERSIONS} from '../Components/Versions/hashState'


/** The hash prefix of each of a phone's tabbed panels (TabbedPanels.jsx). */
export const PANEL_PREFIXES = {
  apps: HASH_PREFIX_APPS,
  nav: HASH_PREFIX_NAV_TREE,
  notes: HASH_PREFIX_NOTES,
  props: HASH_PREFIX_PROPERTIES,
  bot: HASH_PREFIX_BOT,
  versions: HASH_PREFIX_VERSIONS,
}


/**
 * The order to add panels that became visible together, which is what a
 * link does: every panel it names is open from the page's first render.
 * TabbedPanels shows the panel added last, so the order decides which tab
 * a link opens on.
 *
 * A panel's token is appended to the hash when the panel opens, so the
 * link's own order is the order its author opened them in, and the last
 * token is the panel they were looking at (`#i:;apps:railing`: Notes, then
 * the Railing app). Panels with a token are added in that order, after any
 * without one (opened by something other than a link), which keep the
 * order given. Before this the fixed key order decided, so that link
 * opened on Notes with the app hidden behind its tab.
 *
 * @param {Array<string>} keys Panel keys that became visible, in key order
 * @param {string} hash The page's hash, with or without its `#`
 * @return {Array<string>} the keys, in the order to add them
 */
export function panelsInLinkOrder(keys, hash) {
  const names = hash.replace(/^#/, '').split(';').map((set) => set.split(':')[0])
  const position = (key) => names.indexOf(PANEL_PREFIXES[key])
  return [...keys].sort((a, b) => position(a) - position(b))
}
