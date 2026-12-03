import {getEngineHost} from '../engine/EngineHost'


/**
 * The load context (design/tracks/open-t200/layering.md §4.3): everything a
 * load gets besides what to open. `Loader.js#load(source, ctx)` reads only
 * this and its source; it imports no store and no viewer state of its own
 * (slice 3a, which flipped the signature last).
 *
 * @typedef {object} LoadContext
 * @property {AbortSignal} [signal] the run was given up (utils/loadAbort.js)
 * @property {object|null} report this run's reporter
 *   (loadProgress.js#LoadReporter), or null to report nothing
 * @property {object} engine acquire and release engine leases for this
 *   session (engine/EngineHost.js#portFor)
 * @property {object|null} root everything the load adds to a scene goes under
 *   it (model/loadEvents.js); null puts the model in no scene
 * @property {object} state `{set(partial): boolean, get(key)}`: this session's
 *   per-model state, written only while the run is current
 *   (session/modelSession.js#LoadJob). The load writes `opfsFile`,
 *   `glbArtifact`, `isCacheWriteInFlight` and its report through it
 * @property {object} env what the page provides (LoadEnv)
 * @property {object} hooks `{onIndexed, onFirstMesh, onProgress}`.
 *   `onProgress`, when given, takes the progress events in place of
 *   `report.progress`: a `.bld` object's are dropped (`child`), and a test
 *   reads them
 * @property {object|null} viewer the viewer the loader still reads where its
 *   §4.3 replacement is not built: the IFC loader it was given
 *   (`viewer.ifcLoader`), `viewer.IFC`'s mesh-model manager and last error,
 *   the renderer's limits. Null under Node (the headless run), where the
 *   loader makes its own IFC loader
 * @property {Function} child `({root, modelKey}) => LoadContext`, for a nested
 *   load
 */


/**
 * @typedef {object} LoadEnv
 * @property {boolean} isOpfsAvailable whether the load may use OPFS
 * @property {object|null} recents the recents ledger
 *   (connections/persistence.ts), or null with none: `{loadAll() → entries,
 *   updateLastModified(sharePath, lastModified)}`
 */


/**
 * What to open, already resolved by the UI from the route (layering.md §4.3).
 * The loader reads `url`, `accessToken` and `isUploadedRoute`; a view keeps
 * the rest of the route.
 *
 * @typedef {object} LoadSource
 * @property {string|URL} url a URL or a hosted path
 * @property {string} [accessToken] GitHub's, from the UI's auth
 * @property {boolean} [isUploadedRoute] true only when the ROUTE says this is
 *   an upload (a `/share/v/local-only/` URL; FileResult.isUploadedFile)
 * @property {string} [displayName] what a reporter calls it
 */


/** A state writer that writes nothing: a nested load's, and a bare load's. */
export const DROPPED_STATE = Object.freeze({
  set: () => false,
  get: () => undefined,
})


/** The environment of a load given none: no OPFS, no recents. */
export const NO_ENV = Object.freeze({isOpfsAvailable: false, recents: null})


/**
 * Make a load context. Every field is optional: a bare load (a test, a tool)
 * reports nothing, writes no state, puts its model in no scene, and acquires
 * its engine under an owner of its own that nothing releases.
 *
 * @param {object} [fields]
 * @param {AbortSignal} [fields.signal]
 * @param {object|null} [fields.report]
 * @param {object|null} [fields.engine]
 * @param {object|null} [fields.root]
 * @param {object} [fields.state]
 * @param {object} [fields.env] over `NO_ENV`
 * @param {object} [fields.hooks]
 * @param {object|null} [fields.viewer]
 * @return {LoadContext}
 */
export function makeLoadContext({
  signal = undefined, report = null, engine = null, root = null, state = DROPPED_STATE, env = {},
  hooks = {}, viewer = null,
} = {}) {
  const ctx = {
    signal,
    report,
    // A caller with no session acquires under an owner of its own, and
    // nothing releases its lease: every load the page makes passes its
    // session's port (CadView, a `.bld` object its parent's `child`).
    engine: engine ?? getEngineHost().portFor({owner: 'unowned'}),
    root,
    state,
    env: {...NO_ENV, ...env},
    hooks,
    viewer,
    /**
     * A nested load's context (a `.bld` assembly's objects, BLDLoader): the
     * same signal, reporter, environment and viewer, its own sub-root, an
     * engine port that acquires under the object's own key, and a state
     * writer that drops everything, so an object never clears or publishes
     * the assembly's artifact or report. That replaced `isNestedLoad` and
     * `glbArtifactPublish.js`'s `NESTED_LOAD_GENERATION`. Its progress
     * events are dropped, as they were.
     *
     * One field of the environment is not the parent's: an object loads with
     * `isOpfsAvailable` true whatever the assembly was given, because before
     * slice 3a BLDLoader passed `() => {}` in that position, which is truthy,
     * and 3a is neutral. So an external or uploaded assembly's objects still
     * go through OPFS and warm its cache, and on a browser without OPFS they
     * still try it and fall back to a direct fetch. Whether they should
     * inherit the assembly's value instead is a decision of its own
     * (layering.md §7 "3a", "As built").
     *
     * @param {object} options
     * @param {object|null} options.root
     * @param {string} options.modelKey
     * @return {LoadContext}
     */
    child: ({root: childRoot, modelKey}) => makeLoadContext({
      signal,
      report,
      engine: ctx.engine.child?.(modelKey) ?? null,
      root: childRoot,
      state: DROPPED_STATE,
      env: {...ctx.env, isOpfsAvailable: true},
      hooks: {onProgress: () => undefined},
      viewer,
    }),
  }
  return ctx
}
