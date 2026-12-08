import {captureException} from '@sentry/react'
import {withSentrySafeMessage} from '../privacy/sentryRedaction'


/**
 * The user's own in-app opens of a model, as a signal: `navigateToModel`
 * (app/navigate.js) notes each one here, and whoever needs to know that the
 * user asked for a model, not only that the route changed, listens.
 *
 * Why it exists (design/new/interface-shell.md "Follow-up Z", #2551): a
 * session with no model joins the first model opened into it, and it sees
 * that through the route. An open of the model already on screen, the one
 * behind the empty view, changes no route (Share.jsx keeps the model path
 * when the model is the same), so without this nothing would see it, from
 * the Open dialog's Samples, GitHub, Drive or Recents, a sample card, or a
 * drawer row alike. Every one of those goes through `navigateToModel`, so
 * the signal is raised there once rather than at each entry point.
 *
 * A module of its own, not a call from navigate.js into the assistant: the
 * navigation code is used far below the chat (the Open dialog, the
 * workspace's drawer actions, drag and drop), and tests that mock
 * navigate.js still need the assistant's listener to install. Only opens
 * this page makes are noted: a page load, a reload, back and forward, or a
 * link opened cold never pass through `navigateToModel`'s in-app branch, so
 * they are never an explicit open.
 *
 * The path is the one being navigated to, never sent anywhere.
 */

const listeners = new Set()
// The fixed text Sentry gets for a listener's failure, never the error's own.
const LISTENER_FAILED = 'model open listener failed'
// Whether a listener's failure has been reported on this page: one event per
// page is enough to know the seam is broken, and a listener that throws on
// every open would otherwise send one per open.
let isFailureReported = false


/**
 * Note an in-app open the user asked for. Called by `navigateToModel` just
 * before it navigates, so a listener compares the target with the model
 * still on screen.
 *
 * Each listener is guarded: the navigation runs after this returns, and a
 * listener's failure (a storage write, the assistant's sync bookkeeping)
 * must never stop the user's open, nor the listeners after it. The failure
 * is reported (`reportListenerFailure`) and the open goes on.
 *
 * @param {string} path the in-app path being opened, maybe with a query and hash
 * @param {object} [deps] for tests
 * @param {Function} [deps.capture] Sentry's captureException
 */
export function noteInAppModelOpen(path, {capture = captureException} = {}) {
  for (const listener of listeners) {
    try {
      listener(path)
    } catch (error) {
      reportListenerFailure(error, capture)
    }
  }
}


/**
 * A listener threw (Reported Conditions: "model open listener failed"). A
 * bug to fix, so Sentry at `error`, once per page under one fingerprint.
 * What reaches Sentry is the error's name and stack, never its message: the
 * listeners handle the path being opened and the user's chat text, either
 * of which a message could carry. A thrown non-Error is replaced by a fixed
 * one. `beforeSend` counts it once in GA as `reported_condition`
 * (index/sentry.js), so nothing here sends GA.
 *
 * @param {*} error
 * @param {Function} capture Sentry's captureException
 */
function reportListenerFailure(error, capture) {
  if (isFailureReported) {
    return
  }
  isFailureReported = true
  const isError = error instanceof Error
  const reported = isError ?
    withSentrySafeMessage(error, `${LISTENER_FAILED} (details withheld)`) :
    new Error(`${LISTENER_FAILED} (a non-error was thrown)`)
  try {
    capture(reported, {
      level: 'error',
      fingerprint: ['model-open-listener-failed'],
      tags: {model_open_listener: 'failed', error_name: isError ? String(error.name) : typeof error},
    })
  } catch {
    // Reporting is best-effort; the open goes on either way.
  }
}


/** For tests: report the next listener failure again. */
export function resetModelOpenSignalReporting() {
  isFailureReported = false
}


/**
 * @param {Function} listener called with the path of each in-app open
 * @return {Function} removes the listener
 */
export function onInAppModelOpen(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
