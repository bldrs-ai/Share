// Per-model sessions (open-205 #2011 Phase 1b step 1, #2019;
// design/new/in-app-model-switch.md §4.9; open-t200 slice 3a,
// design/tracks/open-t200/layering.md §4.5).
//
// A model session is the unit that owns one open model: its per-model state
// (`state`, a ModelState: the truth for the fields session/modelStateFields.js
// declares, and the edit log among them), its load job (the run's abort
// controller and the state writes it may make), the engine LEASES its loads
// acquired (engine/EngineHost.js, layering.md §4.2), and its scene root, whose
// content it frees (slice 2b; the window handlers bound while the root is
// shown are the binder's, Containers/rootBinding.js, since the same slice).
//
// Only the session's current run writes its state: a run that was replaced,
// given up or whose session closed is dropped where it writes, not by a check
// at each call site in CadView (decision 4 on #2011: retire Phase 0's guards
// rather than add more). It no longer asks whether the session is the one the
// view shows: a background session's load writes its own state, which is the
// point of cap N. The store shows the ACTIVE session's state, through its
// projection (store/modelProjection.js), which the host binds as it changes
// its `active` pointer; writes that are the view's (a scene call, a window
// handler, an analytics send) still wait for the session to be active
// (`LoadJob#isCurrent`).
//
// One host for the page (`getModelSessionHost`), not one per view: a
// background session has to outlive a CadView, which an in-app open across
// route families remounts (in-app-model-switch.md §4.9). At cap 1 opening
// another model closes the active one, which is the in-app switch's close
// (Phase 1a). Slice 3b keeps a left session that is ready in the background
// under `?feature=workspace` (engine/EngineHost.js#mayKeepInBackground), holds
// the scene count (`ModelSessionHost#open`), and gives the drawer its list
// (`sessions`, `subscribe`); a return to a kept session shows its scene and
// state again without a new load (CadView's resume).
//
// Slice 4 (layering.md §7 "4"; `isSessionEvictionOn`): an engine the engine
// host evicts leaves its session's scene and state in place, and the model's
// reads rehydrate an engine when one is needed (`ensureEngine`,
// session/rehydratingEngine.js). A session over the scene count goes dormant
// (`dropScene`): its scene and engines go, its state stays, and a return is
// a run of it, a GLB cache hit where it has an artifact. Rest (3b-ii) is the
// same drop, taken when a finished session is idle in the background.
//
// Naming: not the workspace's "session" (a conversation over models,
// design/new/workspace-sessions.md §2) and not `WorkerEngine` (one model's
// engine worker, engine/WorkerEngine.js). A model session holds leases on
// engines, usually zero (a mesh format, a GLB cache hit) or one (an IFC or a
// STEP), and more for a `.bld` assembly, whose objects each parse in their
// own; the engine host owns the engines themselves.
import {EvictReason, EvictTier, LeaseState} from '../engine/EngineHost'
import {SourceModeReason} from '../engine/sourcePolicy'
import {isSessionEvictionOn, isSwapKeepOn} from '../utils/backgroundSessionsMode'
import {LoadAbortedError, isAborted} from '../utils/loadAbort'
import {sizeClass} from '../utils/sizeClass'
import {createModelRoot} from '../model/loadEvents'
import {disposeModelRoot} from '../model/disposeRoot'
import {attachEngineReads} from '../model/engineModelReads'
import {makeLoadContext} from '../loader/loadContext'
import {ModelDisplay} from './display/modelDisplay'
import {appliedOps} from './edit/editLog'
import {ModelEditing} from './edit/modelEditing'
import {ModelState} from './modelState'
import {loadedModelState, modelLoadingState, modelStateDefaults} from './modelStateFields'
import {makeRehydratingEngine} from './rehydratingEngine'


// The longest a background session waits for an idle page before it rests
// anyway (`whenPageIdle`): a page busy for that long still gets the memory
// back.
const REST_IDLE_TIMEOUT_MS = 2000

/**
 * `ModelSession#loadState`, the shape engine-worker.md §5.2's `EngineHost`
 * reads for its LRU tiers.
 */
export const LoadState = Object.freeze({
  LOADING: 'loading',
  READY: 'ready',
  FAILED: 'failed',
  // At rest in the background (slice 3b-ii, decision 12): its load and GLB
  // write finished, then its engine and scene were dropped; its state
  // (selection, hides, display, the edit log, the view state) is kept, and a
  // return is a run of the same session from the artifact, a cache hit
  // (`ModelSession#rest_`).
  CACHED: 'cached',
  // Over the scene count (slice 4, `ModelSessionHost#holdSceneCount_`): its
  // engines and scene dropped, its state kept, as at rest; a return is a run
  // of the same session, a GLB cache hit where it has an artifact
  // (`ModelSession#dropScene`). Not an eviction: the session host decides it.
  DORMANT: 'dormant',
  // A background load whose engine the engine host evicted (slice 4, tier
  // `loading`): its run given up, its partial scene kept until a return,
  // which loads it again, from the index sidecar where its parse wrote one,
  // and reports why ("paused — will resume", engine-worker.md §5.3).
  PAUSED: 'paused',
  // Slice 3b's eviction, kept behind `disableSessionEviction`: in the
  // background with its engine taken and its scene dropped; a return loads
  // it again and reports why (`ModelSession#onEngineEvicted_`).
  EVICTED: 'evicted',
  CLOSED: 'closed',
})


/**
 * Whether a session in `loadState` has no run to finish in the background:
 * at rest, dormant, paused or evicted. A view's run left waiting on such a
 * session ends there, rather than as an abort (CadView#endUnshownRun), and
 * a return is a new run of it (`ReturnKind.RELOAD`).
 *
 * @param {string} loadState
 * @return {boolean}
 */
export function isRunDropped(loadState) {
  return loadState === LoadState.CACHED || loadState === LoadState.DORMANT ||
    loadState === LoadState.PAUSED || loadState === LoadState.EVICTED
}


/**
 * How the view's next run shows a session the host made active again
 * (`ModelSession#takeReturn`).
 */
export const ReturnKind = Object.freeze({
  // Ready with its scene and engine: shown as it is, no run (slice 3b-i).
  RESUME: 'resume',
  // Still loading in the background, or loaded with its view's finish
  // waiting for it (slice 3b-ii): the root shown again, the run in flight
  // carried on.
  REJOIN: 'rejoin',
  // At rest, dormant, paused or evicted (`isRunDropped`): a new run of the
  // same session, a GLB cache hit where it has an artifact, with the
  // session's state kept.
  RELOAD: 'reload',
})


// Ids for the life of the page, so a session is told apart from a later one
// of the same model (engine-worker.md §5.2: the host's table, the dev hook).
let lastSessionId = 0


/** One load run of a session: what CadView's `onViewer` starts. */
export class LoadJob {
  /**
   * @param {ModelSession} session
   * @param {object} options
   * @param {boolean} options.isAbortable whether leaving the model aborts the
   *   run (the in-app switch, utils/spaModelNavMode.js). Without it, as with
   *   the kill switch on, no signal is handed down and the run goes on to its
   *   end; its writes are dropped all the same once it is not current.
   */
  constructor(session, {isAbortable}) {
    this.session = session
    this.controller = isAbortable ? new AbortController() : null
    // Set once the run has put its model on screen (markReady). A job given
    // up before then may have left part of its state behind (the tree at the
    // index), which the next job of the same session must not start on
    // (ModelSession#beginLoad).
    this.isComplete = false
    // The reporter of this run's latest attempt (beginReport), or null before
    // its first: what a failure or an abort of the run reads its phase from.
    /** @type {object|null} a loader/loadProgress.js#LoadReporter */
    this.report = null
    // Set once the run is left (leave): a lease that lands for it after that
    // is released at once (ModelSession#recordLease), abortable or not.
    this.hasLeft = false
    // Set once the loader has handed the run its model (`markLoaded`),
    // before the view puts it on screen: what a session finishing in the
    // background rests on (slice 3b-ii).
    this.isLoaded = false
    // The view's promise for this run (CadView's onViewer), which a return to
    // the session while the run is in the background waits on again
    // (`ReturnKind.REJOIN`). Null for a headless run.
    this.viewRun = null
    // Whether the view shows this run's root: false from its session's leave
    // until a return has bound the root again (`joinView`), so the run's own
    // view code, waiting in `whenShown`, never goes on into a view that has
    // not shown its root yet.
    this.isViewJoined = true
  }

  /** @return {AbortSignal|undefined} handed down the load (utils/loadAbort.js) */
  get signal() {
    return this.controller?.signal
  }

  /**
   * Whether this run may write its session's state (layering.md §4.5): it is
   * that session's current run, it was not given up, and the session is not
   * closed. Whether the session is the one the view shows does not matter: a
   * background session's load writes its own state. At cap 1 a left session
   * is closed, so its run is not current.
   *
   * @return {boolean}
   */
  isRunCurrent() {
    return !this.session.isClosed && this.session.job === this && !isAborted(this.signal)
  }

  /**
   * Whether this run may make the view's writes as well (a scene or viewer
   * call, a window handler, an analytics send): it is current
   * (`isRunCurrent`) and its session is the active one, the session the view
   * is bound to.
   *
   * @return {boolean}
   */
  isCurrent() {
    return this.session.isActive() && this.isRunCurrent()
  }

  /**
   * Wait until this run may make the view's writes: at once when it may
   * (`isCurrent`). A run of a session kept in the background (slice 3b-ii,
   * decision 12) waits here, its load and GLB write going on, until the
   * session is shown again (true), or the run stops being its session's
   * (false: it rested, its engine was evicted, the session closed, or
   * another run began). Anything else answers false at once.
   *
   * @return {Promise<boolean>}
   */
  whenShown() {
    if (this.isCurrent() && this.isViewJoined) {
      return Promise.resolve(true)
    }
    if (!this.isRunCurrent()) {
      return Promise.resolve(false)
    }
    return new Promise((resolve) => {
      this.session.viewWaiters_.add({job: this, resolve})
    })
  }

  /**
   * The view shows this run's root again (CadView's rejoinSession and
   * resumeSession): its view code waiting in `whenShown` goes on, and its
   * reporter, turned to the background at the leave (leaveView_), holds
   * the page's console tee and Sentry scope again (codex on #2446).
   */
  joinView() {
    this.isViewJoined = true
    this.report?.toForeground?.()
    this.session.settleViewWaiters_()
  }

  /**
   * Run the view's code for this run (CadView's onViewerInternal), as
   * `viewRun`, the promise a rejoin waits on. Every view run starts here, the
   * first and a rejoin's fallback alike (codex on #2446, round 2), so each
   * gets the same end: should it end while its session is kept in the
   * background with no model loaded (it failed, or unwound at an auth
   * wait), no run will finish the session, so it is closed rather than
   * left LOADING with its lease and a partial scene, offered as rejoinable.
   * A return then loads the model in a new session, whose failure is the
   * shown model's and is reported.
   *
   * @param {Function} start `(job) => Promise`, the view code
   * @return {Promise} the view run
   */
  runView(start) {
    const run = start(this)
    this.viewRun = run
    run.finally(() => this.session.closeIfAbandoned_(this)).catch(() => undefined)
    return run
  }

