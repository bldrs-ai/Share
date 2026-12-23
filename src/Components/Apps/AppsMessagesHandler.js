import {openGeneratedModel} from '../../app/openGeneratedModel'
import {whenOpenedModelSettles} from './openedModelOutcome'
import useStore from '../../store/useStore'
import {onAppModelWanted, showAppModel} from './appModels'
import {APP_STATE_MAX_CHARS} from './appsLink'
import {findApp} from './appsListState'
import {
  askToReplaceModel,
  isAppShown,
  needsReplaceConfirmation,
  watchAppHidden,
} from './openModelGate'


// An app may only do what Share grants it: its AppsRegistry.json entry, or
// for a toolbench app its grant in toolbenches.js
// (design/new/app-packaging.md). The app's own manifest grants nothing.
// `openModel` replaces the open model; `readModel` is for what an app can
// learn about it (MODEL_READS).
const PERMISSION_OPEN_MODEL = 'openModel'
const PERMISSION_READ_MODEL = 'readModel'

// Every message that answers with something of the open model, each read
// from the store. A new one belongs here, so it can't be added ungated.
const MODEL_READS = {
  getLoadedFile: (state) => state.loadedFileInfo,
  getSelectedElements: (state) => state.selectedElements,
}

// What an app may hand the viewer to open (`openModel`). Text formats only,
// and one allowlisted type at a time: the app is trusted to be a registry
// page, not to send well-formed input.
const OPENABLE_TYPES = ['obj']
const OPEN_MODEL_MAX_MIB = 32
const KIB = 1024
const OPEN_MODEL_MAX_CHARS = OPEN_MODEL_MAX_MIB * KIB * KIB


// Share's theme as an app is told it (`theme`, `getTheme`): the two looks,
// never "system", which Share has already resolved.
export const THEME_DAY = 'day'
export const THEME_NIGHT = 'night'


// How long an app's reported state waits before it reaches the store, and
// so the link. An app reports as its fields are typed into; the link is
// rewritten with `history.replaceState`, which Safari refuses past 100
// calls in 30 seconds, and nobody copies a link mid-keystroke.
const APP_STATE_SETTLE_MS = 300
const LIVE_MODEL_NAME = /^[A-Za-z0-9._-]+$/
// Sent to each app as its channel opens. Add a key when the bridge gains
// something an app must not assume of an older host.
export const HOST_CAPABILITIES = {liveModel: true}


/**
 * @param {string} url An iframe's `src`
 * @return {string|null} its origin, or null for a URL with no usable origin
 *   (unparseable, `data:`, `about:`)
 */
export function originOfFrameSrc(url) {
  try {
    const {origin} = new URL(url, globalThis.location?.href)
    return origin && origin !== 'null' ? origin : null
  } catch {
    return null
  }
}


/**
 * The bridge to one app frame: a MessageChannel whose far port goes to the
 * frame's own origin and no one else's (design/tracks/apps-t300.md
 * §"Toolbench sources", sandbox and origin rules).
 */
export class IFrameCommunicationChannel {
  appName = null
  pendingState = null
  stateTimer = null
  isOpening = false
  replaceRequest = null
  hiding = null
  channel = null
  permissions = []
  themeMode = THEME_DAY
  port1 = null
  iframe = null
  // The frame's origin when the channel opened: the only one the port is
  // posted to, and the one a message must come from.
  origin = null

