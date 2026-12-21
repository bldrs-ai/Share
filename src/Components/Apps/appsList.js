import {useMemo} from 'react'
import useStore from '../../store/useStore'
import AppsRegistry from './AppsRegistry.json'


/**
 * @param {Array<object>} [toolbenchApps] AppsSlice#toolbenchApps
 * @return {Array<object>} the built-ins (AppsRegistry.json) first, then the
 *   toolbench apps the page fetched
 */
export function mergeApps(toolbenchApps = []) {
  return toolbenchApps.length > 0 ? [...AppsRegistry, ...toolbenchApps] : AppsRegistry
}


/**
 * Every app the Apps UI can list, for both shells, the rail's pins and the
 * drawer, so they can't disagree about what exists. A connector only; the
 * merge is mergeApps.
 *
 * @return {Array<object>}
 */
export default function useApps() {
  const toolbenchApps = useStore((state) => state.toolbenchApps)
  return useMemo(() => mergeApps(toolbenchApps), [toolbenchApps])
}
