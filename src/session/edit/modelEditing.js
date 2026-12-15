import {makeEditLogActions} from './editLogActions'
import {isRestoreWaiting, isRestored, restoreSavedEdits, saveEditLog} from './editPersistence'


/**
 * One model's editing, owned by its `ModelSession` (#2624; create-300's
 * per-model lifecycle, design/new/model-edit.md §6d, §6f): the edit context
 * made and installed when the model is ready, its saved edits replayed once
 * per built scene, and the log saved at every change. With no React and no
 * store: it reads and writes the session's own state (`ModelSession#state`,
 * `#writeState`), and the store shows it while the session is bound
 * (store/modelProjection.js), so the menu, the keys and the assistant's edit
 * tools find the context there, in either shell.
 *
 * It replaced `Components/Edit/useModelEditSession.js`'s effect, which made
 * and installed the context from React for whatever model the store showed
 * (#2607), and before that the old shell's Edit button (#2606). DESIGN.md
 * §"Controllers are not components" is the rule; this is its first model-
 * owned move, and the shape the others under #2610 follow:
 *
 * - **The truth is the session's state.** The fields are already declared
 *   per model (`modelStateFields.js#editModelState`); this is the only
 *   writer of `editContext` while editing is on.
 * - **The lifecycle is derived from that state.** `sync_` computes what
 *   should be installed from `model`, `rootElement`, `isModelReady`,
 *   `isCacheWriteInFlight` and `isTempIsolationModeOn`, and makes it so.
 *   There is no "on load" or "on resume" hook to call: a load, a return to a
 *   kept model and a drop of the scene are all just state changes, so the
 *   three paths cannot drift.
 * - **Deferred to a microtask.** It listens to the state, but acts after
 *   the write that woke it has finished. Writing from inside a state
 *   listener would nest a write inside the projection's write-through, and
 *   the outer write's own notification would then put its older values
 *   over the nested one's in the store (a log saved and marked clean, then
 *   shown dirty again). The hook it replaced ran after a render, later.
 * - **What is page-wide comes in from above.** Whether editing is on at all
 *   (`?feature=edit`) is the page's: the host's `enableEditing`, which a
 *   connector (Components/Edit/EditSession.jsx) holds while the flag is on.
 *   How a context is made (editContext.js#editContextFor) is handed to the
 *   host by the view, as the loader and the reporter are, because it
 *   reaches Sentry's React SDK.
 *   What follows the viewer (the isolator's element list,
 *   editActions.js#followElementChanges) stays with that connector: the
 *   viewer is the page's, not the session's.
 *
 * **Ready** is the view's `isModelReady`, which a load and a return raise
 * once the model is on screen (CadView's run, `resumeSession`), so a model
 * is installed only once the user can see it, as before. A return lowers it
 * and raises it again over the same model: the same context, so the log and
 * its undo are kept (editLogActions.js, "Which backend the log belongs
 * to"). A drop of the scene (rest, dormancy, `reload`) clears `model`: the
 * context comes out, and the next run builds a new scene, a new backend, a
 * new log, with the saved edits replayed over it.
 *
 * **Only while shown.** A new scene is installed and replayed only while the
 * session is the active one (`sync_`); a scene already restored keeps its
 * context in the background, and a return replays what waited.
 *
 * **Isolation turns editing off.** While `isTempIsolationModeOn` the context
 * goes in only for the replay and straight back out, so a link that opens a
 * model isolated still shows it as the user left it, not its source with a
 * deleted wall back in place. The log is kept for when the isolation ends.
 */
export class ModelEditing {
  /**
   * @param {object} session the ModelSession: its `state`, `writeState`,
   *   `modelKey`, `isClosed`, and its host's `isEditingOn()`
   */
  constructor(session) {
    this.session = session
    const state = session.state
    // The log's actions over this session's state. While the session is
    // bound, `writeState` goes through the store's projection, so these and
    // the store's EditSlice write the same fields.
    this.edits = makeEditLogActions({
      get: () => state.all(),
      set: (partial) => session.writeState(partial),
    })
    this.io = {edits: this.edits, write: (partial) => session.writeState(partial)}
    // `{model, context}` this session installed last, or null: what its log
    // is saved against, and what it may take out again.
    this.scene_ = null
    // The log as the last flush saw it, so only a change is saved.
    this.lastLog_ = state.get('editLog')
    this.isFlushQueued_ = false
    this.unsubscribe_ = state.subscribe((changed) => {
      if (WATCHED.some((key) => key in changed)) {
        this.queueFlush_()
      }
    })
  }