  /**
   * constructor must be called after the iframe is loaded
   *
   * @param {object} iframe the iframe html element
   * @param {Array<string>} [permissions] the app's grants, from its listed entry
   * @param {string} [themeMode] Share's theme now, THEME_DAY or THEME_NIGHT
   * @param {string} [appName] the app's registry name, what its state is
   *   kept under; without one the app has no state to get or set
   */
  constructor(iframe, permissions = [], themeMode = THEME_DAY, appName = null) {
    this.appName = appName
    this.permissions = permissions
    this.themeMode = themeMode
    // When the app was last hidden, for a live update already on its way
    // then (openModelGate.js).
    this.hiding = appName ? watchAppHidden(appName) : null
    /* Step 1 : Message channel is created */
    this.channel = new MessageChannel()
    this.port1 = this.channel.port1
    /* Step 2: Using the copy of port1 */
    this.origin = originOfFrameSrc(iframe.src)
    // Hooking up onMessage handler to receive messages from iframe,
    // listening to mesages on port1.
    this.port1.onmessage = this.messageHandler
    /* Step 3: Sending out the port2 on load */
    // Transfer port2 to the iframe, to the app's exact origin, so a page of
    // another origin can't receive it; an app with no usable origin never
    // gets one. An origin is not an app: pages of one origin (every bldrs-ai
    // GitHub Pages site) are told apart only by appFrameBridge.js, which
    // closes this channel when the frame navigates.
    if (this.origin) {
      iframe.contentWindow.postMessage('init', this.origin, [this.channel.port2])
    }
    this.iframe = iframe
    // Unasked, so an app that follows the theme paints in it from its first
    // frame. Queued on the port until the app starts it, so it can't be
    // missed by an app that sets its handler late.
    this.sendMessage('theme', {mode: this.themeMode})
    // What this host can do beyond the first bridge, before `state`: an app
    // reads its absence as an older Share. Without it an app's `openModel`
    // with `live` would be taken as a plain one by such a host, and store a
    // new file on the device at every edit, so apps send a live model only
    // to a host that says it has them.
    this.sendMessage('capabilities', HOST_CAPABILITIES)
    // Likewise unasked: the state this app last reported, from the link the
    // page was opened with or from earlier this session (its frame was
    // replaced by a reload, or by the old shell showing another app). ''
    // for none, so an app always hears once where to start.
    if (this.appName) {
      this.sendMessage('state', {state: this.appState()})
    }
    // The page is on this app's live-model address and has no model for it
    // (a link opened cold, a reload): ask the app to make it. Queued like
    // the two above, and after `state`, so the app makes it from the link's
    // state.
    const app = findApp(this.appName)
    if (app?.id && this.permissions.includes(PERMISSION_OPEN_MODEL)) {
      this.stopModelWanted = onAppModelWanted(app.id, () => this.port1?.postMessage({action: 'modelWanted', response: {}}))
    }
  }


  /** @return {string} the app's state as the store holds it, '' for none */
  appState() {
    return useStore.getState().appStates[this.appName] ?? ''
  }


  /**
   * The app says what a link to it should restore: short text only it
   * reads. Anything else is refused whole rather than cut, since half a
   * state is not a state. Reaches the store once the app stops reporting
   * for a moment (APP_STATE_SETTLE_MS).
   *
   * @param {object} message `{action: 'setState', state, requestId}`
   */
  setState = ({state, requestId}) => {
    const reply = (response) => this.reply('setState', response, requestId)
    if (!this.appName || typeof state !== 'string' || state.length > APP_STATE_MAX_CHARS) {
      reply({ok: false, error: 'unsupported state'})
      return
    }
    this.pendingState = state
    clearTimeout(this.stateTimer)
    this.stateTimer = setTimeout(this.flushState, APP_STATE_SETTLE_MS)
    reply({ok: true})
  }


  /** Hand a waiting state to the store now. */
  flushState = () => {
    clearTimeout(this.stateTimer)
    this.stateTimer = null
    if (this.pendingState === null) {
      return
    }
    const state = this.pendingState
    this.pendingState = null
    // An app stopped while its last report waited has no state to keep.
    const store = useStore.getState()
    if (store.runningApps.some((app) => app.appName === this.appName)) {
      store.setAppState(this.appName, state)
    }
  }

  /**
   * Share's theme changed: tell the app, once per change.
   *
   * @param {string} themeMode THEME_DAY or THEME_NIGHT
   */
  setTheme(themeMode) {
    if (themeMode === this.themeMode || !this.port1) {
      return
    }
    this.themeMode = themeMode
    this.sendMessage('theme', {mode: themeMode})
  }

