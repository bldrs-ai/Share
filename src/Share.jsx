import React, {ReactElement, useEffect, useRef} from 'react'
import {Helmet} from 'react-helmet-async'
import {useNavigate, useParams} from 'react-router-dom'
import PageConnectors from './app/PageConnectors'
import PanelHashes from './app/PanelHashes'
import CadView from './Containers/CadView'
import useConnectionsInit from './connections/useConnectionsInit'
import useGithubLastModified from './connections/useGithubLastModified'
import useSignedOutDriveCleanup from './connections/useSignedOutDriveCleanup'
import useAnonMeterLink from './quota/useAnonMeterLink'
import useModelDisplaySession from './Components/Residency/useModelDisplaySession'
import {updateRecentFileModelTitle} from './connections/persistence'
import WidgetApi from './WidgetApi/WidgetApi'
import useStore from './store/useStore'
import AppOpenModelDialog from './Components/Apps/AppOpenModelDialog'
import debug from './utils/debug'
import {pageTitleForModel, recordRecentModelTitle} from './app/modelDisplayName'
import {navToDefault} from './app/navigate'
import {FilenameParseError} from './Filetype'
import {isAppModelPath, isLocalOnlyPath} from './routes/localOnly'
import {sameOpenAgain} from './routes/modelOpen'
import modelIdentity from './routes/modelIdentity'
import {UNSUPPORTED_FILE_ALERT, handleRoute} from './routes/routes'


/**
 * Handles path demuxing to pass to CadView.
 *
 * @property {string} installPrefix e.g. '' on bldrs.ai or /Share on GitHub pages.
 * @property {string} appPrefix e.g. /share is the prefix for this component.
 * @property {string} pathPrefix The full path prefix, e.g. /share/v/p for /share/v/p/index.ifc.
 * @return {ReactElement}
 */
