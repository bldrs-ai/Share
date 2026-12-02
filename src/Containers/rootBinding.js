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
 *   keeping what the detach returns (`session.viewState`) for a next attach.
 *   Idempotent.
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
   */
  constructor(session, viewer, {isCameraPinned} = {}) {
    this.session = session
    this.viewer = viewer
    this.windowHandlers = {}
    this.isBound = true
    this.stopListening = session.onClosing(() => this.unbind())
    // No view state, on purpose: in 2b each attach is of the root emptied for
    // a new run, which the load's follow and CadView's placement frame. The
    // `session.viewState` unbind keeps is for slices 4 and 2d, which attach a
    // filled root; restoring it here would put a theme change's old camera
    // over the reloaded model's framing.
    viewer.attach(session.root, {statePort: storeStatePort, viewState: null, isCameraPinned})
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
    this.session.viewState = this.viewer.detach(this.session.root) ?? this.session.viewState ?? null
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
  unbind: () => undefined,
  isFor: () => false,
})
