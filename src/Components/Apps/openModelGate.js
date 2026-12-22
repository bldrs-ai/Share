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


/**
 * Whether opening over the current model takes the user's yes: it isn't one
 * this app made, or it has edits. The viewer always has a model on its
 * route, so one still loading counts.
 *
 * An app's live model (`/v/app/<id>/…`, Share#2667) never asks: it is
 * replaced in place as the app's inputs change, and its edits are replayed
 * over each new version.
 *
 * @param {object} state Store state: `appModelIds`, `editLog`, `runningApps`
 * @param {string} appName
 * @param {string} pathname The page's current path
 * @return {boolean}
 */
export function needsReplaceConfirmation(state, appName, pathname) {
  const appId = state.runningApps.find((app) => app.appName === appName)?.id
  if (appId && pathname.includes(`/v/app/${appId}/`)) {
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