  /**
   * The loader has handed the run its model (CadView's loadModel, as `load`
   * resolves), whether or not the session is shown: a session in the
   * background rests from here once its GLB writer is done (decision 12).
   */
  markLoaded() {
    if (this.isRunCurrent()) {
      this.isLoaded = true
      this.session.noteStage_()
      this.session.scheduleRest_()
    }
  }

  /**
   * The checkpoint between awaits: a run that is no longer current unwinds
   * here as aborted, so nothing after it writes for a model that isn't shown.
   */
  throwIfLeft() {
    if (!this.isCurrent()) {
      throw new LoadAbortedError()
    }
  }

  /**
   * The state writer (layering.md §4.3, `ctx.state`): write `partial` into
   * the session's state if this run is current (`isRunCurrent`); else drop
   * it. While the session is the active one, its fields that are not
   * per-model (an alert) are the view's and go to it as well
   * (ModelSession#writeState).
   *
   * @param {object} partial
   * @return {boolean} whether it was written
   */
  set(partial) {
    if (!this.isRunCurrent()) {
      return false
    }
    this.session.writeState(partial)
    return true
  }

  /**
   * Read one of the session's per-model fields: the state writer's other
   * half (layering.md §4.3), for the reporter's sink.
   *
   * @param {string} key
   * @return {*}
   */
  get(key) {
    return this.session.state.get(key)
  }

  /**
   * This run's load context (layering.md §4.3): its signal, its reporter, its
   * session's engine port and root, itself as the state writer, and the
   * page's environment as the host was given it, with `env`'s fields over
   * it. CadView builds each attempt's from it; `ModelSession#load` too.
   *
   * @param {object} [options]
   * @param {object|null} [options.report] the attempt's reporter; this run's
   *   latest (`beginReport`) when absent
   * @param {object|null} [options.viewer] the viewer the loader still reads
   *   until it builds its own loaders (layering.md §4.3's table)
   * @param {object} [options.hooks] `{onIndexed, onFirstMesh}`
   * @param {object} [options.env] this attempt's environment, over the
   *   host's (`isOpfsAvailable`)
   * @return {object} a LoadContext (loader/loadContext.js)
   */
  loadContext({report = this.report, viewer = null, hooks = {}, env = {}} = {}) {
    return makeLoadContext({
      signal: this.signal,
      report,
      engine: this.enginePort(),
      root: this.session.root,
      state: this,
      env: {...this.session.host.env, ...env},
      hooks,
      viewer,
    })
  }

  /**
   * The engine port this run's load acquires through (layering.md §4.3,
   * `ctx.engine`): leases under the session's id and model key, each recorded
   * on the session as it lands, so closing the session, or beginning its next
   * run, releases it whatever the load was doing. A lease that lands after
   * this run stopped being the session's (a theme change mid-acquire, the
   * session closed) is released at once: the run it was for writes nothing
   * any more.
   *
   * @return {object} an EnginePort (EngineHost#portFor)
   */
  enginePort() {
    if (this.port === undefined) {
      const session = this.session
      const port = session.host.engineHost.portFor({
        owner: session.id,
        modelKey: session.modelKey,
        onLease: (lease) => session.recordLease(lease, this),
      })
      // The model's own engine (not a `.bld` child's, which `child` ports
      // acquire) records what it opened, for a rehydrate after an eviction
      // (slice 4): only an OPFS-staged File, which the engine finds its
      // index sidecar beside and which costs nothing to hold.
      this.port = {
        ...port,
        acquire: async (meta = {}) => {
          const lease = await port.acquire(meta)
          if (this.isRunCurrent() && typeof meta.entryHint === 'string' && isBlobLike(meta.source)) {
            session.rehydrateSource = {
              file: meta.source, format: meta.format ?? null, sourceBytes: meta.sourceBytes ?? 0,
              entryHint: meta.entryHint,
            }
          }
          return lease
        },
      }
    }
    return this.port
  }

  /**
   * Begin this run's report for one load attempt (an authed retry is a
   * second attempt of the same run): a reporter whose sink is this job, so
   * its store writes land only while the run is current, and each attempt
   * and each run reports into its own (open-t200 slice R,
   * design/tracks/open-t200/layering.md §4.4). The previous attempt's is
   * disposed, as it has ended by then. Made by the host's `makeReport`, the
   * loader's LoadReporter injected from above: the class reaches Sentry's
   * React SDK, which the session layer must not import
   * (sessionImports.test.js, layering.md §6).
   *
   * @param {object} options
   * @param {string} options.fileInfo see LoadReporter
   * @param {Function} [options.onStall] see LoadReporter
   * @return {object} the LoadReporter
   */
  beginReport({fileInfo, onStall}) {
    this.report?.dispose()
    // Foreground when the view shows this run's session: every run begins
    // in the active session, and one whose session is left while it loads
    // turns to the background then (`leaveView_`, slice 3b-ii). A host given
    // no `makeReport` (a headless caller) reports nothing.
    const makeReport = this.session.host.makeReport
    this.report = makeReport ?
      makeReport({fileInfo, onStall, sink: this, isForeground: this.session.isActive()}) : null
    return this.report
  }

  /**
   * Run `fn` if this run is current: for the writes that are not store
   * fields (a scene or viewer call, an analytics send, a window handler).
   *
   * @param {Function} fn
   * @return {boolean} whether it ran
   */
  ifCurrent(fn) {
    if (!this.isCurrent()) {
      return false
    }
    fn()
    return true
  }

  /**
   * The run has put its model on screen (onViewerInternal's end). A later
   * run of the session given up before its own end does not take this one's
   * state down with it (ModelSession#beginLoad).
   */
  markReady() {
    if (this.isRunCurrent()) {
      this.isComplete = true
      this.session.loadState = LoadState.READY
      this.session.emitReady_()
    }
  }

  /** The run failed, as the user sees it (its alert is up). */
  markFailed() {
    if (this.isRunCurrent()) {
      this.session.loadState = LoadState.FAILED
    }
  }

  /**
   * Put the loading UI up for this run (the overlay, and the snackbar's line
   * when given), in its session's state: per-model fields since slice 3a
   * (modelStateFields.js#loadingModelState), so the store shows the bound
   * session's and a left load can never take the next model's down. That
   * replaced the page-wide owner #2247 kept. Only while the run is current: a
   * run the user has left never puts it up.
   *
   * @param {string} [snackMessage] the snackbar's line; left as it is if absent
   */
  showLoading(snackMessage = undefined) {
    this.set({
      ...modelLoadingState(true),
      ...(snackMessage === undefined ? {} : {snackMessage}),
    })
  }

  /**
   * Replace the snackbar's loading line (the stall watchdog's "still
   * working"), if this run is still its session's latest.
   *
   * @param {string} snackMessage
   */
  updateLoadingMessage(snackMessage) {
    this.writeIfLatest_({snackMessage})
  }

  /**
   * Take the overlay down but keep the run's snackbar line: an attempt
   * ended, and an authed retry may put it up again.
   */
  hideLoading() {
    this.writeIfLatest_(modelLoadingState(false))
  }

  /**
   * The run is over, however it ended: take its loading UI down. Whether or
   * not the run is current, so a run given up with no run after it (a view
   * with no WebGL, an unmount) leaves nothing stuck; never once another run
   * of its session has begun, whose UI it would be.
   */
  endLoading() {
    this.writeIfLatest_({...modelLoadingState(false), snackMessage: null})
  }

  /**
   * Write `partial` into the session's state if this is still the session's
   * latest run, given up or not: the loading UI's way down.
   *
   * @param {object} partial
   * @private
   */
  writeIfLatest_(partial) {
    if (this.session.job === this) {
      this.session.writeState(partial)
    }
  }

  /** Give the run up. A no-op without a controller or once aborted. */
  abort() {
    this.controller?.abort()
    this.session.settleViewWaiters_()
  }

  /**
   * The run is replaced or its session closed: give it up and quiet its
   * report. The reporter stops its stall and hang clocks, so a load that
   * cannot be stopped is never reported to Sentry as hung for a model the
   * user has left, and gives the console tee up if it still holds it. That
   * is what the next load's begin did to the previous reporter before each
   * run had its own, and exactly where: an abort alone (the viewer
   * re-created, ModelSession#abortLoad) leaves the reporter running until
   * the run that follows begins, as it did then. The report stays readable
   * for the abort's GA event.
   */
  leave() {
    this.hasLeft = true
    this.abort()
    this.report?.dispose()
    this.session.settleViewWaiters_()
  }
}


