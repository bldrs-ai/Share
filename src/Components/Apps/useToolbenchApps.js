import {useEffect, useRef, useState} from 'react'
import useStore from '../../store/useStore'
import {getParams} from '../../utils/location'
import useApps from './appsList'
import {HASH_PREFIX_APPS} from './hashState'
import {ensureToolbenchApps} from './toolbenchActions'
import {appToOpenFromHash, hashedAppName, shouldLoadToolbenchApps} from './toolbenchTriggers'


/**
 * Connects the page to the toolbench sources. Mounted once by
 * app/PageConnectors, since the list lives as long as the page, not as long
 * as either shell's Apps UI. The conditions are toolbenchTriggers.js and the
 * load is toolbenchActions.js#ensureToolbenchApps; this only wires them.
 *
 * Nothing is fetched on a plain page load. The effect runs again when the
 * Apps UI opens, which is what retries a failed load.
 *
 * A cold `#apps:<name>` link is read once, at mount, and opens that app as
 * soon as it is listed: right away for a built-in, after the toolbench
 * answers for a toolbench app (and not at all if it never does).
 */
export default function useToolbenchApps() {
  const isAppsEnabled = useStore((state) => state.isAppsEnabled)
  const isAppsVisible = useStore((state) => state.isAppsVisible)
  const pinnedAppNames = useStore((state) => state.pinnedAppNames)
  const setSelectedApp = useStore((state) => state.setSelectedApp)
  const apps = useApps()
  const [hashName] = useState(() => hashedAppName(getParams(HASH_PREFIX_APPS)))
  const isHashHandled = useRef(false)

  const shouldLoad = shouldLoadToolbenchApps({isAppsEnabled, isAppsVisible, hashedAppName: hashName, pinnedAppNames})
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

  useEffect(() => {
    if (!isAppsEnabled || isHashHandled.current) {
      return
    }
    const app = appToOpenFromHash(hashName, apps)
    if (app) {
      isHashHandled.current = true
      setSelectedApp(app)
    }
  }, [isAppsEnabled, hashName, apps, setSelectedApp])
}
