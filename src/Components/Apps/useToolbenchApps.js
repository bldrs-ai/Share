import {useEffect} from 'react'
import useStore from '../../store/useStore'
import {ensureToolbenchApps} from './toolbenchActions'
import {shouldLoadToolbenchApps} from './toolbenchTriggers'


/**
 * Connects the page to the toolbench sources. Mounted once by
 * app/PageConnectors, since the list lives as long as the page, not as long
 * as either shell's Apps UI. The conditions are toolbenchTriggers.js and the
 * load is toolbenchActions.js#ensureToolbenchApps; this only wires them.
 *
 * Nothing is fetched on a plain page load. The effect runs again when the
 * Apps UI opens, which is what retries a failed load. A link to a toolbench
 * app opens it when the list arrives (AppsSlice#setToolbenchApps).
 */
export default function useToolbenchApps() {
  const isAppsEnabled = useStore((state) => state.isAppsEnabled)
  const isAppsVisible = useStore((state) => state.isAppsVisible)
  const pinnedAppNames = useStore((state) => state.pinnedAppNames)
  const pendingAppLinks = useStore((state) => state.pendingAppLinks)

  const shouldLoad = shouldLoadToolbenchApps({isAppsEnabled, isAppsVisible, pendingAppLinks, pinnedAppNames})
  useEffect(() => {
    if (shouldLoad) {
      const {setToolbenchStatus, setToolbenchApps} = useStore.getState()
      ensureToolbenchApps({
        getStatus: () => useStore.getState().toolbenchStatus,
        setStatus: setToolbenchStatus,
        setApps: setToolbenchApps,
      })
    }
    // isAppsVisible: reopening the Apps UI after a failed load asks again.
  }, [shouldLoad, isAppsVisible])
}