/** One open model. Made and closed by its {@link ModelSessionHost}. */
export class ModelSession {
  /**
   * @param {ModelSessionHost} host
   * @param {string} modelKey routes/modelIdentity.ts's key of the model
   * @param {object} [options]
   * @param {string|null} [options.path] the in-app route it was opened from
   *   (layering.md §4.5a): the key cannot give it back, so it is recorded here
   *   for the drawer's list (slice 3b). Null for a headless open.
   */
  constructor(host, modelKey, {path = null} = {}) {
    this.id = ++lastSessionId
    this.host = host
    this.modelKey = modelKey
    this.path = path
    // The host's bound view when this session was opened (`ModelSessionHost#open`).
    this.view = null
    // The model's per-model fields, the edit log among them: the truth, which
    // the store shows while this session is bound (store/modelProjection.js).
    // Kept after close, so a closed session's late writes have somewhere
    // harmless to go.
    //
    // A session is opened to load its model (`loadState` starts at LOADING),
    // so it starts with its loading overlay up, before its first run begins.
    // The store shows it from the bind: a switch whose left run must unwind
    // before the next one starts (a mesh parse cannot be stopped; CadView
    // replays the load once it has) is covered by the overlay, as the left
    // run's page-wide overlay covered that gap before slice 3a. The first
    // run's end takes it down (LoadJob#endLoading).
    this.state = new ModelState()
    this.state.set(modelLoadingState(true))
    // The leases' tier follows the GLB writer: capturing while it runs, and
    // an artifact once it has written one (engine-worker.md §5.2's tiers).
    this.state.subscribe((changed) => {
      if ('isCacheWriteInFlight' in changed || 'glbArtifact' in changed) {
        this.syncLeases_()
        this.noteStage_()
        this.scheduleRest_()
      }
    })
    /** @type {LoadJob|null} the run that may write; replaced per run */
    this.job = null
    this.isClosed = false
    // Closed, never kept, when it is left: the drawer removed its last entry
    // while it was on screen (`ModelSessionHost#closeRemoved`, #2455).
    this.isClosedAtLeave = false
    // Behind the `loadState` accessors, which tell the host's subscribers
    // (the drawer's list) and the leases (their LRU tier) of each change.
    this.loadState_ = LoadState.LOADING
    // `stage()` as the host's subscribers were last told it (`noteStage_`).
    this.lastStage_ = LoadState.LOADING
    // When the session was last made active (`ModelSessionHost#activate_`):
    // the scene count's LRU, as `lastForegroundAt` is the engine host's.
    this.lastForegroundAt = 0
    // Its place in the order sessions came to the front, for the host's
    // `isKeptForSwap`; 0 before it first does.
    this.foregroundOrder = 0
    // Set by the host when it makes a kept session active again: how the
    // view's next run shows it (a `ReturnKind`, `takeReturn`).
    this.pendingReturn = null
    // The view's waits on this session (`LoadJob#whenShown`,
    // `whenLeftView`), settled as it is shown, left, rested or closed.
    /** @type {Set<{job: LoadJob, resolve: Function}>} */
    this.viewWaiters_ = new Set()
    /** @type {Set<Function>} */
    this.leftViewWaiters_ = new Set()
    // A rest asked for and not yet run (`scheduleRest_`).
    this.isRestScheduled_ = false
    // Why the engine host took this session's engine (`lease.onEvict`), or
    // null; cleared once a rehydrate brings one back (`ensureEngine`). From
    // slice 4 the scene and state stay and the model's reads rehydrate; with
    // `disableSessionEviction` a session it happened to is not kept, and a
    // return to it is a new load (`ModelSessionHost#open`).
    this.evictedFor = null
    // What a rehydrate opens (`ensureEngine`): the OPFS File the run's engine
    // opened, with its format, size and entry, as its engine port saw them
    // (`LoadJob#enginePort`); null when the source was not staged in OPFS (a
    // buffered `{bytes}` open, which was transferred away), and between runs.
    this.rehydrateSource = null
    // The rehydrate in flight, `{promise, lease}`, which every read shares;
    // and the failure of the last one, which the reads after it are given
    // rather than a second attempt (one failure, one Sentry event), until the
    // scene goes or another run begins.
    this.rehydrating_ = null
    this.rehydrateFailure_ = null
    // The scene a rehydrating read model was made for (`swapEvictedReads_`):
    // a read from one made before the last drop or run is for a model no
    // longer shown, and is given up rather than rehydrated or reported.
    this.sceneGeneration_ = 0
    // Its OPFS entry was replaced under it (a restage): nothing left to
    // rehydrate from, until the next run (`ensureEngine`).
    this.isSourceReplaced_ = false
    // What `load` last loaded, for `reload` (layering.md §4.6).
    this.source = null
    // Told when a run of this session has put its model up (`LoadJob#markReady`):
    // what a binder attaches a reloaded root on (`reload`, layering.md §4.6).
    /** @type {Set<Function>} */
    this.readyListeners = new Set()
    // Set on a session made for a model whose kept session could not be
    // shown again (its engine was evicted): the reason, for the view to
    // report the restart once (`takeRestartReason`).
    this.restartReason = null
    // The engine leases this session's runs hold (engine/EngineHost.js):
    // recorded by each run's engine port as they land, released by the next
    // run's beginLoad and by close. The viewer holds none (layering.md §4.2).
    /** @type {Set<object>} EngineLeases */
    this.leases = new Set()
    // Told, synchronously and first, when this session's scene goes: at close
    // and when a new run starts over its root (`dropScene`). The binder
    // listens while the root is shown, and detaches it there (layering.md §4.6:
    // a root is never disposed while attached, and the session never calls
    // the viewer to make that so).
    /** @type {Set<Function>} */
    this.closingListeners = new Set()
    // Other listeners bound for this session (the camera's `rest` count),
    // each a function that removes its own.
    this.closers = []
    // Everything this session's loads add to a scene goes under it
    // (layering.md §4.3 `ctx.root`, slice 2a); the binder shows it in the
    // viewer (ShareViewer#attach, Containers/rootBinding.js). Its content is
    // this session's to free, at close and at each new run (`dropScene`,
    // model/disposeRoot.js; slice 2b): a viewer frees only its own things.
    this.root = createModelRoot()
    // What the root's last detach returned (`{camera, planes, visibility}`,
    // ShareViewer#detach), kept by the binder for a next attach of the same
    // root: `reload` and the single viewer's switch back (slices 4, 2d).
    this.viewState = null
    // The model's editing (#2624): its edit context, made and installed from
    // this state when the model is ready, its saved edits replayed and its
    // log saved (session/edit/modelEditing.js). Inert until the host's
    // `enableEditing` (`?feature=edit`).
    this.editing = new ModelEditing(this)
    // The model's display upkeep (#2613): its residency controller, motion
    // driver and grid, built from this state while the session is on screen
    // (session/display/modelDisplay.js).
    this.display = new ModelDisplay(this)
  }

  /** @return {boolean} whether the view is bound to this session */
  isActive() {
    return !this.isClosed && this.host.active === this
  }

  /**
   * Decision 12's stage, for the drawer: the load state, with `caching` for
   * a session whose model is up (or loaded in the background) while its
   * GLB writer runs. A run loaded in the background with no writer running
   * reads `ready`: its model is there, and a return shows it without a load
   * (`ReturnKind.REJOIN`), though its load state stays LOADING until its
   * view code finishes on screen. That is a model that writes no artifact
   * (a mesh format) or whose write failed, so it never rests, and one
   * whose write is done, just before it rests (`cached`). Never `loading`
   * once loaded (review of #2446, round 2). A ready session whose engine was
   * evicted (slice 4) reads `evicted` until a read rehydrates one: its scene
   * is shown as it is, and its next engine read is slower.
   *
   * @return {string} `loading`, `caching`, `ready`, `cached`, `dormant`,
   *   `paused`, `evicted`, `failed` or `closed`
   */
  stage() {
    if (this.loadState_ === LoadState.READY && this.evictionReason_() !== null) {
      return LoadState.EVICTED
    }
    const isLoadedInBackground = this.loadState_ === LoadState.LOADING && this.job?.isLoaded === true &&
      !this.isActive()
    const isLoadedRun = this.loadState_ === LoadState.READY ||
      (this.loadState_ === LoadState.LOADING && this.job?.isLoaded === true)
    if (isLoadedRun && this.state.get('isCacheWriteInFlight') === true) {
      return 'caching'
    }
    return isLoadedInBackground ? LoadState.READY : this.loadState_
  }

  /** @return {string} a LoadState */
  get loadState() {
    return this.loadState_
  }

  /** @param {string} loadState a LoadState */
  set loadState(loadState) {
    if (loadState === this.loadState_) {
      return
    }
    this.loadState_ = loadState
    this.syncLeases_()
    this.scheduleRest_()
    this.host.notify_()
  }

  /**
   * `job`'s view run has ended (`LoadJob#runView`): close the session if it
   * is kept in the background, `job` is still its run, and no model was
   * loaded.
   *
   * @param {LoadJob} job
   * @private
   */
  closeIfAbandoned_(job) {
    if (!this.isClosed && !this.isActive() && this.job === job && !job.isLoaded &&
      this.loadState === LoadState.LOADING) {
      this.host.close(this.modelKey)
    }
  }

  /**
   * Tell the host's subscribers (the drawer) when `stage()` changed without
   * a load state change: the run loaded (`LoadJob#markLoaded`), or its GLB
   * writer started or ended (codex on #2446, round 2).
   *
   * @private
   */
  noteStage_() {
    if (this.stage() !== this.lastStage_) {
      this.host.notify_()
    }
  }

  /**
   * Whether the view may show this session again as it is, without a load:
   * it is open and its model is on screen. From slice 4 whether or not its
   * engine was evicted: the scene is kept and the reads rehydrate. With
   * `disableSessionEviction`, only with its engine (3b).
   *
   * @return {boolean}
   */
  isResumable() {
    return !this.isClosed && this.loadState === LoadState.READY &&
      (isSessionEvictionOn() || this.evictionReason_() === null)
  }

  /**
   * Why one of this session's engines was evicted, or null. `evictedFor` is
   * set by `onEvict`, which the engine host calls only once the engine's
   * close has settled: a polite close can take up to its timeout. The lease
   * is marked evicted at once, so it is read here too, or a return in that
   * window would show the model over a dead engine (codex on #2445).
   *
   * @return {string|null} an EvictReason
   * @private
   */
  evictionReason_() {
    if (this.evictedFor !== null) {
      return this.evictedFor
    }
    for (const lease of this.leases) {
      if (lease.state === LeaseState.EVICTED) {
        return lease.endReason ?? EvictReason.COUNT
      }
    }
    return null
  }

  /**
   * Whether this session, left in the background, may be shown again with
   * its run in flight (`ReturnKind.REJOIN`): it is still loading, or loaded
   * with the view's finish waiting for it, under the view bound now (the
   * waiting finish is that view's own code), with its engine.
   *
   * @return {boolean}
   */
  isRejoinable() {
    return !this.isClosed && this.loadState === LoadState.LOADING && this.job !== null &&
      this.job.isRunCurrent() && !this.job.hasLeft && this.evictionReason_() === null &&
      this.view === this.host.view
  }

  /**
   * How the view's next run shows this session, made active again by the
   * host (a `ReturnKind`), or null for a load; once.
   *
   * @return {string|null}
   */
  takeReturn() {
    const kind = this.pendingReturn
    this.pendingReturn = null
    return kind
  }

  /**
   * Resolve when this session leaves the view (`ModelSessionHost#leave`) or
   * closes: at once when it is not the active one. CadView's onViewer stops
   * waiting on a run there, so the next model's load does not wait for one
   * that finishes in the background (slice 3b-ii).
   *
   * @return {Promise<void>}
   */
  whenLeftView() {
    if (!this.isActive()) {
      return Promise.resolve()
    }
    return new Promise((resolve) => this.leftViewWaiters_.add(resolve))
  }

  /** @private */
  settleLeftView_() {
    const waiters = [...this.leftViewWaiters_]
    this.leftViewWaiters_.clear()
    waiters.forEach((resolve) => resolve())
  }

  /**
   * Answer the view's `whenShown` waits that can be answered now: shown
   * again (true), or the run no longer the session's (false).
   *
   * @private
   */
  settleViewWaiters_() {
    for (const waiter of [...this.viewWaiters_]) {
      if (waiter.job.isCurrent() && waiter.job.isViewJoined) {
        this.viewWaiters_.delete(waiter)
        waiter.resolve(true)
      } else if (!waiter.job.isRunCurrent() || waiter.job.hasLeft) {
        this.viewWaiters_.delete(waiter)
        waiter.resolve(false)
      }
    }
  }

  /**
   * Whether this session, in the background, has finished what decision 12
   * says it finishes before it rests: its run loaded its model, its GLB
   * writer is done and left an artifact to come back from, and nothing of
   * the model lives only in the scene (no edit applied: an edited model
   * writes no artifact of its edits, model-edit.md). Its engine was not
   * taken (that is an eviction, `onEngineEvicted_`).
   *
   * @return {boolean}
   * @private
   */
  mayRest_() {
    return !this.isClosed && !this.isActive() && this.host.held.has(this.id) &&
      this.job?.isLoaded === true && this.job.isRunCurrent() &&
      (this.loadState === LoadState.LOADING || this.loadState === LoadState.READY) &&
      this.state.get('isCacheWriteInFlight') !== true && this.state.get('glbArtifact') !== null &&
      appliedOps(this.state.get('editLog')).length === 0 && this.evictionReason_() === null
  }

