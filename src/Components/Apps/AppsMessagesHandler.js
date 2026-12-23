import {openGeneratedModel} from '../../app/openGeneratedModel'
import {whenOpenedModelSettles} from './openedModelOutcome'
import useStore from '../../store/useStore'
import {onAppModelWanted, showAppModel} from './appModels'
import {APP_STATE_MAX_CHARS} from './appsLink'
import {findApp} from './appsListState'


// An app may only do what its AppsRegistry.json entry grants it
// (design/new/app-packaging.md). The reads below predate permissions and
// stay open to every registry app; `openModel`, which replaces the open
// model, is the first message that needs a grant.
const PERMISSION_OPEN_MODEL = 'openModel'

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


/** */
export class IFrameCommunicationChannel {
  appName = null
  pendingState = null
  stateTimer = null
  channel = null
  permissions = []
  themeMode = THEME_DAY
  port1 = null
  iframe = null

  /**
   * constructor must be called after the iframe is loaded
   *
   * @param {object} iframe the iframe html element
   * @param {Array<string>} [permissions] the app's grants, from its registry entry
   * @param {string} [themeMode] Share's theme now, THEME_DAY or THEME_NIGHT
   * @param {string} [appName] the app's registry name, what its state is
   *   kept under; without one the app has no state to get or set
   */
  constructor(iframe, permissions = [], themeMode = THEME_DAY, appName = null) {
    this.appName = appName
    this.permissions = permissions
    this.themeMode = themeMode
    /* Step 1 : Message channel is created */
    this.channel = new MessageChannel()
    this.port1 = this.channel.port1
    /* Step 2: Using the copy of port1 */
    // Hooking up onMessage handler to receive messages from iframe,
    // listening to mesages on port1.
    this.port1.onmessage = this.messageHandler
    /* Step 3: Sending out the port2 on load */
    // Transfer port2 to the iframe. The target origin is the registry
    // entry's, so only a page of that origin can receive the port: every
    // message on port1 then comes from the app this channel was made for,
    // whatever origin it is served from, with no per-message origin check.
    iframe.contentWindow.postMessage('init', iframe.src, [this.channel.port2])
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
   * @param {object} message `{action: 'setState', state}`
   */
  setState = ({state}) => {
    const reply = (response) => this.port1?.postMessage({action: 'setState', response})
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
    if (event.data?.action === 'openModel') {
      this.openModel(event.data)
      return
    }
    if (event.data?.action === 'setState') {
      this.setState(event.data)
      return
    }
    switch (event.data) {
      case 'getLoadedFile':
        this.sendMessage(event.data, useStore.getState().loadedFileInfo)
        break
      case 'getSelectedElements':
        this.sendMessage(event.data, useStore.getState().selectedElements)
        break
      case 'getState':
        this.sendMessage(event.data, {state: this.pendingState ?? this.appState()})
        break
      case 'getTheme':
        this.sendMessage(event.data, {mode: this.themeMode})
        break
      default:
        break
    }
  }

  /**
   * Open a model the app generated, the way a dropped file opens
   * (app/openGeneratedModel.js), and tell the app how it went. The reply
   * carries a fixed reason, never the thrown error's text.
   *
   * With `live`, the model is the app's live model instead
   * (appModels.js): shown at the app's own address and replaced in place
   * each time, with nothing stored, for an app whose model follows its
   * inputs.
   *
   * @param {object} message `{action: 'openModel', name, type, text, live}`
   * @return {Promise<void>}
   */
  openModel = async ({name, type, text, live}) => {
    const reply = (response) => this.port1?.postMessage({action: 'openModel', response})
    if (!this.permissions.includes(PERMISSION_OPEN_MODEL)) {
      reply({ok: false, error: 'not permitted'})
      return
    }
    const isValid = OPENABLE_TYPES.includes(type) &&
      typeof text === 'string' && text.length > 0 && text.length <= OPEN_MODEL_MAX_CHARS &&
      typeof name === 'string' && name.endsWith(`.${type}`) && !/[\\/]/.test(name)
    if (!isValid) {
      reply({ok: false, error: 'unsupported model'})
      return
    }
    try {
      const file = new File([text], name, {type: 'text/plain'})
      const app = live === true ? findApp(this.appName) : null
      // A live model's name is a segment of the page's address, compared
      // as written to tell an update from a first showing: only characters
      // a URL leaves alone.
      if (live === true && !LIVE_MODEL_NAME.test(name)) {
        reply({ok: false, error: 'unsupported model'})
        return
      }
      if (live === true && !app?.id) {
        reply({ok: false, error: 'not permitted'})
        return
      }
      const pathPart = app ? showAppModel(app, file) : await openGeneratedModel(file, type)
      // Stored and routed to is not opened: the reply waits for the load.
      const outcome = await whenOpenedModelSettles(pathPart)
      if (outcome === 'opened') {
        reply({ok: true})
      } else {
        reply({ok: false, error: outcome === 'failed' ? 'the viewer could not open it' : 'the open did not finish'})
      }
    } catch (e) {
      console.warn('IFrameCommunicationChannel: openModel failed:', e)
      reply({ok: false, error: 'the viewer could not open it'})
    }
  }

  /**
   * Send any kind of data to the iframe through the MessageChannel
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
    // What the app last said is kept: its frame going away (the old shell
    // showing another app, a reload) is not the app being stopped.
    this.flushState()
    this.stopModelWanted?.()
    this.stopModelWanted = null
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
  }
}

