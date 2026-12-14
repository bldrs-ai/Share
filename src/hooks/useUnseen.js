import {useEffect, useState} from 'react'
import {readUnseenMarker, unseenStorageKey, unseenState} from '../utils/unseen'


/**
 * The unseen state of one channel's list, for an UnseenBadge
 * (Components/UnseenBadge.jsx; the rule is utils/unseen.js's).
 *
 * The marker is read again whenever the user may have looked at the list
 * elsewhere meanwhile, so the badge is right without a reload:
 * - `pageshow`: back to this page, including from the back/forward cache,
 *   where nothing remounts (the News link leaves the SPA for /blog);
 * - `visibilitychange` to visible: back to this tab after reading the list
 *   in another;
 * - `storage`: another tab wrote the marker while this one is open.
 *
 * @param {string} channel e.g. 'news'
 * @param {Array<{id: string, date: string}>|null} items The published items,
 *   newest first, or null while they are not known (no badge then)
 * @return {{kind: string, count: (number|undefined)}|null} the state, or null with no items
 */
export default function useUnseen(channel, items) {
  const [marker, setMarker] = useState(() => readUnseenMarker(channel))
  useEffect(() => {
    const reread = () => setMarker(readUnseenMarker(channel))
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        reread()
      }
    }
    const onStorage = (event) => {
      // `key` is null when the whole storage was cleared.
      if (event.key === null || event.key === unseenStorageKey(channel)) {
        reread()
      }
    }
    reread()
    window.addEventListener('pageshow', reread)
    window.addEventListener('storage', onStorage)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pageshow', reread)
      window.removeEventListener('storage', onStorage)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [channel])
  return items === null ? null : unseenState(items, marker)
}