  /**
   * Rest once the conditions hold (`mayRest_`), but not before the model on
   * screen is up and the page is idle (`ModelSessionHost#whenForegroundSettled_`):
   * the rest disposes the scene and terminates the worker, a main-thread
   * cost that, run at the leave, landed on the start of the next model's
   * load (~150 ms of its ready on the Momentum A/B, the same as a close at
   * the switch; review on #2446). Waiting also lets the GLB writer that
   * clears its in-flight flag leave its `finally`, whose source spill must
   * not meet an engine already let go. The conditions are read again when
   * it runs: a return in between keeps the session as it is.
   *
   * Not the model the user was on just before this one, though
   * (`ModelSessionHost#isKeptForSwap`): it stays live so going back to it
   * resumes in place. When a third model comes to the front, the model that
   * stopped being the previous one is asked again (`activate_`) and rests.
   *
   * @private
   */
  scheduleRest_() {
    if (this.isRestScheduled_ || !this.mayRest_() || this.host.isKeptForSwap(this)) {
      return
    }
    this.isRestScheduled_ = true
    this.host.whenForegroundSettled_(() => {
      this.isRestScheduled_ = false
      if (this.mayRest_() && !this.host.isKeptForSwap(this)) {
        this.rest_()
      }
    })
  }

  /**
   * Rest (decision 12, option D on #2445's follow-up): `dropScene()`, taken
   * by a session that finished its load and GLB write in the background, so
   * a return, a GLB cache-hit run of this session (`ReturnKind.RELOAD`),
   * shows its kept state again.
   *
   * @private
   */
  rest_() {
    this.dropScene()
    this.loadState = LoadState.CACHED
  }

  /**
   * Go dormant (slice 4, layering.md §4.5 "The scene count is the session
   * host's"): `dropScene()`, taken because the scene count is over, and
   * counted once (engine-worker.md §5.5, "Session dropped to the scene
   * tier"): its leases are released, not evicted, so the engine host counts
   * nothing of it.
   *
   * @private
   */
  goDormant_() {
    const tier = SCENE_TIERS[sceneTier(this)]
    const source = this.rehydrateSource
    this.dropScene()
    this.loadState = LoadState.DORMANT
    this.host.reportEvent?.('session_dormant', {
      tier,
      format: source?.format ?? 'other',
      size_class: source ? sizeClass(source.sourceBytes) : 'unknown',
    })
  }

  /**
   * Why this session's model is loading again where a kept session was, once:
   * for the view's report of the restart.
   *
   * @return {string|null}
   */
  takeRestartReason() {
    const reason = this.restartReason
    this.restartReason = null
    return reason
  }

  /**
   * The leases' LRU phase (engine-worker.md §5.2): `loading` until the model
   * is on screen, `capturing` while its GLB writer runs, then `ready`.
   *
   * @return {string}
   * @private
   */
  leasePhase_() {
    if (this.loadState_ === LoadState.LOADING) {
      return 'loading'
    }
    return this.state.get('isCacheWriteInFlight') ? 'capturing' : 'ready'
  }

  /**
   * Tell the engine host what each lease's holder is now: on screen or not,
   * its phase and whether it has an artifact, which its tier is read from.
   *
   * @private
   */
  syncLeases_() {
    const update = {
      isForeground: this.isActive(),
      phase: this.leasePhase_(),
      hasArtifact: this.state.get('glbArtifact') !== null,
    }
    for (const lease of this.leases) {
      lease.update?.(update)
    }
  }

  /**
   * The engine host took one of this session's engines (`lease.onEvict`:
   * admission's count or budget, or the OPFS entry it reads being replaced),
   * whatever the reason. The engine is gone; the scene and the state stay,
   * and never go from here: dropping a scene is the scene count's
   * (`ModelSessionHost#holdSceneCount_`), a bound of its own (layering.md
   * §4.5). So:
   *
   * - a model on screen or ready in the background swaps its reads to one
   *   that rehydrates an engine on demand (`swapEvictedReads_`), and a
   *   return shows it as it is (`ReturnKind.RESUME`);
   * - a run still loading can go no further and is given up. In the
   *   background the session is paused ("paused — will resume"): its
   *   partial scene stays until a return loads it again, which reports why
   *   (`takeRestartReason`).
   *
   * With `disableSessionEviction`, slice 3b's: in the background the scene
   * and the run go with the engine (`LoadState.EVICTED`), and a return
   * loads it again and reports why.
   *
   * @param {object} lease the EngineLease
   * @param {{reason: string}} info
   * @private
   */
  onEngineEvicted_(lease, {reason}) {
    if (!this.leases.delete(lease) || this.isClosed) {
      return
    }
    this.evictedFor = reason
    if (reason === EvictReason.RESTAGE) {
      this.rehydrateSource = null
      this.isSourceReplaced_ = true
    }
    const isBackground = !this.isActive() && this.host.held.has(this.id)
    if (!isSessionEvictionOn()) {
      if (this.loadState_ === LoadState.LOADING) {
        this.job?.leave()
      }
      if (isBackground) {
        this.dropScene()
        this.loadState = LoadState.EVICTED
        return
      }
      this.host.notify_()
      return
    }
    if (this.loadState_ === LoadState.LOADING) {
      this.job?.leave()
      if (isBackground) {
        this.loadState = LoadState.PAUSED
        return
      }
    } else {
      this.swapEvictedReads_()
    }
    this.host.notify_()
  }

  /**
   * Point the session's model at a read model that rehydrates an engine on
   * demand (session/rehydratingEngine.js), in place of an engine that is no
   * longer one of its live leases'. Idempotent: run by `onEngineEvicted_`,
   * and by a return in the window before it (the lease is marked evicted at
   * once, `onEvict` runs only once the engine's close settles:
   * `evictionReason_`). A model with no engine (a mesh format, a GLB cache
   * hit) reads from what it carries and is left as it is.
   *
   * @private
   */
  swapEvictedReads_() {
    const liveEngines = new Set([...this.leases].map((lease) => lease.engine).filter(Boolean))
    for (const key of ['model', 'indexedModel']) {
      const model = this.state.get(key)
      const engine = model?.engine
      if (engine && !engine.isRehydrating && !liveEngines.has(engine)) {
        const generation = this.sceneGeneration_
        attachEngineReads(model, makeRehydratingEngine(engine, () => this.ensureEngine(generation),
          () => this.host.engineHost?.reconcile?.()))
      }
    }
  }

  /**
   * The model's live engine lease, rehydrated if it has none (layering.md
   * §4.5, engine-worker.md §5.3 "Rehydrate, lazily"): an engine acquired with
   * `purpose: 'rehydrate'` (the engine host evicts none such until its first
   * `update({phase: 'ready'})`), opened index-only from the source the run's
   * engine opened (`rehydrateSource`), from the index sidecar that load wrote
   * where there is one, else by a parse; never pumped, since the geometry is
   * already in the scene. One rehydrate however many reads ask at once.
   *
   * Reported (CLAUDE.md "Reported Conditions"; engine-worker.md §5.5): a
   * rehydrate is counted on success (`engine_rehydrated`, sidecar or
   * re-parse), an impossible one too (`engine_rehydrate_unavailable`); a
   * failed one is captured here, once, on the page (`captureRehydrateFailure`,
   * Sentry: a model that loaded once and cannot be reopened is a bug), and
   * the reads after it are given that failure until the scene goes or a new
   * run begins.
   *
   * The OPFS entry being replaced (`whenEntryFree`'s `restage`, layering.md
   * §4.7) ends the source too: the File the run opened is a snapshot of the
   * entry, which reads fail on once it is written, and a parse of the new
   * entry would answer for another version of the model than the one shown.
   * So a restage, of a live lease or of a rehydrate still opening, makes the
   * reads after it unavailable (`entryGone`), counted, never Sentry. The
   * restage is not held for a rehydrate (codex on #2448): the write is the
   * foreground's staging, which would wait on a background open (a whole
   * parse, where there is no sidecar) of a source it is about to replace.
   *
   * @param {number} [generation] the scene the asking read model was made
   *   for (`swapEvictedReads_`); a read from an earlier one is given up
   *   (`LoadAbortedError`)
   * @return {Promise<object>} the live EngineLease
   */
  ensureEngine(generation = this.sceneGeneration_) {
    if (generation !== this.sceneGeneration_ || this.isClosed) {
      return Promise.reject(new LoadAbortedError())
    }
    for (const lease of this.leases) {
      if (lease.state === LeaseState.LIVE && lease.engine && lease.modelKey === this.modelKey) {
        return Promise.resolve(lease)
      }
    }
    if (this.rehydrating_ !== null) {
      return this.rehydrating_.promise
    }
    if (this.rehydrateFailure_ !== null) {
      return Promise.reject(this.rehydrateFailure_)
    }
    if ([...this.leases].some(isRestaged)) {
      this.rehydrateSource = null
      this.isSourceReplaced_ = true
    }
    const source = this.rehydrateSource
    if (source === null) {
      const error = new RehydrateUnavailableError()
      this.rehydrateFailure_ = error
      this.host.reportEvent?.('engine_rehydrate_unavailable', {why: this.isSourceReplaced_ ? 'entryGone' : 'noSource'})
      return Promise.reject(error)
    }
    const attempt = {lease: null}
    const startedAt = this.host.now()
    attempt.promise = this.rehydrate_(source, attempt).then((lease) => {
      this.rehydrating_ = null
      this.evictedFor = null
      this.host.reportEvent?.('engine_rehydrated', {
        via: lease.rehydratedFrom,
        format: source.format ?? 'other',
        size_class: sizeClass(source.sourceBytes),
        ms_bucket: msBucket(this.host.now() - startedAt),
      })
      this.host.notify_()
      return lease
    }, (error) => {
      // An attempt forgotten meanwhile (forgetRehydrate_: a dropScene, a new
      // run, a close) is another scene's: whatever it failed with is dropped,
      // never cached over the scene that replaced it nor reported (codex on
      // #2448).
      const isCurrent = this.rehydrating_ === attempt
      if (isCurrent) {
        this.rehydrating_ = null
      }
      if (isCurrent && isRestaged(attempt.lease)) {
        // Given up for its entry's restage: the read that asked retries once
        // (rehydratingEngine.js) and is told the source is gone.
        this.rehydrateSource = null
        this.isSourceReplaced_ = true
      }
      attempt.lease?.release()
      if (!isCurrent) {
        throw new LoadAbortedError()
      }
      if (!(error instanceof LoadAbortedError)) {
        this.rehydrateFailure_ = error
        const mode = error?.engineFailure?.sourceMode ?? error?.sourceMode ?? null
        this.host.captureRehydrateFailure?.(error, {
          via: rehydrateVia(mode),
          kind: error?.engineFailure?.code ?? error?.name ?? 'Error',
          source: mode?.mode ?? 'unknown',
        })
      }
      throw error
    })
    this.rehydrating_ = attempt
    return attempt.promise
  }

