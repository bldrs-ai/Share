// Per-model sessions (open-205 #2011 Phase 1b step 1, #2019;
// design/new/in-app-model-switch.md §4.9).
//
// A model session is the unit that owns one open model: its load job (the
// run's abort controller and the store writes it may make), the engine
// LEASES its loads acquired (engine/EngineHost.js, design/tracks/open-t200/
// layering.md §4.2), and its scene root, whose content it frees (slice 2b;
// the window handlers bound while the root is shown are the binder's,
// Containers/rootBinding.js, since the same slice). The view binds to
// the ACTIVE session, a pointer on the host; only a load job of the active
// session, and only the session's current job, writes the model's state.
// That is what makes a load the user has left harmless whatever it does
// next: its writes are dropped where they are made, not by a check at each
// call site in CadView (decision 4 on #2011: retire Phase 0's guards rather
// than add more).
//
// Step 1 holds ONE session: opening another closes the active one, which is
// the in-app switch's close (Phase 1a). Step 2 (#2031, `EngineHost`) keeps
// left sessions alive under `?feature=workspace` and rebinds the view to
// one on a return; the shape is meant to take that without a rewrite: the
// host's `active` stays a pointer, a background session's job simply is not
// current, and a session's state goes with it when it is closed.
//
// Naming: not the workspace's "session" (a conversation over models,
// design/new/workspace-sessions.md §2) and not `WorkerEngine` (one model's
// engine worker, engine/WorkerEngine.js). A model session holds leases on
// engines, usually zero (a mesh format, a GLB cache hit) or one (an IFC or a
// STEP), and more for a `.bld` assembly, whose objects each parse in their
// own; the engine host owns the engines themselves.
import {LoadAbortedError, isAborted} from '../utils/loadAbort'
import {modelLoadingState} from '../store/IFCSlice'
import useStore from '../store/useStore'
import {createModelRoot} from '../model/loadEvents'
import {disposeModelRoot} from '../model/disposeRoot'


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

// The load job whose loading UI is up: the overlay (`isModelLoading`) and
// the snackbar's "Loading …" line. Page-wide, not per host, because the UI
// is: an in-app open across route families remounts CadView, and each
// CadView has its own host and its own load queue, so the left view's load
// can still be unwinding after the next view's has begun (a mesh parse
// can't be stopped; codex on #2247). Only the owner takes the UI down, so
// that unwind can't clear the next load's; and a load given up with no
// other load after it still takes its own down, so nothing is left stuck.
// LoadJob#showLoading claims it.
let loadingUiOwner = null

