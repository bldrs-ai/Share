import {useEffect, useState} from 'react'
import {useSearchParams} from 'react-router-dom'
import debug from '../utils/debug'
import {flags} from '../FeatureFlags'


// Mirror of `FeatureFlags.js#FEATURE_IMPLICATIONS`. Kept in sync by
// hand — the small map doesn't justify a shared module. (It had drifted:
// `glbbatched` and `glbcollapse` were missing here, ai-workspace.md D12.)
// Sub-flags whose presence in the URL also activates the parent.
// Exported for featureImplications.test.js, which fails when the two drift.
export const FEATURE_IMPLICATIONS = {
  glb: ['glbdraco', 'glbmeshopt', 'glbverbose', 'glbbatched', 'glbcollapse'],
  // `?feature=bot`, the assistant's old name, until #1672 renames the tray;
  // and `?feature=shell2`, whose bottom bar holds bld (design/new/
  // interface-shell.md §5, D10). See FeatureFlags.js for the default-on caveat
  // and the same `disableShell2` gap as `workspace`'s below (the old shell's
  // assistant shows), to be settled at rollout step 2.
  assist: ['bot', 'shell2'],
  // `?feature=shell2`, the new app shell, is the workspace's chrome
  // (design/new/interface-shell.md §5). `shell2` with `disableShell2` still
  // implies `workspace`; see FeatureFlags.js, to be settled at rollout step 2.
  workspace: ['shell2'],
}


/**
 * This hook checks for a named feature in static FeatureFlags or URL SearchParams, e.g. feature=app,placemark.
 *
 * @param {string} name Feature flag name
 * @return {Function}
 */
export default function useExistInFeature(name) {
  const [existInFeature, setExistInFeature] = useState(false)
  const [searchParams] = useSearchParams()


  useEffect(() => {
    setExistInFeature(false)
    if (!name) {
      return
    }
    const lowerName = name.toLowerCase()

    const staticFlag = flags.find((f) => f.name.toLowerCase() === lowerName)
    if (staticFlag?.isActive) {
      setExistInFeature(true)
      return
    }

    const enabledFeatures = searchParams.get('feature')
    if (!enabledFeatures) {
      return
    }
    const enabledFeatureArr = enabledFeatures.split(',').map((f) => f.trim().toLowerCase())
    debug().log('useExistInFeature#useEffect[name, searchParams]: enabledFeatureArr: ', enabledFeatureArr)

    if (enabledFeatureArr.includes(lowerName)) {
      setExistInFeature(true)
      return
    }
    // Implication check: a sub-flag in the URL activates its parent.
    // Matches `FeatureFlags.js#isFeatureEnabled` behavior so the React
    // path and the non-React path agree on what's enabled.
    const impliers = FEATURE_IMPLICATIONS[lowerName]
    if (impliers && impliers.some((sub) => enabledFeatureArr.includes(sub))) {
      setExistInFeature(true)
    }
  }, [name, searchParams])


  return existInFeature
}