  /**
   * Acquire and open the rehydrate's engine (`ensureEngine`).
   *
   * @param {object} source `rehydrateSource`
   * @param {{lease: (object|null)}} attempt where the lease is put as it
   *   lands, so a failure or a drop meanwhile releases it
   * @return {Promise<object>} the lease, its model open at the index
   * @private
   */
  async rehydrate_(source, attempt) {
    const lease = await this.host.engineHost.acquire({
      owner: this.id,
      modelKey: this.modelKey,
      entryHint: source.entryHint,
      format: source.format,
      sourceBytes: source.sourceBytes,
      purpose: 'rehydrate',
      isForeground: this.isActive(),
    })
    attempt.lease = lease
    const isDropped = () => this.isClosed || this.rehydrating_ !== attempt
    if (isDropped()) {
      throw new LoadAbortedError()
    }
    // No `stream`: the open ends at the index and nothing is pumped
    // (engineHandler.js#openModel), which finds the sidecar beside the entry.
    // A failed open throws with its `engineFailure` (WorkerEngine#open).
    let opened
    try {
      opened = await lease.engine.open({file: source.file}, {format: source.format})
    } catch (error) {
      // Released (forgetRehydrate_) or evicted while the open was pending:
      // the engine's close rejects the open with a plain `ENGINE_CLOSED`
      // error (WorkerEngine#close). That is this attempt given up, as the
      // checks after a resolved open say, not a failed rehydrate: nothing to
      // cache, nothing for Sentry (codex on #2448).
      if (isDropped() || lease.state !== LeaseState.LIVE) {
        throw new LoadAbortedError()
      }
      throw error
    }
    if (isDropped() || lease.state !== LeaseState.LIVE) {
      throw new LoadAbortedError()
    }
    lease.rehydratedFrom = rehydrateVia(opened?.sourceMode) === 'sidecar' ? 'sidecar' : 'reparse'
    if (lease.rehydratedFrom === 'reparse') {
      // A parse may have buffered the whole file: let it go to windows over
      // the File, as the load's writer does (Loader.js#spillEngineSource).
      // Best-effort: a refusal keeps it resident.
      lease.engine.spill?.(source.file)?.catch?.(() => null)
    }
    this.leases.add(lease)
    lease.onEvict?.((info) => this.onEngineEvicted_(lease, info))
    // Ready from here: the engine host may evict it again (EngineHost#admit_).
    lease.update({phase: 'ready'})
    this.syncLeases_()
    return lease
  }

  /**
   * Forget the rehydrate state of the scene that goes (`dropScene`,
   * `beginLoad`): a rehydrate in flight is given up and its lease released,
   * and a failure is forgotten with the scene it was for.
   *
   * @private
   */
  forgetRehydrate_() {
    const attempt = this.rehydrating_
    this.rehydrating_ = null
    attempt?.lease?.release()
    this.rehydrateFailure_ = null
    this.rehydrateSource = null
    this.isSourceReplaced_ = false
    this.sceneGeneration_++
  }

  /**
   * Go to the background: the binder detaches the root (the closing
   * listeners, as at close: the scene goes from the view) and the leases are
   * told they are not on screen. The scene, the state, the run and the
   * leases stay.
   *
   * @private
   */
  leaveView_() {
    this.emitClosing_()
    this.syncLeases_()
    if (this.job !== null) {
      this.job.isViewJoined = false
      // A run still loading goes on in the background (slice 3b-ii): its
      // reporter gives the page-wide console tee and Sentry scope up.
      this.job.report?.toBackground?.()
    }
  }

  /**
   * The model's edit log (create-300 L1; layering.md §4.5, "One op log per
   * `ModelSession`"), read from the session's state, where EditSlice's
   * writes land (store/EditSlice.js is its projection).
   *
   * @return {{log: object, appliedOps: Array<object>, cursor: number, isInconsistent: boolean}}
   */
  get edits() {
    const log = this.state.get('editLog')
    return {
      log,
      appliedOps: appliedOps(log),
      cursor: log.cursor,
      isInconsistent: this.state.get('isEditInconsistent'),
    }
  }

  /**
   * Write `partial` as this session's: its per-model fields into its state.
   * While it is the active session, through the host's projection instead,
   * which writes them to this state and the store in one call and hands the
   * view the rest (a field that is not per-model, an alert); in the
   * background, or with no projection (headless), only the per-model fields
   * are kept and the rest is dropped.
   *
   * @param {object} partial
   */
  writeState(partial) {
    const projection = this.host.projection
    if (projection && this.isActive()) {
      projection.write(partial)
      return
    }
    this.state.set(partial)
  }

  /**
   * Load `source` into this session (layering.md §4.3, §4.5): a run with its
   * reporter and its load context, through the loader the host was given.
   *
   * A view passes the run it began for this attempt (`job`): an authed retry
   * is a second attempt of the same run, and the view puts the model on
   * screen and marks the run ready itself. Without one, as headless, this is
   * a run of its own, begun here and given up when the session leaves the
   * model; it puts the model and its spatial tree into the session's state
   * and marks the run ready or failed.
   *
   * @param {object} source what to open (loader/loadContext.js#LoadSource)
   * @param {object} [options]
   * @param {LoadJob} [options.job] the view's run
   * @param {object|null} [options.report] the attempt's reporter
   * @param {object|null} [options.viewer] see LoadJob#loadContext
   * @param {object} [options.hooks] see LoadJob#loadContext
   * @param {object} [options.env] see LoadJob#loadContext
   * @return {Promise<object>} the model, under `root`
   */
  async load(source, {job = null, report, viewer = null, hooks = {}, env = {}} = {}) {
    if (typeof this.host.load !== 'function') {
      throw new Error('ModelSession#load: the host was given no loader')
    }
    this.source = source
    const isOwnRun = job === null
    const run = isOwnRun ? this.beginLoad({isAbortable: true}) : job
    const attemptReport = report !== undefined ? report :
      (run.report ?? run.beginReport({fileInfo: String(source.displayName ?? source.url)}))
    try {
      const model = await this.host.load(source, run.loadContext({report: attemptReport, viewer, hooks, env}))
      if (!run.isRunCurrent()) {
        throw new LoadAbortedError()
      }
      if (isOwnRun) {
        const rootElement = await readRootElement(model)
        // Again after the tree's await: a close or a newer run while it was
        // pending would otherwise drop both writes below and still hand the
        // caller a model whose root may already be disposed (codex on #2442).
        if (!run.isRunCurrent()) {
          throw new LoadAbortedError()
        }
        run.set({model, rootElement})
        run.set({isModelReady: true})
        run.markReady()
      }
      return model
    } catch (e) {
      if (isOwnRun) {
        run.markFailed()
      }
      throw e
    } finally {
      if (isOwnRun) {
        run.endLoading()
      }
    }
  }

  /**
   * Start a new load run of this session. The previous one is given up
   * (aborted, if abortable) and stops being current at once. If it was given
   * up before its model was on screen, what it brought up so far (the tree
   * at its index, the first mesh) is forgotten before the new run starts: a
   * view re-created mid-load (a theme change) reloads the model from scratch.
   *
   * @param {object} options see LoadJob
   * @param {boolean} options.isAbortable
   * @return {LoadJob}
   */
  beginLoad({isAbortable}) {
    const previous = this.job
    const job = new LoadJob(this, {isAbortable})
    this.job = job
    this.loadState = LoadState.LOADING
    // A run of a session already loading (a theme change, the authed retry):
    // its new run has not loaded yet.
    this.noteStage_()
    // The previous run's engines go before this one acquires: a theme change
    // and the authed retry run again in the same session, and the viewer that
    // used to free the old run's engine at its dispose holds none any more
    // (layering.md §4.2, "A new run supersedes the last one's engine").
    // A rehydrate of the last run's model goes with them.
    this.releaseLeases()
    this.forgetRehydrate_()
    this.evictedFor = null
    // Likewise its scene content: the new run starts from an empty root
    // rather than drawing the last one's model again beside its own (a theme
    // change rebuilds the viewer, then runs again here; the authed retry runs
    // again into the same viewer).
    this.clearRoot_()
    if (previous !== null) {
      // A run starts with no cache write of its session's in flight. The
      // previous run's GLB writer clears the flag through its run's state
      // writer, which drops it once that run is not current, so a writer
      // still running, or one given up before it ran, would otherwise leave
      // "Caching for next load…" up over a run that writes none (a cache
      // hit). #2019's page-wide owner did this before slice 3a.
      this.writeState({isCacheWriteInFlight: false})
      const wasGivenUp = isAborted(previous.signal) && !previous.isComplete
      previous.leave()
      if (wasGivenUp && this.isActive()) {
        this.host.forget({isSwitch: false})
      }
    }
    return job
  }

  /**
   * Give up the session's run in flight, if any, without closing the
   * session: the viewer it loads into is being re-created (CadView's
   * initViewerCb). A run that has ended is aborted too, which only stops its
   * idle GLB writer if that has not run yet (Loader.js#load).
   */
  abortLoad() {
    this.job?.abort()
  }

  /**
   * Record a lease a run's engine port acquired (LoadJob#enginePort), or
   * release it at once if that run is no longer this session's current one,
   * has been left, or the session is closed.
   *
   * @param {object} lease an EngineLease
   * @param {LoadJob} job the run it was acquired for
   */
  recordLease(lease, job) {
    if (this.isClosed || this.job !== job || job.hasLeft) {
      lease.release()
      return
    }
    this.leases.add(lease)
    lease.onEvict?.((info) => this.onEngineEvicted_(lease, info))
    this.syncLeases_()
  }

  /**
   * Release every lease the session holds, not awaited: `release()` settles
   * once an engine has let go of its OPFS entry, and what must wait for that
   * (an OPFS write of the entry) waits in the host's entry gate.
   */
  releaseLeases() {
    for (const lease of this.leases) {
      try {
        lease.release()
      } catch (e) {
        console.warn('ModelSession: lease release failed:', e)
      }
    }
    this.leases.clear()
  }

  /**
   * Be told, synchronously and before anything else, when this session's
   * scene goes from the view: at close, when a new run starts over its root,
   * and when the session goes to the background (slice 3b). For the binder,
   * which detaches the root there, before the session frees it.
   *
   * @param {Function} listener `() => void`
   * @return {Function} stops telling it
   */
  onClosing(listener) {
    this.closingListeners.add(listener)
    return () => this.closingListeners.delete(listener)
  }

  /**
   * Tell the closing listeners, then free the root's content
   * (model/disposeRoot.js), leaving it empty for a next run: at each run's
   * start (`beginLoad`), and as the last step of `dropScene`.
   *
   * @private
   */
  clearRoot_() {
    this.emitClosing_()
    this.display.forgetScene()
    disposeModelRoot(this.root)
  }

  /**
   * Drop the scene and keep the session (layering.md §4.5, §4.6, §4.9): tell
   * the closing listeners first (a binder detaches the root: a root is never
   * disposed while attached), give the run up, release every lease (a worker
   * terminated) and a rehydrate in flight, free the root's content, run
   * what was bound for the model shown (its next run binds it again,
   * `bindCloser`), and reset the fields that name what the load brought up
   * (`loadedModelState`: the model, its tree, its report, its artifact slot),
   * so nothing the session holds keeps the dropped model. The rest of the
   * state (the selection, hides, display, edit log, the loading line) and
   * `viewState` stay, and the session stays held under its key, so a return
   * is a run of it that shows them again (`ReturnKind.RELOAD`).
   *
   * One path for every drop that keeps the session: a rest (`rest_`), the
   * scene count's dormancy (`goDormant_`), `reload`, slice 3b's eviction
   * behind `disableSessionEviction`, and a view that gives up its viewer
   * with no run to follow (no WebGL). The load state is the caller's.
   */
  dropScene() {
    this.emitClosing_()
    this.job?.leave()
    this.releaseLeases()
    this.forgetRehydrate_()
    this.display.forgetScene()
    disposeModelRoot(this.root)
    this.runClosers_()
    this.state.set(loadedModelState())
  }