export default function Share({installPrefix, appPrefix, pathPrefix}) {
  const navigate = useNavigate()
  const routeParams = useParams()
  const isAppsEnabled = useStore((state) => state.isAppsEnabled)
  const modelPath = useStore((state) => state.modelPath)
  const searchIndex = useStore((state) => state.searchIndex)
  const setModelPath = useStore((state) => state.setModelPath)
  const model = useStore((state) => state.model)
  const setIsVersionsEnabled = useStore((state) => state.setIsVersionsEnabled)
  const setIsShareEnabled = useStore((state) => state.setIsShareEnabled)
  const setIsNotesEnabled = useStore((state) => state.setIsNotesEnabled)
  const setRepository = useStore((state) => state.setRepository)
  const setAlert = useStore((state) => state.setAlert)
  const appModelReloads = useStore((state) => state.appModelReloads)
  const widgetApiRef = useRef(null)

  // Hydrate persisted Connections & Sources from localStorage
  useConnectionsInit()
  // Signing out of Bldrs forgets Drive (its token outlives the Auth0 session).
  useSignedOutDriveCleanup()
  // Signing in carries a signed-out visitor's metered remote loads into the account.
  useAnonMeterLink()
  // The page's viewer, for the model sessions' display upkeep: residency,
  // motion residency and the grid run with no Display menu mounted (#2613).
  useModelDisplaySession()
  useGithubLastModified(modelPath, routeParams['branch'])

  useEffect(() => {
    if (isAppsEnabled && !widgetApiRef.current) {
      widgetApiRef.current = new WidgetApi(navigate, searchIndex)
    }
  }, [isAppsEnabled, navigate, searchIndex])


  /**
   * On a change to routeParams, setting a new model path will clear the
   * scene and load the new model IFC.  If there's not a valid IFC,
   * the helper will redirect to the index file.
   *
   * Otherwise, the param change is a sub-path, e.g. the IFC element
   * path, so no other useEffect is triggered.
   */
  useEffect(() => {
    /**
     * A demux to help forward to the index file, load a new model or do nothing.
     *
     * @return {boolean} False when the route was unusable and has already been
     *   handled (alert + fallback), so the rest of the effect must stop rather
     *   than configure a repository out of the params that just failed to parse.
     */
    const onChangeUrlParams = (() => {
      debug().log('pathPrefix: ', pathPrefix)
      let mp
      try {
        mp = handleRoute(pathPrefix, routeParams)
      } catch (e) {
        // Route parsing throws FilenameParseError for any path that doesn't
        // name a file Share can open — an unrecognized extension
        // ('Jetenginestep.st'), or a bare directory path. Thrown from inside
        // this effect it reached the ErrorBoundary and took the whole app
        // down for what is really a bad link (SHARE-1H4). Say so and fall
        // back to the home model, which is what an unusable route already
        // did. The raw message names the internal extension regex, so it is
        // deliberately not what the user is shown.
        if (!(e instanceof FilenameParseError)) {
          throw e
        }
        debug().warn('Share#onChangeUrlParams: unsupported model path: ', e)
        setAlert(UNSUPPORTED_FILE_ALERT)
        navToDefault(navigate, appPrefix)
        return false
      }
      if (mp === null) {
        navToDefault(navigate, appPrefix)
        return true
      }
      // "Same model" is `modelIdentity`, the key CadView already uses for
      // per-model state; it reads `downloadUrl`, which every route carries
      // and which excludes the element path. Comparing `filepath`/`gitpath`
      // instead missed Drive and generic-URL routes, which have neither: from
      // a Drive model, the alert's Reset (`navToDefault`, an in-app
      // navigation) left the Drive modelPath in the store under an
      // index.ifc URL, and the remounted CadView loaded the Drive file again
      // (open-205, #2013).
      //
      // A shared downloadUrl is not a shared route, though, so the route's
      // provenance is compared as well; quota and analytics classify by it.
      // `kind` and `provider`: `/share/v/p/index.ifc` and
      // `/share/v/u/https://<this host>/index.ifc` give the same URL, as do a
      // GitHub route and a generic URL naming its github.com address (codex
      // review on #2026). `isUploadedFile`: `/share/v/local-only/<id>` and
      // `/share/v/p/<id>` do too, and CadView hands it to the loader as
      // `isUploadedRoute` (#1955, codex review on #1956); coerced because
      // non-file routes don't set it.
      if (modelPath === null ||
          modelIdentity(modelPath, installPrefix) !== modelIdentity(mp, installPrefix) ||
          modelPath.kind !== mp.kind ||
          modelPath.provider !== mp.provider ||
          Boolean(modelPath.isUploadedFile) !== Boolean(mp.isUploadedFile) ||
          Boolean(modelPath.isAppModel) !== Boolean(mp.isAppModel)) {
        // Not on the first path: a page load starts with this state fresh,
        // and the hash may already have seeded a note selection.
        if (modelPath !== null) {
          useStore.getState().forgetModelMarkers()
        }
        setModelPath(mp)
        debug().log('Share#onChangeUrlParams: new model path: ', mp)
      }
      return true
    })
    // An unusable route (mp === null) still falls through to the repository
    // block below — that is pre-existing behaviour for an empty path, which
    // still carries usable :org/:repo. A *failed parse* does not: its params
    // are the ones that just threw, so configuring a repository from them
    // would flash setRepository(badOrg, badRepo) on the way to the fallback.
    if (!onChangeUrlParams()) {
      return
    }

    // TODO(pablo): currently expect these to both be defined.
    const {org, repo} = routeParams
    if (org && repo) {
      debug().log(`Requested repo: ${org}/${repo}`)
      setRepository(org, repo)
      setIsVersionsEnabled(true)
      setIsShareEnabled(true)
      setIsNotesEnabled(true)
    } else if (pathPrefix.startsWith('/share/v/p')) {
      debug().log('Setting default repo pablo-mayrgundter/Share')
      setRepository('pablo-mayrgundter', 'Share')
      setIsVersionsEnabled(true)
      setIsShareEnabled(true)
      setIsNotesEnabled(true)
    } else if (
      pathPrefix.startsWith('/share/v/u') || // generic url
        pathPrefix === '/share/v/g' // google
    ) {
      debug().log('Model path is external URL:', modelPath)
      setRepository('external', 'content')
      setIsVersionsEnabled(false)
      setIsShareEnabled(true)
      setIsNotesEnabled(false)
    } else if (isAppModelPath(pathPrefix)) {
      // A model an app makes live: no repository behind it, and a URL that
      // opens anywhere, since the app makes the model again from its state
      // in the link. So Share stays on, ungated.
      setRepository(null, null)
      setIsVersionsEnabled(false)
      setIsShareEnabled(true)
      setIsNotesEnabled(false)
    } else if (isLocalOnlyPath(pathPrefix)) {
      // A file opened from the user's computer: no repository, and a URL
      // that only opens in this browser. The Share button is still shown,
      // but ShareControl renders it gated with the reason, instead of hiding
      // it with no word on why (#705).
      setRepository(null, null)
      setIsVersionsEnabled(false)
      setIsShareEnabled(true)
      setIsNotesEnabled(false)
    } else {
      debug().warn('No repository set for project!, ', pathPrefix)
      setRepository(null, null)
      setIsVersionsEnabled(false)
      setIsShareEnabled(false)
      setIsNotesEnabled(false)
    }
  }, [appPrefix, installPrefix, modelPath, model, navigate, pathPrefix,
    setAlert, setIsVersionsEnabled, setIsShareEnabled, setIsNotesEnabled,
    setModelPath, setRepository, routeParams])

  // An app replaced its live model while the page is on that model's
  // address (Components/Apps/appModels.js#showAppModel). No route change
  // says so, so this, the one writer of `modelPath`, sets a copy of the
  // route result: CadView loads it again, as the same open.
  const seenAppModelReloadsRef = useRef(appModelReloads)
  useEffect(() => {
    if (seenAppModelReloadsRef.current === appModelReloads) {
      return
    }
    seenAppModelReloadsRef.current = appModelReloads
    const current = useStore.getState().modelPath
    if (current?.isAppModel) {
      // Marked as an update, so its load runs quietly (isQuietModelLoad).
      setModelPath(sameOpenAgain(current, {isAppModelUpdate: true}))
    }
  }, [appModelReloads, setModelPath])

  useEffect(() => {
    if (!model?.name) {
      return
    }
    if (modelPath?.kind === 'provider' && modelPath?.provider === 'google') {
      updateRecentFileModelTitle(modelPath.fileId, model.name)
    } else {
      // Read from the location, not this render's route: the model and the
      // URL are the same open's when the name changes.
      recordRecentModelTitle(window.location.pathname, model.name)
    }
  }, [model?.name]) // eslint-disable-line react-hooks/exhaustive-deps

  const modelName = model?.name || (model?.mimeType ? `(${model.mimeType})` : undefined) || undefined
  return (
    modelPath &&
    <>
      <PageTitle modelPath={modelPath} modelName={modelName} isUploadedFile={model?.isUploadedFile}/>
      {/* Which panels are open, in the URL and the notes work on it: one
          binding for either shell (app/panelHashTable.js). */}
      <PageConnectors appPrefix={appPrefix}/>
      <PanelHashes/>
      {/* An app asking to replace the open model, over either shell. */}
      <AppOpenModelDialog/>
      <CadView
        installPrefix={installPrefix}
        appPrefix={appPrefix}
        pathPrefix={pathPrefix}
      />
    </>
  )
}


/**
 * @param {object} modelPath The model path from routes
 * @param {string|undefined} modelName The model name extracted from loader and set on store.model
 * @param {boolean} isUploadedFile Whether the model is an uploaded file
 * @return {ReactElement}
 */
function PageTitle({modelPath, modelName, isUploadedFile}) {
  return (
    <Helmet>
      <title>{pageTitleForModel(modelPath, modelName, isUploadedFile)}</title>
    </Helmet>
  )
}
