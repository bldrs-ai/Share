import React, {useEffect} from 'react'
import {
  Outlet,
  Routes,
  Route,
  useLocation,
  useNavigate,
} from 'react-router-dom'
import {LOCAL_ONLY_ROUTE, toLocalOnlyPath} from './routes/localOnly'
import debug from './utils/debug'
import {disablePageReloadApprovalCheck} from './utils/event'
import {navWith} from './app/navigate'
import About from './pages/share/About'
import Conway from './pages/share/Conway'
import Quotas from './pages/share/Quotas'
import Share from './Share'


/**
 * For URL design see: https://github.com/bldrs-ai/Share/wiki/URL-Structure
 *
 * One CadView serves every model path: it has no key (Share.jsx), so a
 * route change for another model keeps the same instance. Share's route
 * effect sets the new `modelPath`, and CadView's `[modelPath]` effect builds
 * a new viewer, disposing the previous one (Containers/viewer.js#initViewer)
 * and its scene, then loads the new model into it.
 *
 * For example, after a first page load of:
 *
 *   .../v/p/haus.ifc
 *
 * changing the path in-app to:
 *
 *   .../v/p/index.ifc
 *
 * keeps the CadView and swaps the viewer. Opening a model from the app's
 * own surfaces takes that path too, by default since open-205 step F; with
 * `?feature=disableSpaModelNav` (or the rollback) it is a page load
 * (app/navigate.js#navigateToModel, utils/spaModelNavMode.js, #2021).
 *
 * Examples for this component:
 *   http://host/share/v/p/haus.ifc
 *   http://host/share/v/gh/IFCjs/test-ifc-files/main/Others/479l7.ifc
 *                    ^... here on handled by this component's paths.
 *              ^... path to the component in BaseRoutes.jsx.
 *
 * @see https://github.com/bldrs-ai/Share/wiki/Design#ifc-scene-load
 * @return {object}
 */
export default function ShareRoutes({installPrefix, appPrefix}) {
  return (
    <Routes>
      <Route path='/' element={<Forward appPrefix={appPrefix}/>}>
        <Route path='about' element={<About/>}/>
        <Route path='about/conway' element={<Conway/>}/>
        <Route path='quotas' element={<Quotas/>}/>
        <Route
          path={`v/${LOCAL_ONLY_ROUTE}/*`}
          element={
            <Share
              installPrefix={installPrefix}
              appPrefix={appPrefix}
              pathPrefix={`${appPrefix}/v/${LOCAL_ONLY_ROUTE}`}
            />
          }
        />
        <Route path='v/new/*' element={<LegacyUploadRedirect/>}/>
        {/* A model an app makes live (routes/localOnly.ts APP_MODEL_ROUTE). */}
        <Route
          path='v/app/*'
          element={
            <Share
              installPrefix={installPrefix}
              appPrefix={appPrefix}
              pathPrefix={`${appPrefix}/v/app`}
            />
          }
        />
        <Route
          path='v/p/*'
          element={
            <Share
              installPrefix={installPrefix}
              appPrefix={appPrefix}
              pathPrefix={`${appPrefix}/v/p`}
            />
          }
        />
        <Route
          path='v/gh/:org/:repo/:branch/*'
          element={
            <Share
              installPrefix={installPrefix}
              appPrefix={appPrefix}
              pathPrefix={`${appPrefix}/v/gh`}
            />
          }
        />
      </Route>
      <Route
        path='v/u/*'
        element={
          <Share
            installPrefix={installPrefix}
            appPrefix={appPrefix}
            pathPrefix={`${appPrefix}/v/u`}
          />
        }
      />
      <Route
        path='v/g/*'
        element={
          <Share
            installPrefix={installPrefix}
            appPrefix={appPrefix}
            pathPrefix={`${appPrefix}/v/g`}
          />
        }
      />
    </Routes>
  )
}


/**
 * `/v/new/<uuid>.<ext>` was the local-only route's name until #1959. Old
 * recents, bookmarks and copied links still carry it, so rewrite it in place
 * to `/v/local-only/…` and let that route render.
 *
 * `replace`, i.e. history.replaceState: Back must not return to the old URL,
 * which would just redirect again. And an in-app navigation, never a page
 * load: without OPFS a local file lives only in this page's memory
 * (`loader/inMemoryUploads.js`), and a page load would drop it. Search and
 * hash (feature flags, camera, selection) are carried over unchanged. A
 * recipient of an old link still gets #1956's "not in this browser" alert,
 * from the local-only route.
 *
 * @return {null}
 */
function LegacyUploadRedirect() {
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    const dest = toLocalOnlyPath(location.pathname)
    debug().log('ShareRoutes#LegacyUploadRedirect: forwarding to: ', dest)
    // The state marks the arrival as a legacy link for CadView's
    // `local_link_missing` analytics (legacy_route); it reads it with
    // useLocation(). Nothing else depends on it.
    navigate(`${dest}${location.search}${location.hash}`, {replace: true, state: {legacyUploadRoute: true}})
  }, [location, navigate])

  return null
}


/**
 * Forward page from /share to /share/v/p per spect at:
 *   https://github.com/bldrs-ai/Share/wiki/URL-Structure
 *
 * @param {string} appPrefix The install prefix, e.g. /share.
 * @return {object}
 */
function Forward({appPrefix}) {
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    if (location.pathname === appPrefix) {
      const dest = `${appPrefix}/v/p`
      debug().log('ShareRoutes#useEffect[location]: forwarding to: ', dest)
      disablePageReloadApprovalCheck()
      // Pass the router's own location rather than letting navWith fall
      // back to its `window.location` defaults. BrowserRouter keeps the two
      // in sync, so production behaves the same either way — but under
      // MemoryRouter the global is jsdom's empty default, and the search
      // vanishes in the unit test exactly the way this bug dropped it in
      // the browser. This effect is already keyed on the useLocation()
      // value, so forward that.
      navWith(navigate, dest, {search: location.search, hash: location.hash})
    }
  }, [location, appPrefix, navigate])

  return <Outlet/>
}
