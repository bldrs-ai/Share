import {openGeneratedModel} from '../../app/openGeneratedModel'
import useStore from '../../store/useStore'


// What an app may hand the viewer to open (`openModel`). Text formats only,
// and one allowlisted type at a time: the app is trusted to be a registry
// page, not to send well-formed input.
const OPENABLE_TYPES = ['obj']
const OPEN_MODEL_MAX_MIB = 32
const KIB = 1024
const OPEN_MODEL_MAX_CHARS = OPEN_MODEL_MAX_MIB * KIB * KIB


/** */
export class IFrameCommunicationChannel {
  channel = null
  port1 = null
  iframe = null

  /**
   * constructor must be called after the iframe is loaded
   *
   * @param {object} iframe the iframe html element
   */
  constructor(iframe) {
    /* Step 1 : Message channel is created */
    this.channel = new MessageChannel()
    this.port1 = this.channel.port1
    /* Step 2: Using the copy of port1 */
    // Hooking up onMessage handler to receive messages from iframe,
    // listening to mesages on port1.
    this.port1.onmessage = this.messageHandler
    /* Step 3: Sending out the port2 on load */
    // Transfer port2 to the iframe
    iframe.contentWindow.postMessage('init', iframe.src, [this.channel.port2])
    this.iframe = iframe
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
    const isValid = OPENABLE_TYPES.includes(type) &&
      typeof text === 'string' && text.length > 0 && text.length <= OPEN_MODEL_MAX_CHARS &&
      typeof name === 'string' && name.endsWith(`.${type}`) && !/[\\/]/.test(name)
    if (!isValid) {
      reply({ok: false, error: 'unsupported model'})
      return
    }
    try {
      await openGeneratedModel(new File([text], name, {type: 'text/plain'}), type)
      reply({ok: true})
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