  /**
   * Rebuild the scene without a page reload (layering.md §4.6, agreed with
   * the create-t300 session; its first user is create's replay, model-edit.md
   * L3): `dropScene()`, then a run of `load(source)` on the same session from
   * the source it last loaded, into the same root. A binder detaches at the
   * drop's `closing` and attaches again on `ready` (`onReady`). With
   * `keepState` the session's state stays as `dropScene` leaves it, so the
   * selection, hides, display and edit log survive (and `viewState`);
   * without it the state goes back to a new session's defaults.
   *
   * @param {object} [options]
   * @param {boolean} [options.keepState]
   * @return {Promise<object>} the model, as `load` resolves it
   */
  reload({keepState = true} = {}) {
    if (this.isClosed) {
      return Promise.reject(new Error('ModelSession#reload: the session is closed'))
    }
    if (this.source === null) {
      // Only a run through `load` records its source; the view's own runs
      // call the loader directly (CadView#loadModel), so a reload of one
      // has none until the view loads through `load`.
      return Promise.reject(new Error('ModelSession#reload: no source was loaded through this session'))
    }
    this.dropScene()
    if (!keepState) {
      this.state.set(modelStateDefaults())
      this.viewState = null
    }
    return this.load(this.source)
  }

  /**
   * Be told when a run of this session has put its model up (`ready`).
   *
   * @param {Function} listener `() => void`
   * @return {Function} stops telling it
   */
  onReady(listener) {
    this.readyListeners.add(listener)
    return () => this.readyListeners.delete(listener)
  }

  /** @private */
  emitReady_() {
    for (const listener of [...this.readyListeners]) {
      try {
        listener()
      } catch (e) {
        console.warn('ModelSession: a ready listener failed:', e)
      }
    }
  }

  /** @private */
  emitClosing_() {
    for (const listener of [...this.closingListeners]) {
      try {
        listener()
      } catch (e) {
        console.warn('ModelSession: a closing listener failed:', e)
      }
    }
  }

  /**
   * Run `closer` when the session closes: for a listener bound for this
   * session on something that can outlive it.
   *
   * @param {Function} closer
   */
  bindCloser(closer) {
    if (typeof closer === 'function') {
      this.closers.push(closer)
    }
  }

  /** @private */
  runClosers_() {
    for (const closer of this.closers) {
      try {
        closer()
      } catch (e) {
        console.warn('ModelSession: a closer failed:', e)
      }
    }
    this.closers = []
  }

  /**
   * Close the session: tell its closing listeners (the binder detaches the
   * root), give its run up, run what was bound to it, release its engine
   * leases and free its root's content, so nothing reachable from the session
   * keeps the model. Idempotent.
   */
  close() {
    if (this.isClosed) {
      return
    }
    this.isClosed = true
    this.loadState = LoadState.CLOSED
    // First, so the root is detached before anything of the model goes
    // (layering.md §4.6).
    this.emitClosing_()
    this.closingListeners.clear()
    this.job?.leave()
    // A view still waiting on this session (a finish in the background, a
    // run raced against its leave) stops waiting.
    this.settleViewWaiters_()
    this.settleLeftView_()
    this.runClosers_()
    // A worker is terminated; a main-thread engine closes its model and
    // drops its Conway object, which lets its heap be collected once nothing
    // else holds the model.
    this.releaseLeases()
    this.forgetRehydrate_()
    this.readyListeners.clear()
    this.editing.stop()
    // What the display built over the model goes before its batches do.
    this.display.stop()
    this.display.forgetScene()
    // The root's content, last: at a switch this runs before the viewer it
    // was shown in is disposed (CadView's [modelPath] effect closes, then
    // rebuilds), and that viewer frees only its own things (layering.md §4.9).
    disposeModelRoot(this.root)
    this.host.sessionClosed_(this)
  }
}


/** A rehydrate with nothing to open: the run's source was not staged in OPFS. */
export class RehydrateUnavailableError extends Error {
  /** */
  constructor() {
    super('ModelSession#ensureEngine: no source to rehydrate the engine from')
    this.name = 'RehydrateUnavailableError'
  }
}


/**
 * @param {object|null|undefined} lease
 * @return {boolean} whether the engine host ended `lease` because its OPFS
 *   entry is being replaced (`EngineHost#whenEntryFree`)
 */
function isRestaged(lease) {
  return lease?.state === LeaseState.EVICTED && lease.endReason === EvictReason.RESTAGE
}


/** {@link sceneTier}'s ranks by the engine host's names for them (EvictTier). */
const SCENE_TIERS = Object.freeze([EvictTier.ARTIFACT, EvictTier.NO_ARTIFACT, EvictTier.CAPTURING, EvictTier.LOADING])


/**
 * A duration as `engine_rehydrated`'s `ms_bucket` (privacy/sessionEventReport.js).
 *
 * @param {number} ms
 * @return {string}
 */
function msBucket(ms) {
  /* eslint-disable no-magic-numbers */
  if (!Number.isFinite(ms) || ms < 0) {
    return 'unknown'
  }
  if (ms < 1000) {
    return '<1s'
  }
  if (ms < 3000) {
    return '1-3s'
  }
  return ms < 10000 ? '3-10s' : '>=10s'
  /* eslint-enable no-magic-numbers */
}


/**
 * @param {object|null} sourceMode an engine open's (engine/sourcePolicy.js)
 * @return {string} `sidecar` for an open from the index sidecar, `reparse`
 *   for a parse, `unknown` for an open that said neither
 */
function rehydrateVia(sourceMode) {
  if (!sourceMode) {
    return 'unknown'
  }
  return sourceMode.reason === SourceModeReason.INDEX_REOPEN ? 'sidecar' : 'reparse'
}


/**
 * @param {*} source
 * @return {boolean} whether it is a Blob or File (not bytes)
 */
function isBlobLike(source) {
  return typeof source?.slice === 'function' && typeof source?.size === 'number' && !ArrayBuffer.isView(source)
}


/**
 * The scene count's least loss (layering.md §4.5, "The scene count is the
 * session host's"): admission's four tiers (engine-worker.md §5.2), read
 * from the session's own load state and artifact flag. Lower loses less.
 *
 * @param {ModelSession} session
 * @return {number}
 */
function sceneTier(session) {
  if (session.loadState === LoadState.LOADING) {
    return 3
  }
  if (session.state.get('isCacheWriteInFlight')) {
    return 2
  }
  return session.state.get('glbArtifact') !== null ? 0 : 1
}


/**
 * Whether a session loading in the background has had its engine evicted,
 * the session not yet told: the host marks the lease evicted at once and
 * calls `onEvict` only once the engine's close settles, up to its timeout
 * later (`ModelSession#evictionReason_`). Told, the session is paused
 * (`disableSessionEviction`: evicted), and a return is a RELOAD of it. A
 * return in the window found it neither rejoinable (its engine is going) nor
 * dropped, so it was closed and a new session opened: its kept state lost,
 * its parse begun again from nothing rather than from its sidecar (owner's
 * preview test of #2448, a return to a large IFC mid-parse). It is a RELOAD
 * too: the run the return begins releases the dying lease, so its late
 * `onEvict` finds nothing to change.
 *
 * @param {ModelSession} session
 * @return {boolean}
 */
function isLoadEvictedUntold(session) {
  return session.loadState === LoadState.LOADING && session.evictedFor === null &&
    session.evictionReason_() !== null
}


/**
 * How a session kept in the background is shown again, or null when it
 * cannot be, and the return is a new session: with `disableSessionEviction`,
 * one whose engine was taken while it was ready, the eviction not yet told
 * (`ModelSession#evictionReason_`).
 *
 * @param {ModelSession} session
 * @return {string|null} a ReturnKind
 */
function returnKindOf(session) {
  if (session.isClosed) {
    return null
  }
  if (isRunDropped(session.loadState) || isLoadEvictedUntold(session)) {
    return ReturnKind.RELOAD
  }
  if (session.isResumable()) {
    return ReturnKind.RESUME
  }
  return session.isRejoinable() ? ReturnKind.REJOIN : null
}


/**
 * @param {ModelSession} session
 * @return {boolean} whether it holds a scene or builds one: what the scene
 *   count counts. One at rest, dormant or evicted (3b) holds neither; a
 *   paused one keeps the scene its load had built.
 */
function hasSceneOrRun(session) {
  return session.loadState === LoadState.PAUSED || !isRunDropped(session.loadState)
}


/**
 * The tree root of a loaded model, as its own spatial surface answers it:
 * what a headless open puts in its session's `rootElement`. The view reads
 * the same with its fallbacks and its alert (CadView#readModelTree).
 *
 * @param {object} model
 * @return {Promise<object|null>}
 */
async function readRootElement(model) {
  if (typeof model?.getSpatialStructure !== 'function') {
    return null
  }
  try {
    return await model.getSpatialStructure(0, 'names')
  } catch (e) {
    console.warn('ModelSession#load: the model\'s tree could not be read:', e)
    return null
  }
}


/**
 * The model sessions of the page, and which one the view is bound to
 * (layering.md §4.5). One for the page (`getModelSessionHost`), so a session
 * outlives the CadView that opened it: an in-app open across route families
 * remounts CadView, and the next view binds the same host. At cap 1 at most
 * one session is open, the active one; slice 3b keeps left ones in the
 * background.
 *
 * What the session layer must not import is injected (`configure`): the
 * loader's `load` and its reporter (they reach Sentry's React SDK), the
 * engine host, the page's load environment, and the projection that shows
 * the active session in the store (store/modelProjection.js).
 */
export class ModelSessionHost {
  /**
   * @param {object} [options] see `configure`
   */
  constructor(options = {}) {
    this.onForget = null
    this.makeReport = null
    this.engineHost = null
    this.load = null
    this.env = {}
    this.projection = null
    this.reportEvent = null
    this.captureRehydrateFailure = null
    // The viewer-layer code a session's display drives (`configure`'s
    // `display`), and the page's viewer it draws in (`attachDisplayView`).
    this.display = null
    this.displayView = null
    this.editContextFor = null
    /** @type {ModelSession|null} the session the view is bound to */
    this.active = null
    // The view bound last (`bindView`): a remount binds the next view before
    // the left view's unmount has run, which must then leave nothing.
    this.view = null
    // Every session not closed, the active one and the ones kept in the
    // background, in the order they were opened: the drawer's list.
    /** @type {Map<number, ModelSession>} */
    this.held = new Map()
    /** @type {Set<Function>} `subscribe`'s */
    this.listeners = new Set()
    this.now = options.now ?? (() => Date.now())
    /** How many times a session has come to the front (`activate_`). */
    this.foregroundCount_ = 0
    // `(fn) => void`: run `fn` once the page is idle (a background rest,
    // `whenForegroundSettled_`); tests inject their own.
    this.whenIdle = options.whenIdle ?? whenPageIdle
    // How many holders have editing on (`enableEditing`): a count, so a
    // remount's new holder and the old one's late release (React runs the
    // next mount's effect before or after the last one's cleanup) cannot
    // turn it off under the new one.
    this.editingHolds_ = 0
    this.configure(options)
  }

