import {appsMode, APPS_COLLAPSED} from '../../Containers/Shell/appsState'
import useShell2 from '../../Containers/Shell/useShell2'
import useExistInFeature from '../../hooks/useExistInFeature'
import useStore from '../../store/useStore'
import {useIsMobile} from '../Hooks'
import {dockedApps, isAppsRailShown} from './appsListState'


/**
 * What the Apps bar docks, and whether it is showing, in whichever shell
 * the page has. A connector only: it hands the store, the form factor and
 * the page's flags to the conditions that decide (appsListState.js
 * #dockedApps and #isAppsRailShown for the old shell;
 * Containers/Shell/appsState.js#appsMode for the new one, whose bar is its
 * `collapsed` mode). One answer for the bar itself and for the overlays
 * that must sit clear of it (the ViewCube's right inset), so they can't
 * disagree about when the bar takes width from the canvas.
 *
 * @return {{isVisible: boolean, docked: Array<{app: object, isPinned: boolean}>}}
 */
export default function useAppsRail() {
  const isWorkspace = useExistInFeature('workspace')
  const isShell2 = useShell2()
  const isMobile = useIsMobile()
  const runningApps = useStore((state) => state.runningApps)
  const pinnedAppNames = useStore((state) => state.pinnedAppNames)
  const toolbenchApps = useStore((state) => state.toolbenchApps)
  const isVisible = useStore((state) => (isShell2 ?
    appsMode(state, isMobile) === APPS_COLLAPSED :
    isAppsRailShown(state, {isMobile, isWorkspace})))
  return {isVisible, docked: dockedApps({runningApps, pinnedAppNames, toolbenchApps})}
}
