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
// (Phase 1a). Slice 3b keeps left sessions in the background under
// `?feature=workspace`.
//
// Naming: not the workspace's "session" (a conversation over models,
// design/new/workspace-sessions.md §2) and not `WorkerEngine` (one model's
// engine worker, engine/WorkerEngine.js). A model session holds leases on
// engines, usually zero (a mesh format, a GLB cache hit) or one (an IFC or a
// STEP), and more for a `.bld` assembly, whose objects each parse in their
// own; the engine host owns the engines themselves.
import {LoadAbortedError, isAborted} from '../utils/loadAbort'
import {createModelRoot} from '../model/loadEvents'
import {disposeModelRoot} from '../model/disposeRoot'
import {makeLoadContext} from '../loader/loadContext'
import {appliedOps} from './edit/editLog'
import {ModelState} from './modelState'
import {modelLoadingState} from './modelStateFields'


/**
 * `ModelSession#loadState`, the shape engine-worker.md §5.2's `EngineHost`
 * reads for its LRU tiers.
 */
export const LoadState = Object.freeze({
  LOADING: 'loading',
  READY: 'ready',
  FAILED: 'failed',
  CLOSED: 'closed',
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
   * per-model (`isPropertiesEnabled`, an alert) are the view's and go to it
   * as well (ModelSession#writeState).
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
      this.port = session.host.engineHost.portFor({
        owner: session.id,
        modelKey: session.modelKey,
        onLease: (lease) => session.recordLease(lease, this),
      })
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
    // Foreground: the view shows the active session's run, and only it
    // exists until background sessions (slice 3b). A host given no
    // `makeReport` (a headless caller) reports nothing.
    const makeReport = this.session.host.makeReport
    this.report = makeReport ? makeReport({fileInfo, onStall, sink: this, isForeground: true}) : null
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
    /** @type {LoadJob|null} the run that may write; replaced per run */
    this.job = null
    this.isClosed = false
    this.loadState = LoadState.LOADING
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
  }

  /** @return {boolean} whether the view is bound to this session */
  isActive() {
    return !this.isClosed && this.host.active === this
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
    // The previous run's engines go before this one acquires: a theme change
    // and the authed retry run again in the same session, and the viewer that
    // used to free the old run's engine at its dispose holds none any more
    // (layering.md §4.2, "A new run supersedes the last one's engine").
    this.releaseLeases()
    // Likewise its scene content: the new run starts from an empty root
    // rather than drawing the last one's model again beside its own (a theme
    // change rebuilds the viewer, then runs again here; the authed retry runs
    // again into the same viewer).
    this.dropScene()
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
   * scene goes: at close, and when a new run starts over its root. For the
   * binder, which detaches the root there, before the session frees it.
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
   * start, and when the view gives up its viewer with no run to follow (no
   * WebGL). Slice 4 grows this into layering.md §4.6's `dropScene()` (the
   * leases released too), for `reload` and the scene tier.
   */
  dropScene() {
    this.emitClosing_()
    disposeModelRoot(this.root)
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
    for (const closer of this.closers) {
      try {
        closer()
      } catch (e) {
        console.warn('ModelSession#close: a closer failed:', e)
      }
    }
    this.closers = []
    // A worker is terminated; a main-thread engine closes its model and
    // drops its Conway object, which lets its heap be collected once nothing
    // else holds the model.
    this.releaseLeases()
    // The root's content, last: at a switch this runs before the viewer it
    // was shown in is disposed (CadView's [modelPath] effect closes, then
    // rebuilds), and that viewer frees only its own things (layering.md §4.9).
    disposeModelRoot(this.root)
  }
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
    /** @type {ModelSession|null} the session the view is bound to */
    this.active = null
    // The view bound last (`bindView`): a remount binds the next view before
    // the left view's unmount has run, which must then leave nothing.
    this.view = null
    this.configure(options)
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
   * @return {ModelSessionHost} this
   */
  configure({onForget, makeReport, engineHost, load, env, projection} = {}) {
    const given = {onForget, makeReport, engineHost, load, env, projection}
    for (const [key, value] of Object.entries(given)) {
      if (value !== undefined) {
        this[key] = value
      }
    }
    return this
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
   * the path), which keeps the path it was opened with. Otherwise the active session is left (at cap 1, closed), the
   * new one bound in the store, and the view's per-model state forgotten,
   * before anything renders the left model's state under the new one.
   *
   * @param {string} modelKey routes/modelIdentity.ts's key (layering.md §4.5a)
   * @param {object} [options]
   * @param {string|null} [options.path] the in-app route opened, recorded on a
   *   new session (`ModelSession#path`)
   * @return {ModelSession}
   */
  open(modelKey, {path = null} = {}) {
    if (this.active !== null && this.active.modelKey === modelKey && this.active.view === this.view) {
      return this.active
    }
    const left = this.active
    this.leave(left)
    const session = new ModelSession(this, modelKey, {path})
    // The view it was opened under. A view bound since (a remount across
    // route families) never takes it over, even for the same key: its run
    // would drop the scene while the store still showed the model, so the UI
    // read freed batches until the run wrote the next one. A new session is
    // bound, and its empty state shown, first. The remounted view's first
    // open is of the store's model key, before the route's own lands, so
    // this is the common case, not a corner (found on #2442 by the signed-in
    // Drive E2E). Before slice 3a each view had its own host, which made a
    // new session here too; this keeps that until a session can outlive its
    // view (slice 3b).
    session.view = this.view
    this.active = session
    this.projection?.bind(session)
    this.onForget?.({isSwitch: true, left})
    return session
  }

  /**
   * Leave `session`: at cap 1, close it. If it is the active one, the store
   * stops showing it (the projection's unbind), after the close, so the
   * binder's detach at `closing` reads the model it detaches, as before the
   * projection.
   *
   * @param {ModelSession|null} session
   */
  leave(session) {
    if (session === null || session === undefined) {
      return
    }
    session.close()
    if (this.active === session) {
      this.active = null
      this.projection?.unbind()
    }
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
