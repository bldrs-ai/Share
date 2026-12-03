import {storeStatePort} from '../store/statePort'


/**
 * The binder (design/tracks/open-t200/layering.md §4.6, slice 2b): shows one
 * model session's root in one viewer, with the per-model state the viewer
 * reads (`storeStatePort` until slice 3a gives each session its own), and
 * takes it down again. The viewer takes a root and never sees the session;
 * the session never calls the viewer. This is the code that knows both.
 *
 * - **Bind** attaches the root (`ShareViewer#attach`) and listens for the
 *   session's `closing` (`ModelSession#onClosing`), which the session sends
 *   before it frees the root's content: at close, and when a new run starts
 *   over the root.
 * - **Window handlers** (`ondblclick`, `onkeydown`) are bound here while the
 *   root is shown, and removed with it, each only if nothing has replaced it
 *   meanwhile (the next view may have bound its own). They were the
 *   session's before 2b, which put DOM writes in the session layer.
 * - **Unbind** removes those, stops listening, and detaches the root,
 *   keeping what the detach returns (`session.viewState`) for a next attach,
 *   its camera only once the model was framed (`isFramed`). Idempotent.
 *
 * A switch still builds a new viewer: CadView unbinds before the viewer it
 * shows in is disposed (`initViewerCb`), and binds the session's root in the
 * new one at the start of the next load.
 */
export class RootBinding {
  /**
   * @param {object} session the ModelSession (session/modelSession.js)
   * @param {object} viewer the ShareViewer
   * @param {object} [options]
   * @param {Function} [options.isCameraPinned] see ShareViewer#attach
   * @param {object|null} [options.viewState] what the root's last detach
   *   returned, for a root attached filled: a return to a session kept in
   *   the background (slice 3b; CadView#resumeSession)
   */
  constructor(session, viewer, {isCameraPinned, viewState = null} = {}) {
    this.session = session
    this.viewer = viewer
    this.windowHandlers = {}
    this.isBound = true
    this.stopListening = session.onClosing(() => this.unbind())
    // A run's attach passes no view state, on purpose: each is of the root
    // emptied for a new run, which the load's follow and CadView's placement
    // frame; restoring it there would put a theme change's old camera over
    // the reloaded model's framing. A return to a kept session (slice 3b)
    // attaches the root filled, with the view state its leave's detach kept.
    // `attached` settles once the filled root's model is bound
    // (ShareViewer#attach).
    this.attached = viewer.attach(session.root, {statePort: storeStatePort, viewState, isCameraPinned})
    // Whether the camera is a pose to keep at the unbind: one the attach put
    // back or a `#c:` link pinned, or the end-of-load placement's (CadView
    // calls `markFramed` after Containers/modelPlacement.js). A root left
    // mid-load holds the pose the load's follow made of the geometry
    // streamed so far, or the home pose before any (viewer/loadFollow.js):
    // kept, a return restored it and skipped the fit, so the model came back
    // cropped and off-centre (owner's preview test of #2448, a PSB-class
    // 860 MB IFC left mid-load). Unframed, the unbind keeps no camera, so the
    // return starts from home and is framed as a first open is.
    this.isFramed = Boolean(viewState?.camera) || isCameraPinned?.() === true
  }


  /**
   * The model's placement ran: it framed the camera, or left it where a `#c:`
   * link or the user (during the load) put it. Either way the pose is one to
   * keep.
   */
  markFramed() {
    this.isFramed = true
  }


  /**
   * @param {object} session
   * @param {object} viewer
   * @return {boolean} whether this is still the binding of `session` in `viewer`
   */
  isFor(session, viewer) {
    return this.isBound && this.session === session && this.viewer === viewer
  }


  /**
   * Bind a window handler (`window.ondblclick`, `window.onkeydown`) for as
   * long as the root is shown.
   *
   * @param {string} name a `window` property
   * @param {Function} handler
   */
  bindWindowHandler(name, handler) {
    if (!this.isBound) {
      return
    }
    window[name] = handler
    this.windowHandlers[name] = handler
  }


  /** Take the root down. Idempotent. */
  unbind() {
    if (!this.isBound) {
      return
    }
    this.isBound = false
    this.stopListening()
    for (const [name, handler] of Object.entries(this.windowHandlers)) {
      if (window[name] === handler) {
        window[name] = null
      }
    }
    this.windowHandlers = {}
    const viewState = this.viewer.detach(this.session.root)
    if (viewState && !this.isFramed) {
      viewState.camera = null
    }
    this.session.viewState = viewState ?? this.session.viewState ?? null
  }
}


/**
 * What CadView's `bindRoot` answers for a viewer already disposed: binds
 * nothing. A run that is not aborted when its viewer is rebuilt (the in-app
 * switch's kill switch, `disableSpaModelNav`) reaches its end against the
 * disposed viewer of its render; that run's window handlers would only reach
 * the disposed viewer, and an attach would throw into the load (review of
 * #2427).
 */
export const NO_BINDING = Object.freeze({
  bindWindowHandler: () => undefined,
  markFramed: () => undefined,
  unbind: () => undefined,
  isFor: () => false,
})