  /**
   * Turn editing on for every model session this host holds, until the
   * returned function is called: the page's `?feature=edit`, which
   * Components/Edit/EditSession.jsx holds while the flag is on. Each
   * session then makes, installs and replays its own model's edit context
   * (`ModelSession#editing`, session/edit/modelEditing.js); turned off, each
   * takes its context out and keeps its log.
   *
   * @return {Function} turns it off again; once
   */
  enableEditing() {
    this.editingHolds_++
    this.refreshEditing_()
    let isHeld = true
    return () => {
      if (isHeld) {
        isHeld = false
        this.editingHolds_--
        this.refreshEditing_()
      }
    }
  }

  /** @return {boolean} whether editing is on (`enableEditing`) */
  isEditingOn() {
    return this.editingHolds_ > 0
  }

  /** @private */
  refreshEditing_() {
    for (const session of this.held.values()) {
      session.editing.refresh()
    }
  }

  /**
   * Run `fn` once the session on screen is not loading (none, or its load
   * ended either way) and then the page is idle: when a background session
   * may rest without its dispose landing on the shown model's load
   * (`ModelSession#scheduleRest_`).
   *
   * Asked again once idle: a session that may rest already when it is left
   * asks from inside `leave`, where no session is active yet, so the next
   * model's load begins after the first ask; without the second, the rest
   * ran under that load (and, in slice 4, before the scene count could make
   * it dormant).
   *
   * @param {Function} fn
   * @private
   */
  whenForegroundSettled_(fn) {
    const isSettled = () => this.active === null || this.active.loadState !== LoadState.LOADING
    const onIdle = () => (isSettled() ? fn() : this.whenForegroundSettled_(fn))
    if (isSettled()) {
      this.whenIdle(onIdle)
      return
    }
    const listener = () => {
      if (isSettled()) {
        this.listeners.delete(listener)
        this.whenIdle(onIdle)
      }
    }
    this.listeners.add(listener)
  }

  /**
   * Set what the host is given from above. Only the fields named change.
   *
   * @param {object} options
   * @param {Function} [options.onForget] `({isSwitch}) => void`: forget the
   *   per-model state of the model left that the projection does not hold (the
   *   view's element lookup, its selection, the search index), as a page load
   *   would start it. `isSwitch` is true when the active session changes, false
   *   when the active session's run was given up mid-load and is restarted.
   *   At a switch `left` is the session left, or null on the first open: the
   *   store shows the new session by then (the projection's bind), so what
   *   the left model had up is read off its state. CadView's
   *   `forgetLoadedModel`, through `bindView`.
   * @param {Function} [options.makeReport] `(options) => LoadReporter`, how a
   *   run makes its reporter (LoadJob#beginReport), injected so this layer
   *   imports no Sentry SDK
   * @param {object} [options.engineHost] the page's engine host, where a run's
   *   engine port acquires (LoadJob#enginePort)
   * @param {Function} [options.load] the loader's `load(source, ctx)`
   *   (loader/Loader.js), for `ModelSession#load`
   * @param {object} [options.env] the page's load environment
   *   (loader/loadContext.js#LoadEnv): the recents ledger
   * @param {object} [options.projection] `{bind(session), unbind(), write(partial)}`:
   *   shows the active session in the store (store/modelProjection.js), and
   *   writes through it while a session is active (ModelSession#writeState)
   * @param {Function} [options.reportEvent] `(event, fields) => void`: counts
   *   an expected, self-healing session event (`session_dormant`,
   *   `engine_rehydrated`, `engine_rehydrate_unavailable`), closed fields
   *   only (app/sessionEvent.js). Injected: this layer reaches no reporting
   *   module
   * @param {Function} [options.captureRehydrateFailure] `(error, {kind,
   *   source}) => void`: a failed rehydrate, to Sentry
   *   (app/reportRehydrateFailure.js)
   * @param {object} [options.display] the viewer-layer code a session's
   *   display drives (viewer/display/displayMachinery.js;
   *   `ModelSession#display`). Injected: this layer may not import the
   *   viewer. None, no session keeps a display (headless)
   * @param {Function} [options.editContextFor] `(model, rootElement) =>
   *   context|null`: how a session's editing makes its model's edit context
   *   (session/edit/editContext.js; `ModelSession#editing`). Injected: the
   *   batched backend reaches Sentry's React SDK. None, nothing is editable
   * @return {ModelSessionHost} this
   */
  configure({
    onForget, makeReport, engineHost, load, env, projection, reportEvent, captureRehydrateFailure, editContextFor,
    display,
  } = {}) {
    const given = {
      onForget, makeReport, engineHost, load, env, projection, reportEvent, captureRehydrateFailure, editContextFor,
      display,
    }
    const isNewDisplay = display !== undefined && display !== this.display
    for (const [key, value] of Object.entries(given)) {
      if (value !== undefined) {
        this[key] = value
      }
    }
    // Only on a change: the view configures the host at every render.
    if (isNewDisplay) {
      this.refreshDisplays_()
    }
    return this
  }

  /**
   * Hand the sessions' displays the page's viewer, until the returned
   * function is called (#2613): the viewer the session on screen ranks its
   * residency from, drives its motion residency on and draws its grid in, and
   * the grid's colour, the theme's. Held by
   * Components/Residency/useModelDisplaySession.js, which hands the next one
   * over as the viewer or the theme changes.
   *
   * @param {object} view `{viewer, gridColor}`
   * @return {Function} takes it back; once, and only if still this one
   */
  attachDisplayView(view) {
    this.displayView = view
    this.refreshDisplays_()
    return () => {
      if (this.displayView === view) {
        this.displayView = null
        this.refreshDisplays_()
      }
    }
  }

  /**
   * Tell every held session's display to look again: which session is on
   * screen, the view or the injected code changed.
   *
   * @private
   */
  refreshDisplays_() {
    for (const session of this.held.values()) {
      session.display.refresh()
    }
  }

  /**
   * Bind a view: its `onForget` is the one called from now on. A view binding
   * after another (a remount) takes the host over; the left view's
   * `leaveIfBound` then does nothing.
   *
   * @param {Function} onForget see `configure`
   * @return {object} the binding's token, for `leaveIfBound`
   */
  bindView(onForget) {
    const token = {}
    this.view = token
    this.onForget = onForget
    return token
  }

  /**
   * A view is going away (CadView unmounting): leave the active session if no
   * view has bound since, so a load left running never streams into a viewer
   * the next view disposed (found by step F's burn-in on #2247).
   *
   * @param {object} token what `bindView` gave the view
   */
  leaveIfBound(token) {
    if (this.view === token) {
      this.view = null
      this.leave(this.active)
    }
  }

  /**
   * The session for `modelKey`, made active. The active session itself when
   * it is that model's and was opened under the view bound now (a theme or
   * view-settings rebuild, an auth re-run, a selection's element segments in
   * the path), which keeps the path it was opened with. Otherwise the active
   * session is left (closed, or kept in the background: `leave`), and:
   *
   * - a session of `modelKey` kept in the background is made active again,
   *   as it is: the view shows its scene and state without a load
   *   (`isResumePending`; CadView's resume). Under any view: a kept session
   *   has no run in flight to stream into a view that went;
   * - else a new one, after the scene count has made room for it
   *   (`holdSceneCount_`). A kept session of the model that cannot be shown
   *   again (its engine was evicted) is closed first, and the new one says
   *   why (`restartReason`).
   *
   * Either is bound in the store and the view's per-model state forgotten
   * before anything renders the left model's state under it.
   *
   * @param {string} modelKey routes/modelIdentity.ts's key (layering.md §4.5a)
   * @param {object} [options]
   * @param {string|null} [options.path] the in-app route opened, recorded on a
   *   new session (`ModelSession#path`)
   * @return {ModelSession}
   */
  open(modelKey, {path = null} = {}) {
    const left = this.active
    // A session marked to close (`closeRemoved`) is never taken over by an
    // open of its own model: the drawer removed it while it was on screen,
    // and the model it lands on is the same one when that is the home model
    // (Codex on #2456, round 2), so the open closes it and builds a new one.
    if (left !== null && left.modelKey === modelKey && left.view === this.view && !left.isClosedAtLeave) {
      return left
    }
    // The active session's own model under a view bound since (a remount
    // across route families) is closed, never kept: a view bound since never
    // takes it over, even for the same key, since its run would drop the
    // scene while the store still showed the model, so the UI read freed
    // batches until the run wrote the next one. The remounted view's first
    // open is of the store's model key, before the route's own lands, so
    // this is the common case, not a corner (found on #2442 by the signed-in
    // Drive E2E). Before slice 3a each view had its own host, which made a
    // new session here too.
    this.leave(left, {mayKeep: left?.modelKey !== modelKey})
    const kept = this.heldOf_(modelKey)
    const returnKind = kept === null ? null : returnKindOf(kept)
    if (returnKind !== null) {
      if (returnKind === ReturnKind.RELOAD) {
        // Its run, or its engine and scene, went in the background; the run
        // the view begins reads the model again into the same session, its
        // state kept. From the artifact after a rest or dormancy; from the
        // source (its sidecar, where its parse wrote one) after a load was
        // paused or (3b) evicted, which says why once (`takeRestartReason`).
        const isRestart = kept.loadState === LoadState.EVICTED || kept.loadState === LoadState.PAUSED ||
          isLoadEvictedUntold(kept)
        kept.restartReason = isRestart ? kept.evictionReason_() : null
        kept.evictedFor = null
      } else if (returnKind === ReturnKind.RESUME && kept.evictionReason_() !== null) {
        // Shown as it is over an evicted engine (slice 4): its reads
        // rehydrate one, even in the window before `onEvict` is told.
        kept.swapEvictedReads_()
      }
      kept.view = this.view
      kept.pendingReturn = returnKind
      if (returnKind === ReturnKind.RELOAD) {
        // It builds a scene again.
        this.holdSceneCount_(kept)
      }
      this.activate_(kept)
      this.onForget?.({isSwitch: true, left, isReturn: true})
      return kept
    }
    const restartReason = kept?.evictionReason_() ?? null
    kept?.close()
    const session = new ModelSession(this, modelKey, {path})
    session.view = this.view
    session.restartReason = restartReason
    this.held.set(session.id, session)
    this.holdSceneCount_(session)
    this.activate_(session)
    this.onForget?.({isSwitch: true, left})
    return session
  }

  /**
   * Make `session` the active one: the store shows it, and its leases are
   * told they are on screen.
   *
   * @param {ModelSession} session
   * @private
   */
  activate_(session) {
    this.active = session
    session.lastForegroundAt = this.now()
    // A count, not the clock: two activations in one millisecond must still
    // say which came last (`isKeptForSwap`).
    session.foregroundOrder = ++this.foregroundCount_
    session.syncLeases_()
    this.projection?.bind(session)
    // A scene waiting to be installed and replayed waits for this
    // (session/edit/modelEditing.js): its state may not change at the bind.
    session.editing.refresh()
    // On screen now: its display builds what it took out at its leave.
    this.refreshDisplays_()
    // A third model on screen: the one that was kept for a swap back
    // (`isKeptForSwap`) is not the previous model any more, so it may rest
    // now. The rest still waits for this model's load (`scheduleRest_`).
    for (const held of this.held.values()) {
      if (held !== session) {
        held.scheduleRest_()
      }
    }
    this.notify_()
  }

