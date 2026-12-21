import useStore from '../../store/useStore'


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
  channel = null
  port1 = null
  iframe = null
  // The frame's origin when the channel opened: the only one the port is
  // posted to, and the one a message must come from.
  origin = null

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
    this.origin = originOfFrameSrc(iframe.src)
    // Hooking up onMessage handler to receive messages from iframe,
    // listening to mesages on port1.
    this.port1.onmessage = this.messageHandler
    /* Step 3: Sending out the port2 on load */
    // Transfer port2 to the iframe, to the app's exact origin. If the frame
    // has navigated elsewhere since it was set up, the browser drops the
    // message rather than hand the port to the new document; an app with no
    // usable origin never gets one.
    if (this.origin) {
      iframe.contentWindow.postMessage('init', this.origin, [this.channel.port2])
    }
    this.iframe = iframe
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
    this.origin = null
  }
}