  /**
   * Handle incoming messages from the iframe through the MessageChannel
   *
   * @param {*} event the data received from the iframe
   */
  messageHandler = (event) => {
    if (!this.isFromFrame(event)) {
      return
    }
    const message = event.data
    if (message?.action === 'openModel') {
      this.openModel(message)
      return
    }
    if (message?.action === 'setState') {
      this.setState(message)
      return
    }
    // The reads are a bare name, as apps have always sent them, or
    // `{action, requestId}`.
    const action = typeof message === 'string' ? message : message?.action
    const requestId = message?.requestId
    if (Object.prototype.hasOwnProperty.call(MODEL_READS, action)) {
      this.readModel(action, requestId)
      return
    }
    switch (action) {
      case 'getState':
        this.reply(action, {state: this.pendingState ?? this.appState()}, requestId)
        break
      case 'getTheme':
        this.reply(action, {mode: this.themeMode}, requestId)
        break
      default:
        break
    }
  }

  /**
   * Answer one of MODEL_READS. Without the `readModel` grant the answer is
   * a refusal object under the read's own action, never silence: an app
   * that sends a bare name waits for a reply of that name, and would wait
   * for ever (design/new/app-packaging.md §"Permissions").
   *
   * @param {string} action A key of MODEL_READS
   * @param {*} [requestId]
   */
  readModel(action, requestId) {
    if (!this.permissions.includes(PERMISSION_READ_MODEL)) {
      this.reply(action, {ok: false, reason: 'notGranted', error: 'not permitted to read the model'}, requestId)
      return
    }
    this.reply(action, MODEL_READS[action](useStore.getState()), requestId)
  }

  /**
   * A message on the port comes from whoever holds the far port, which only
   * the frame's origin was given, so `origin` and `source` are normally
   * empty here (a MessagePort event carries neither). If a delivery does
   * name them, they must be this frame and its origin: a message that
   * claims another is dropped.
   *
   * @param {MessageEvent} event
   * @return {boolean}
   */
  isFromFrame(event) {
    if (event.origin && event.origin !== this.origin) {
      return false
    }
    if (event.source && event.source !== this.iframe?.contentWindow) {
      return false
    }
    return true
  }