// The host of the view that opened a session last: the view on the page now.
// A remount opens the next view's session before the left view's unmount
// close has run (useModelSessionHost closes a microtask later, for
// StrictMode), and in that window both views' sessions were each their own
// host's active one (codex on #2247). The left one stops being current the
// moment the next view opens its own.
let pageHost = null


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
   * Whether this run may write the model's state: its session is the active
   * one, it is that session's current run, and it was not given up.
   *
   * @return {boolean}
   */
  isCurrent() {
    return this.session.isActive() && this.session.job === this && !isAborted(this.signal)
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
   * Write `partial` into the store if this run is current; else drop it.
   *
   * @param {object} partial
   * @return {boolean} whether it was written
   */
  set(partial) {
    if (!this.isCurrent()) {
      return false
    }
    useStore.setState(partial)
    return true
  }

  /**
   * Read one store field: the state writer's other half (layering.md §4.3),
   * for the reporter's sink.
   *
   * @param {string} key
   * @return {*}
   */
  get(key) {
    return useStore.getState()[key]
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
    // exists until background sessions (slice 3b).
    this.report = this.session.host.makeReport({fileInfo, onStall, sink: this, isForeground: true})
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
    if (this.isCurrent()) {
      this.isComplete = true
      this.session.loadState = LoadState.READY
    }
  }

  /** The run failed, as the user sees it (its alert is up). */
  markFailed() {
    if (this.isCurrent()) {
      this.session.loadState = LoadState.FAILED
    }
  }

  /**
   * Put the loading UI up for this run, and own it (see `loadingUiOwner`).
   * Only while the run is current: a run the user has left never claims it.
   *
   * @param {string} [snackMessage] the snackbar's line; left as it is if absent
   */
  showLoading(snackMessage = undefined) {
    if (!this.isCurrent()) {
      return
    }
    loadingUiOwner = this
    useStore.setState({
      ...modelLoadingState(true),
      ...(snackMessage === undefined ? {} : {snackMessage}),
    })
  }

  /**
   * Replace the snackbar's loading line (the stall watchdog's "still
   * working"), if this run's loading UI is up.
   *
   * @param {string} snackMessage
   */
  updateLoadingMessage(snackMessage) {
    if (loadingUiOwner === this) {
      useStore.setState({snackMessage})
    }
  }

  /**
   * Take the overlay down but keep the run's snackbar line and ownership:
   * an attempt ended, and an authed retry may put it up again.
   */
  hideLoading() {
    if (loadingUiOwner === this) {
      useStore.setState(modelLoadingState(false))
    }
  }

  /**
   * The run is over, however it ended: take its loading UI down, if it is
   * still the one up. Whether or not the run is current, so a run given up
   * with no load after it leaves nothing stuck.
   */
  endLoading() {
    if (loadingUiOwner === this) {
      loadingUiOwner = null
      useStore.setState({...modelLoadingState(false), snackMessage: null})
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
   */
  constructor(host, modelKey) {
    this.id = ++lastSessionId
    this.host = host
    this.modelKey = modelKey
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
    return !this.isClosed && this.host.active === this && pageHost === this.host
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
 * The sessions one view (CadView) can bind to, and which one it is bound to.
 * Step 1: at most one is open, the active one.
 */
export class ModelSessionHost {
  /**
   * @param {object} options
   * @param {Function} options.onForget `({isSwitch}) => void`: forget the
   *   per-model state of the model left, in the store and in the view, as a
   *   page load would start it. `isSwitch` is true when the active session
   *   changes (the view is about to show another model, or its first), false
   *   when the active session's run was given up mid-load and is restarted.
   *   CadView's `forgetLoadedModel`.
   * @param {Function} options.makeReport `(options) => LoadReporter`, how a
   *   run makes its reporter (LoadJob#beginReport):
   *   `new loader/loadProgress.js#LoadReporter(options)`, passed in by the
   *   view (useModelSessionHost.js) so this layer imports no Sentry SDK
   * @param {object} options.engineHost the page's engine host
   *   (engine/EngineHost.js#getEngineHost), injected like `makeReport`: a run's
   *   engine port acquires from it (LoadJob#enginePort)
   */
  constructor({onForget, makeReport, engineHost}) {
    this.onForget = onForget
    this.makeReport = makeReport
    this.engineHost = engineHost
    /** @type {ModelSession|null} the session the view is bound to */
    this.active = null
  }

  /**
   * The session for `modelKey`, made active. The active session itself when
   * it is that model's (a theme or view-settings rebuild, an auth re-run).
   * Otherwise the active session is closed (step 1: a switch is a close) and
   * the per-model state forgotten before the new session becomes active, so
   * nothing renders the left model's state after the switch begins.
   *
   * @param {string} modelKey
   * @return {ModelSession}
   */
  open(modelKey) {
    pageHost = this
    if (this.active !== null && this.active.modelKey === modelKey) {
      return this.active
    }
    this.active?.close()
    const session = new ModelSession(this, modelKey)
    this.active = session
    this.onForget({isSwitch: true})
    return session
  }

  /**
   * Forget the active model's state (see the constructor's `onForget`).
   *
   * @param {object} options
   * @param {boolean} options.isSwitch
   */
  forget({isSwitch}) {
    this.onForget({isSwitch})
  }

  /**
   * Close the active session without forgetting its state: the view is
   * going away (CadView unmounting), and the store's per-model state is the
   * next view's to forget when it opens its own.
   */
  closeActive() {
    this.active?.close()
    this.active = null
  }
}