  /** Look again, after the page turned editing on or off. */
  refresh() {
    this.queueFlush_()
  }

  /** Stop following the session's state: it closed. */
  stop() {
    this.unsubscribe_()
  }

  /** @private */
  queueFlush_() {
    if (this.isFlushQueued_) {
      return
    }
    this.isFlushQueued_ = true
    queueMicrotask(() => {
      this.isFlushQueued_ = false
      this.flush_()
    })
  }

  /**
   * Save what changed, then install what should be installed. Exposed for
   * the tests, which may also just await a microtask.
   *
   * @private
   */
  flush_() {
    this.save_()
    this.sync_()
    // What the sync's replay put in the log is saved already (the file it
    // came from), and marked clean: not a change to write back.
    this.lastLog_ = this.session.state.get('editLog')
  }

  /** @private */
  save_() {
    const state = this.session.state
    const log = state.get('editLog')
    if (log === this.lastLog_) {
      return
    }
    this.lastLog_ = log
    const scene = this.scene_
    if (scene === null || state.get('editLogBackend') !== scene.context.backend) {
      return
    }
    saveEditLog(state.all(), scene.model, this.io)
  }

  /**
   * Make the session's `editContext` what its state says it should be.
   *
   * @private
   */
  sync_() {
    const {session} = this
    const state = session.state
    const isOn = !session.isClosed && session.host?.isEditingOn?.() === true
    let context = isOn ? this.readyContext_() : null
    // A new scene is installed and replayed only while the session is the
    // one shown (coordinator on #2628): a replay that throws then always
    // reaches the user's alert (`alert` is the view's, not a per-model
    // field, and a background session's write of it is dropped), and a
    // session left during its cache write, which will rest once the write
    // ends, does not replay into a scene it is about to drop. Its return
    // makes it active (`ModelSessionHost#activate_` asks again) and the
    // replay runs then. A scene already restored stays as it is, in the
    // background too; and what is no longer wanted still comes out, so a
    // dropped scene's backend is not held until a return.
    if (context !== null && !isRestored(context) && !session.isActive()) {
      context = null
    }
    if (context !== null && !isRestored(context)) {
      // A new scene: in for the replay, whatever comes next. A backend that
      // failed before is refused, and has nothing to replay into.
      if (!this.edits.setEditContext(context).ok) {
        return
      }
      this.scene_ = {model: state.get('model'), context}
      restoreSavedEdits(context, session.modelKey ?? null, this.scene_.model, this.io)
    }
    const wanted = context !== null && state.get('isTempIsolationModeOn') !== true ? context : null
    const installed = state.get('editContext')
    if (installed === wanted) {
      return
    }
    // While editing is on this session is the only writer of its context,
    // so whatever is there that is not wanted comes out: the last scene's,
    // or one a switch under the in-app switch's kill switch carried over
    // (store/modelProjection.js, `inherit`). While it is off, only its own.
    if (wanted === null && !isOn && installed !== this.scene_?.context) {
      return
    }
    if (wanted !== null) {
      this.scene_ = {model: state.get('model'), context: wanted}
    }
    this.edits.setEditContext(wanted)
  }

  /**
   * @return {object|null} the context to install now: the shown model's, if
   *   it can be edited and is not waiting on its source's cache write
   * @private
   */
  readyContext_() {
    const state = this.session.state
    if (state.get('isModelReady') !== true) {
      return null
    }
    // One context per model, whatever tree it is asked with: the state's
    // tree follows the log once there are edits (editedTree.js, set by
    // CadView), and the context keeps the source's. Injected by the view
    // (`ModelSessionHost#configure`'s `editContextFor`, editContext.js):
    // the batched backend reaches Sentry's React SDK, which the session
    // layer's import graph must not (sessionImports.test.js). With none
    // (headless) nothing is editable.
    const context = this.session.host?.editContextFor?.(state.get('model'), state.get('rootElement')) ?? null
    if (context === null) {
      return null
    }
    // Not installed until its saved edits can be replayed, so the menu and
    // the keys cannot edit a model whose saved edits are still to come.
    return isRestoreWaiting(context, this.session.modelKey ?? null, state.get('isCacheWriteInFlight')) ?
      null : context
  }
}


// The fields the lifecycle is derived from, and the log, which is saved.
const WATCHED = ['model', 'rootElement', 'isModelReady', 'isCacheWriteInFlight', 'isTempIsolationModeOn',
  'editContext', 'editLog']