  /**
   * Open a model the app generated, the way a dropped file opens
   * (app/openGeneratedModel.js), and tell the app how it went. A refusal
   * carries a fixed `reason` and `error` text, never a thrown error's.
   *
   * With `live`, the model is the app's live model instead (appModels.js):
   * shown at the app's own address and replaced in place each time, with
   * nothing stored, for an app whose model follows its inputs.
   *
   * Beyond the grant and the input, two things are asked of the page
   * (openModelGate.js): the app's frame must be showing, or the message be a
   * live update that was on its way when it was hidden; and replacing a
   * model the app didn't make, or one with edits, takes the user's yes. An
   * app the user has said no to isn't asked about again for a live model.
   *
   * @param {object} message `{action: 'openModel', name, type, text, live, requestId}`
   * @return {Promise<void>}
   */
  openModel = async ({name, type, text, live, requestId}) => {
    const reply = (response) => this.reply('openModel', response, requestId)
    const refuse = (reason, error = reason) => reply({ok: false, reason, error})
    if (!this.permissions.includes(PERMISSION_OPEN_MODEL)) {
      refuse('not permitted')
      return
    }
    const isLive = live === true
    const isValid = OPENABLE_TYPES.includes(type) &&
      typeof text === 'string' && text.length > 0 && text.length <= OPEN_MODEL_MAX_CHARS &&
      typeof name === 'string' && name.endsWith(`.${type}`) && !/[\\/]/.test(name) &&
      // A live model's name is a segment of the page's address, compared
      // as written to tell an update from a first showing: only characters
      // a URL leaves alone.
      (!isLive || LIVE_MODEL_NAME.test(name))
    if (!isValid) {
      refuse('unsupported model')
      return
    }
    // The app whose address a live model is shown at.
    const app = isLive ? findApp(this.appName) : null
    if (isLive && !app?.id) {
      refuse('not permitted')
      return
    }
    const isShown = () => isAppShown(useStore.getState(), this.appName, this.iframe)
    if (!isShown() && !(app && this.hiding?.isLateUpdate(app.id, window.location.pathname))) {
      refuse('hidden', 'the app is not showing')
      return
    }
    // One at a time: until the first has changed the route, a second can't
    // tell whose model is open.
    if (this.isOpening) {
      refuse('busy', 'another model is being opened')
      return
    }
    this.isOpening = true
    let opened = null
    let endTransfer = null
    try {
      if (needsReplaceConfirmation(useStore.getState(), this.appName, window.location.pathname, isLive)) {
        if (app && useStore.getState().declinedApps[this.appName]) {
          refuse('declined', 'you declined')
          return
        }
        this.replaceRequest = askToReplaceModel(this.appName)
        if (!this.replaceRequest) {
          refuse('busy', 'another app is asking to open a model')
          return
        }
        const isAccepted = await this.replaceRequest.answer
        this.replaceRequest = null
        // The frame navigated or went away while the user was deciding.
        if (!this.port1) {
          return
        }
        useStore.getState().setAppDeclined(this.appName, !isAccepted)
        if (!isAccepted) {
          refuse('declined', 'you declined')
          return
        }
        if (!isShown()) {
          refuse('hidden', 'the app is not showing')
          return
        }
      }
      const file = new File([text], name, {type: 'text/plain'})
      if (app) {
        endTransfer = this.hiding?.startTransfer()
        opened = showAppModel(app, file)
      } else {
        opened = await openGeneratedModel(file, type, {
          // Asked after the store's write: by then the channel may be
          // closed, or the app hidden.
          shouldCommit: () => this.port1 !== null && isShown(),
          // An app's model doesn't push the user's own files out of Recents.
          isListedInRecents: false,
        })
      }
      // Null: `shouldCommit` said no. A closed channel gets no reply.
      if (opened === null) {
        refuse('hidden', 'the app is not showing')
        return
      }
      useStore.getState().recordAppModel(this.appName, opened)
    } catch (e) {
      console.warn('IFrameCommunicationChannel: openModel failed:', e)
      refuse('failed', 'the viewer could not open it')
      return
    } finally {
      this.isOpening = false
    }
    // Stored and routed to is not opened: the reply waits for the load.
    const outcome = await whenOpenedModelSettles(opened)
    // Before the reply, which is what lets the app send its next one.
    endTransfer?.()
    if (outcome === 'opened') {
      reply({ok: true})
    } else if (outcome === 'failed') {
      refuse('failed', 'the viewer could not open it')
    } else {
      refuse('timeout', 'the open did not finish')
    }
  }

  /**
   * Answer a request. One that carried a `requestId` gets it
   * back on every reply, so an app with several in flight knows which one
   * is answered; without one the reply has no such key. Nothing is sent once
   * the channel is closed.
   *
   * @param {string} action The request's action
   * @param {*} response
   * @param {*} [requestId] the request's, echoed untouched
   */
  reply(action, response, requestId) {
    this.port1?.postMessage({action, response, ...(requestId === undefined ? {} : {requestId})})
  }

  /**
   * Tell the app something it didn't ask for (theme, state, capabilities).
   *
   * @param {string} action - The action type
   * @param {*} response - The data to be sent to the iframe
   */
  sendMessage = (action, response) => {
    this.port1.postMessage({action, response})
  }

  /**
   * Release the MessageChannel and drop references so this instance
   * and the iframe it captured can be garbage-collected.  Safe to call
   * multiple times.
   */
  dispose() {
    // A question still up is moot: take it down.
    this.replaceRequest?.cancel()
    this.replaceRequest = null
    // What the app last said is kept: its frame going away (the old shell
    // showing another app, a reload) is not the app being stopped.
    this.flushState()
    this.stopModelWanted?.()
    this.stopModelWanted = null
    this.hiding?.stop()
    this.hiding = null
    if (this.port1) {
      this.port1.onmessage = null
      try {
        this.port1.close()
      } catch (e) {
        console.warn('IFrameCommunicationChannel: port1.close failed:', e)
      }
      this.port1 = null
    }
    this.channel = null
    this.iframe = null
    this.origin = null
  }
}

