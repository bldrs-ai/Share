import {useEffect} from 'react'
import {useNavigate, useSearchParams} from 'react-router-dom'
import useExistInFeature from '../hooks/useExistInFeature'
import useToolbenchApps from '../Components/Apps/useToolbenchApps'
import useStore from '../store/useStore'
import {installAssistDevHook} from '../tools/assistHost'
import {installDebugPanelsShortcut} from '../viewer/debugPanels'
import {installEngineDevHook} from './engineDevHook'
import {registerModelNavigator} from './openGeneratedModel'


/**
 * True when the URL's `?feature=` names `engineWorker` itself. The flag is on
 * for everyone since engine-worker.md §7 step 9, and the dev hook is for
 * Playwright and the console, not every visitor's window, so only an explicit
 * ask installs it.
 *
 * @param {URLSearchParams} searchParams
 * @return {boolean}
 */
export function isEngineDevHookAsked(searchParams) {
  return (searchParams.get('feature') ?? '')
    .split(',').some((f) => f.trim().toLowerCase() === 'engineworker')
}


/**
 * The connector for what lives as long as the page rather than any one model:
 * the store's `appPrefix`, the backtick debug panels, the viewport height the
 * layout reads (`vh`), and the window-level dev hooks (the assistant's tool
 * registry, the engine hook, the navigator that lets a tool outside React open
 * a file Share made). Draws nothing. Mounted once by Share.jsx, ahead of
 * CadView, so these no longer ride on a view that is rebuilt per model route
 * (DESIGN.md §"Controllers are not components").
 *
 * @param {object} props
 * @param {string} props.appPrefix e.g. /share
 * @return {null}
 */
export default function PageConnectors({appPrefix}) {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const setAppPrefix = useStore((state) => state.setAppPrefix)
  const setVh = useStore((state) => state.setVh)
  const isAssistEnabled = useExistInFeature('assist')
  const isEngineHookAsked = isEngineDevHookAsked(searchParams)

  // The toolbench apps (Components/Apps/useToolbenchApps.js): page-lifetime
  // state both shells' Apps UI read.
  useToolbenchApps()

  useEffect(() => {
    setAppPrefix(appPrefix)
  }, [appPrefix, setAppPrefix])

  // The debug panels (Perf + Render) behind the backtick key, in prod too
  // (viewer/debugPanels.js; the dock is Components/DebugDock).
  useEffect(() => installDebugPanelsShortcut(), [])

  // Only the listener: the selectors that read `vh` stay with their views.
  // The 3D canvas is deliberately not resized when drawers open or resize;
  // drawers overlay the viewer without changing its dimensions.
  useEffect(() => {
    const setViewportHeight = () => setVh(window.innerHeight)
    window.addEventListener('resize', setViewportHeight)
    return () => window.removeEventListener('resize', setViewportHeight)
  }, [setVh])

  // `window.__bldrsAssistTools`, the tool registry's dev hook, under
  // `?feature=assist` only. Follows the URL, not just the mount: this stays
  // mounted across navigation, so the hook installs when the flag appears and
  // the cleanup uninstalls it when the flag goes.
  useEffect(() => (isAssistEnabled ? installAssistDevHook() : undefined), [isAssistEnabled])

  // Lets a tool outside React open a file Share made (the assistant's
  // `cad.buildPart`, app/openGeneratedModel.js) the way a drop opens one.
  useEffect(() => registerModelNavigator(navigate, appPrefix), [navigate, appPrefix])

  // `window.__bldrsEngine` (engine-worker.md §7 step 2): drives engine
  // sessions directly, for the E2E. Same install-on-flag, uninstall-on-unflag
  // shape as the assist hook.
  useEffect(() => (isEngineHookAsked ? installEngineDevHook() : undefined), [isEngineHookAsked])
  return null
}