  /**
   * Whether `session` is the model the user was on just before the one on
   * screen: the held background session brought to the front most recently.
   * It does not rest (`ModelSession#scheduleRest_`), so comparing two models
   * back and forth is a resume each way rather than a GLB cache-hit reload
   * (Share#2451: ~3.8 s on PSB). Only resting waits on this. The engine
   * host's budget may still take its engine, which keeps the scene
   * (`onEngineEvicted_`), and the scene count still bounds the scenes kept
   * (`holdSceneCount_`), so it costs no memory the two limits don't
   * already allow. `disableSwapKeep` turns it off (utils/backgroundSessionsMode.js).
   *
   * @param {ModelSession} session
   * @return {boolean}
   */
  isKeptForSwap(session) {
    if (!isSwapKeepOn() || session === this.active || session.isClosed || !this.held.has(session.id)) {
      return false
    }
    for (const other of this.held.values()) {
      if (other !== session && other !== this.active && !other.isClosed &&
        other.foregroundOrder > session.foregroundOrder) {
        return false
      }
    }
    return session.foregroundOrder > 0
  }

  /**
   * The scene count (layering.md §4.5, "The scene count is the session
   * host's"), before the new session's load acquires: while the sessions
   * holding or building a scene, `incoming` with them, are more than
   * `limits().maxScenes`, make the background one that loses least dormant
   * (slice 4, `ModelSession#goDormant_`: its scene and engines dropped, its
   * state kept). Going first is what makes room for the engine host's own
   * admission, so it chooses no second owner while the two limits are equal.
   * A mesh session holds no lease, so only this bounds it. This is the only
   * place a scene is dropped for the count: an engine eviction never drops
   * one (`onEngineEvicted_`).
   *
   * With `disableSessionEviction` the step is slice 3b's close, and a
   * session waiting to rest rests instead, so its state is kept where the
   * close would drop it.
   *
   * @param {ModelSession} incoming
   * @private
   */
  holdSceneCount_(incoming) {
    const maxScenes = this.engineHost?.limits?.().maxScenes ?? 1
    const isDormancyOn = isSessionEvictionOn()
    for (;;) {
      // A session at rest or evicted holds no scene (slice 3b-ii).
      const sessions = [...this.held.values()].filter((session) => session === incoming || hasSceneOrRun(session))
      if (sessions.length <= maxScenes) {
        return
      }
      // Under the kill switch, over the count, a session waiting to rest
      // (`scheduleRest_` defers it while the model on screen loads) rests now
      // rather than being closed: its state is kept, where the close below
      // would drop it. Only when over: under the count its rest waits, and
      // does not land on the start of `incoming`'s load (3b-ii). With
      // dormancy on, the drop below keeps the state too, so the victim is
      // chosen by tier alone.
      const waiting = isDormancyOn ? undefined :
        sessions.find((session) => session !== incoming && session.mayRest_())
      if (waiting !== undefined) {
        waiting.rest_()
        continue
      }
      let victim = null
      for (const session of sessions) {
        if (session === incoming || session === this.active) {
          continue
        }
        if (victim === null || sceneTier(session) < sceneTier(victim) ||
          (sceneTier(session) === sceneTier(victim) && session.lastForegroundAt < victim.lastForegroundAt)) {
          victim = session
        }
      }
      if (victim === null) {
        return
      }
      if (isDormancyOn) {
        victim.goDormant_()
      } else {
        victim.close()
      }
    }
  }

  /**
   * @param {string} modelKey
   * @return {ModelSession|null} the held session of `modelKey`
   * @private
   */
  heldOf_(modelKey) {
    for (const session of this.held.values()) {
      if (session.modelKey === modelKey) {
        return session
      }
    }
    return null
  }

  /**
   * Leave `session`: kept in the background when the engine host allows it
   * (EngineHost#mayKeepInBackground: `?feature=workspace`, no rollback, no
   * engine collected rather than terminated) and the session is ready with
   * its engine; else closed, as at cap 1. A session still loading is closed:
   * finishing in the background is slice 3b-ii's (decision 12). If it is the
   * active one, the store stops showing it (the projection's unbind), after
   * the binder's detach at `closing`, so that reads the model it detaches.
   *
   * @param {ModelSession|null} session
   * @param {object} [options]
   * @param {boolean} [options.mayKeep] false to close it whatever the cap
   */
  leave(session, {mayKeep = true} = {}) {
    if (session === null || session === undefined) {
      return
    }
    // Ready with its engine (slice 3b-i), or still loading with its run
    // current (3b-ii: it finishes its load and its GLB write, then rests).
    const isKept = mayKeep && !session.isClosed && !session.isClosedAtLeave &&
      (session.isResumable() || session.isRejoinable()) &&
      this.engineHost?.mayKeepInBackground?.(session.id) === true
    if (isKept) {
      session.leaveView_()
    } else {
      session.close()
    }
    if (this.active === session) {
      this.active = null
      session.syncLeases_()
      this.projection?.unbind()
    }
    // Off screen: its display takes its controller and driver out.
    session.display.refresh()
    session.settleLeftView_()
    // Its rest waits for this: a session is in the background only once it
    // is not the active one.
    session.scheduleRest_()
    this.notify_()
  }

  /**
   * The drawer's list (layering.md §4.5, "The drawer's surface"): every
   * session the host holds, in the order opened. Plain data. `stage` is
   * decision 12's: loading → caching → cached (at rest) → evicted, and
   * ready or failed.
   *
   * @return {Array<{modelKey: string, path: (string|null), loadState: string, stage: string, isActive: boolean}>}
   */
  sessions() {
    return [...this.held.values()].map((session) => ({
      modelKey: session.modelKey,
      path: session.path,
      loadState: session.loadState,
      stage: session.stage(),
      isActive: session.isActive(),
    }))
  }

  /**
   * The test build's view of the sessions (BaseRoutes.jsx,
   * `window.__bldrsModelSessions`): `sessions()` with what the eviction
   * E2Es count.
   *
   * @return {Array<object>}
   */
  snapshot() {
    return [...this.held.values()].map((session) => ({
      id: session.id,
      modelKey: session.modelKey,
      path: session.path,
      loadState: session.loadState,
      stage: session.stage(),
      isActive: session.isActive(),
      hasScene: session.root.children.length > 0,
      leases: session.leases.size,
      evictedFor: session.evictedFor,
    }))
  }

  /**
   * Be told when the list changes: a session opened, made active, left or
   * closed, or its load state changed.
   *
   * @param {Function} listener `() => void`
   * @return {Function} unsubscribe
   */
  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** @private */
  notify_() {
    // What the subscribers are told is every session's stage as it is now
    // (ModelSession#noteStage_ compares against it).
    for (const session of this.held.values()) {
      session.lastStage_ = session.stage()
    }
    for (const listener of [...this.listeners]) {
      try {
        listener()
      } catch (e) {
        console.warn('ModelSessionHost: a subscriber failed:', e)
      }
    }
  }

  /**
   * A session closed (ModelSession#close): no longer held.
   *
   * @param {ModelSession} session
   * @private
   */
  sessionClosed_(session) {
    if (this.held.delete(session.id)) {
      this.notify_()
    }
  }

  /**
   * Close the session of `modelKey`, kept or active, by the drawer.
   *
   * @param {string} modelKey
   * @return {boolean} whether there was one
   */
  close(modelKey) {
    const session = this.heldOf_(modelKey)
    if (session === null) {
      return false
    }
    if (session === this.active) {
      this.leave(session, {mayKeep: false})
    } else {
      session.close()
    }
    return true
  }

  /**
   * Close the session of `modelKey`: the drawer removed the last entry that
   * held that model (#2455; owner's decision (a), 2026-12-04,
   * design/reqs/workspace.md). A closed session is no longer held, so the
   * model's next open is a new session with no kept view state, a GLB cache
   * hit at the defaults, or at its link's own terms (the precedence link >
   * kept > defaults, with nothing kept). The close leaves the OPFS artifact
   * where it is.
   *
   * By key, not by the path the session was opened at: two paths can open
   * one model (a Drive file by id and by URL), and the host keeps one session
   * for it. The drawer derives the key from its entries' paths
   * (routes/modelKeyOfPath.ts).
   *
   * One in the background is closed now. The active one is not closed under
   * the view, which would leave the route naming a model the view no longer
   * shows: it is closed, never kept, when it is left (`isClosedAtLeave`,
   * read by `leave`), which the caller's navigation away does.
   *
   * @param {string} modelKey
   * @return {boolean} whether it is the active session, so the caller must
   *   navigate away for it to close
   */
  closeRemoved(modelKey) {
    const session = this.heldOf_(modelKey)
    if (session === null) {
      return false
    }
    if (session === this.active) {
      session.isClosedAtLeave = true
      return true
    }
    session.close()
    return false
  }

  /**
   * Make the session of `modelKey` active without a new load, if the host
   * holds one: `open` with the path it was opened with. The view shows a kept
   * session as it is (CadView's resume); a drawer navigates to its `path`,
   * whose route's open lands here.
   *
   * @param {string} modelKey
   * @return {ModelSession|null}
   */
  foreground(modelKey) {
    const session = this.heldOf_(modelKey)
    return session === null ? null : this.open(modelKey, {path: session.path})
  }

  /**
   * Forget the active model's state (see `configure`'s `onForget`).
   *
   * @param {object} options
   * @param {boolean} options.isSwitch
   */
  forget({isSwitch}) {
    this.onForget?.({isSwitch})
  }

  /**
   * Leave the active session: the view is going away without another bound.
   * `leave(active)`.
   */
  closeActive() {
    this.leave(this.active)
  }
}


let pageSessionHost = null


/**
 * The page's model session host, made on first use (layering.md §4.5, "The
 * session host is the page's, not CadView's"). The view configures it
 * (Containers/useModelSessionHost.js); a headless caller configures its own
 * loader and engine host.
 *
 * @return {ModelSessionHost}
 */
export function getModelSessionHost() {
  if (pageSessionHost === null) {
    pageSessionHost = new ModelSessionHost()
  }
  return pageSessionHost
}


/**
 * Forget the page's host, for tests: the next `getModelSessionHost` makes a
 * new one. The sessions it held are left as they are.
 */
export function resetModelSessionHostForTest() {
  pageSessionHost = null
}


/**
 * The host's default `whenIdle`: `requestIdleCallback`, bounded so a busy
 * page still rests its background sessions, or a macrotask where there is
 * none (Safari before 18, jsdom).
 *
 * @param {Function} fn
 */
function whenPageIdle(fn) {
  if (typeof globalThis.requestIdleCallback === 'function') {
    globalThis.requestIdleCallback(() => fn(), {timeout: REST_IDLE_TIMEOUT_MS})
    return
  }
  setTimeout(fn, 0)
}
