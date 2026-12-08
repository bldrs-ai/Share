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


/**
 * Note an in-app open the user asked for. Called by `navigateToModel` just
 * before it navigates, so a listener compares the target with the model
 * still on screen.
 *
 * @param {string} path the in-app path being opened, maybe with a query and hash
 */
export function noteInAppModelOpen(path) {
  for (const listener of listeners) {
    listener(path)
  }
}


/**
 * @param {Function} listener called with the path of each in-app open
 * @return {Function} removes the listener
 */
export function onInAppModelOpen(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
