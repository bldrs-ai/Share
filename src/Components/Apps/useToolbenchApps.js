import {useEffect} from 'react'
import useStore from '../../store/useStore'
import {loadToolbenchApps} from './toolbenchActions'


/**
 * Connects the page to the toolbench sources: once Apps is enabled, fetches
 * each source's apps.json into the store (AppsSlice#toolbenchApps). Mounted
 * once by app/PageConnectors, since the list lives as long as the page, not
 * as long as either shell's Apps UI. All the logic is in toolbenchActions.js.
 *
 * Fetched once per page load; a failed source is not retried until a reload.
 */
export default function useToolbenchApps() {
  const isAppsEnabled = useStore((state) => state.isAppsEnabled)
  const setToolbenchApps = useStore((state) => state.setToolbenchApps)
  useEffect(() => {
    if (!isAppsEnabled) {
      return undefined
    }
    let isCancelled = false
    loadToolbenchApps({setApps: setToolbenchApps, signal: {isCancelled: () => isCancelled}})
    return () => {
      isCancelled = true
    }
  }, [isAppsEnabled, setToolbenchApps])
}
