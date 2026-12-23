import useStore from '../../store/useStore'


/**
 * What the page asks before an app's `openModel` replaces the open model, as
 * plain functions over the store (AppsMessagesHandler.js calls them;
 * AppOpenModelDialog.jsx shows the question). Which models an app made, and
 * the question waiting for an answer, live as long as the page
 * (store/AppsSlice.js).
 */


/**
 * Whether the user can see the app. An app that runs behind the listing, a
 * closed drawer or another app (the new shell keeps every running frame)
 * must not change what is on screen.
 *
 * @param {object} state Store state: `isAppsVisible`, `selectedApp`
 * @param {string} appName
 * @param {HTMLIFrameElement} [iframe] its frame, when there is a DOM to ask
 * @return {boolean}
 */
export function isAppShown(state, appName, iframe) {
  if (!state.isAppsVisible || state.selectedApp?.appName !== appName) {
    return false
  }
  if (typeof Element === 'undefined' || !(iframe instanceof Element)) {
    return true
  }
  // `visibility` is inherited, `display: none` is not.
  if (window.getComputedStyle(iframe).visibility === 'hidden') {
    return false
  }
  for (let node = iframe; node; node = node.parentElement) {
    if (window.getComputedStyle(node).display === 'none') {
      return false
    }
  }
  return true
}


// How long after an app is hidden a live update from it is still taken. It
// has to cover the app's own wait before it sends an edit (the aec-tools kit
// gathers changes for 150 ms) and nothing like a user doing something else.
export const LIVE_HIDDEN_GRACE_MS = 2000


/**
 * The one exception to "a hidden app may not open a model": a live update
 * that was on its way when the app was hidden, so that the last edit made
 * before closing Apps isn't lost. The host can't see an edit being made
 * inside the frame, only its message arriving, so the rule is by time:
 *
 * - the page is on the app's own live address, so it updates the model
 *   already there and never shows one over the user's, and
 * - the app was hidden less than LIVE_HIDDEN_GRACE_MS ago. A live model
 *   still being opened at the moment of hiding restarts that wait as it is
 *   answered: the app sends one at a time, so the edit queued behind it can
 *   only be sent then, however long the load took. Only that one restarts
 *   it, so a hidden app can't keep itself going.
 *
 * @param {string} appName
 * @param {Function} [now] the clock, in ms
 * @return {{isLateUpdate: Function, startTransfer: Function, stop: Function}}
 *   `startTransfer` is called as a live model is taken, and returns what to
 *   call when its load is over
 */
export function watchAppHidden(appName, now = Date.now) {
  let isShown = isAppShown(useStore.getState(), appName)
  let until = -Infinity
  let hides = 0
  const stop = useStore.subscribe((state) => {
    const wasShown = isShown
    isShown = isAppShown(state, appName)
    if (wasShown && !isShown) {
      hides++
      until = now() + LIVE_HIDDEN_GRACE_MS
    }
  })
  return {
    isLateUpdate: (appId, pathname) => pathname.includes(`/v/app/${appId}/`) && now() < until,
    startTransfer: () => {
      const hidesAtStart = hides
      return () => {
        if (hides > hidesAtStart && !isShown) {
          until = now() + LIVE_HIDDEN_GRACE_MS
        }
      }
    },
    stop,
  }
}


/**
 * Whether opening over the current model takes the user's yes: it isn't one
 * this app made, or it has edits. The viewer always has a model on its
 * route, so one still loading counts.
 *
 * A live update over the app's own live model (`/v/app/<id>/…`, Share#2667)
 * never asks: it is replaced in place as the app's inputs change, and its
 * edits are replayed over each new version. A one-off open from that page
 * replaces the model and drops its edits, so it is asked about as usual. The
 * first live model over another is asked about like any open; an app the user
 * then says no to stays refused (AppsSlice#declinedApps), so it isn't a
 * question per edit.
 *
 * @param {object} state Store state: `appModelIds`, `editLog`, `runningApps`
 * @param {string} appName
 * @param {string} pathname The page's current path
 * @param {boolean} isLive Whether this open is a live update (`live: true`)
 * @return {boolean}
 */
export function needsReplaceConfirmation(state, appName, pathname, isLive) {
  const appId = state.runningApps.find((app) => app.appName === appName)?.id
  if (isLive && appId && pathname.includes(`/v/app/${appId}/`)) {
    return false
  }
  const isOwn = (state.appModelIds[appName] ?? []).some((id) => pathname.includes(id))
  // Applied ops, not `dirty`: the log is saved as it changes, but the edits
  // don't carry over to the app's next file.
  return !isOwn || (state.editLog?.cursor ?? 0) > 0
}


/**
 * Put the question to the user.
 *
 * @param {string} appName
 * @return {{answer: Promise<boolean>, cancel: Function}|null} null while
 *   another question is up. `cancel` answers no and takes the dialog down
 */
export function askToReplaceModel(appName) {
  if (useStore.getState().appOpenRequest) {
    return null
  }
  let resolve
  const answer = new Promise((r) => {
    resolve = r
  })
  const request = {appName, resolve}
  useStore.getState().setAppOpenRequest(request)
  return {answer, cancel: () => settle(request, false)}
}


/** @param {boolean} isAccepted The user's answer to the question showing */
export function answerReplaceRequest(isAccepted) {
  const request = useStore.getState().appOpenRequest
  if (request) {
    settle(request, isAccepted)
  }
}


/**
 * The app's frame navigated away from the app: what it was allowed as the
 * app is forgotten, so its next open asks again.
 *
 * @param {string} appName
 */
export function revokeApp(appName) {
  useStore.getState().forgetAppModels(appName)
}


/**
 * @param {object} request
 * @param {boolean} isAccepted
 */
function settle(request, isAccepted) {
  if (useStore.getState().appOpenRequest === request) {
    useStore.getState().setAppOpenRequest(null)
  }
  request.resolve(isAccepted)
}
