/**
 * Ties an app's bridge to the page Share put in its frame, not just to that
 * page's origin. Many sites can share one origin (every bldrs-ai repo's
 * GitHub Pages, PR previews included), and a cross-origin frame's location
 * can't be read, so the rule is about loads: the first load of the `src`
 * Share set opens the channel, and any later load of it is the frame having
 * navigated by itself. That closes the channel and opens none until Share
 * sets another `src` or makes a new frame (the app menu's Reload).
 *
 * What it does not cover (design/new/app-packaging.md §"What the bridge
 * has"): a page that redirects before its first load, and other pages of
 * the app's own origin, which `allow-same-origin` lets script it.
 *
 * A plain function over the element, so the rule is tested without React.
 *
 * @param {HTMLIFrameElement} iframe
 * @param {object} deps
 * @param {Function} deps.open Opens the channel (AppsMessagesHandler.js)
 * @param {Function} deps.onNavigated Called for each load that revokes
 * @return {{channel: Function, dispose: Function}}
 */
export function bridgeAppFrame(iframe, {open, onNavigated}) {
  let channel = null
  let loadedSrc = null
  const close = () => {
    channel?.dispose()
    channel = null
  }
  const onLoad = () => {
    close()
    const src = iframe.getAttribute('src')
    if (src === loadedSrc) {
      console.warn('Apps: the app\'s frame navigated; its bridge is closed until the app is reloaded')
      onNavigated()
      return
    }
    loadedSrc = src
    channel = open()
  }
  iframe.addEventListener('load', onLoad)
  return {
    channel: () => channel,
    dispose: () => {
      iframe.removeEventListener('load', onLoad)
      close()
    },
  }
}
