import {openGeneratedModel} from '../../app/openGeneratedModel'
import {whenOpenedModelSettles} from './openedModelOutcome'
import useStore from '../../store/useStore'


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


/** */
export class IFrameCommunicationChannel {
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
   */
  constructor(iframe, permissions = [], themeMode = THEME_DAY) {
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
    switch (event.data) {
      case 'getLoadedFile':
        this.sendMessage(event.data, useStore.getState().loadedFileInfo)
        break
      case 'getSelectedElements':
        this.sendMessage(event.data, useStore.getState().selectedElements)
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
   * @param {object} message `{action: 'openModel', name, type, text}`
   * @return {Promise<void>}
   */
  openModel = async ({name, type, text}) => {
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
      const storageId = await openGeneratedModel(new File([text], name, {type: 'text/plain'}), type)
      // Stored and routed to is not opened: the reply waits for the load.
      const outcome = await whenOpenedModelSettles(storageId)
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

