import {modelStateDefaults, modelStateKeys} from '../session/modelStateFields'
import {isSpaModelNavOn} from '../utils/spaModelNavMode'


/**
 * The store as a projection of the bound model session's state (open-t200
 * slice 3a; design/tracks/open-t200/layering.md §4.5, "One projection").
 *
 * A model session's per-model fields (session/modelStateFields.js) are held
 * by the session (`ModelSession#state`, the truth), and the store shows the
 * fields of the session bound here: the active one. Three parts:
 *
 * - **The middleware** (`withModelProjection`) wraps the store's writes. A
 *   partial that names per-model keys is written to the bound session's state
 *   and to the store in the same call, so subscribers see one update, and no
 *   slice setter changes. It has to wrap both ways in: the `set` handed to
 *   the slices, and `api.setState`, through which 21 production call sites
 *   write (zustand 4.0.0 gives a middleware only the first unless it asks).
 *   It replaces `api.setState` with the wrapped setter and keeps the original
 *   as the raw one.
 * - **`bindSession(session)`**, in this order: unsubscribe from the session
 *   bound before and clear `bound`; point `bound` at the new one; write its
 *   state to the store with the RAW setter; subscribe, so what a load writes
 *   into the bound session appears in the store.
 * - **`unbindSession()`**, in this order: unsubscribe and clear `bound`; then
 *   write the defaults to the store with the RAW setter.
 *
 * Every write the projection makes itself is raw, and the left session is
 * unbound before it: a reset or a bind written through the wrapped setter
 * while the left session was still `bound` would mirror the defaults, or the
 * next model's fields, into the session being left (found by review on
 * #2244). Either rule alone prevents it; both are kept so neither depends on
 * the other being remembered.
 *
 * `bound` points at the new session BEFORE its fields are written, so a
 * store subscriber that reacts to the bind synchronously and writes a
 * per-model key writes the session and the store together.
 *
 * Two details keep it from looping: the projection's own writes are raw, and
 * `ModelState#set` tells its subscribers only about keys whose value changed.
 * A functional `set((state) => partial)` is resolved first, then split.
 */


/**
 * The one projection: the store it is installed on (its raw setter and
 * getter) and the session bound.
 */
const projection = {
  rawSet: null,
  get: null,
  // The wrapped setter: `useStore.setState` once the middleware is installed.
  setState: null,
  /** @type {object|null} the bound ModelSession */
  bound: null,
  /** @type {Function|null} stops the bound session's subscription */
  unsubscribe: null,
  // Set while a wrapped write is putting its per-model keys into the bound
  // session, so that session's notification does not write them to the
  // store a second time: the wrapped write's own raw set does, once.
  isWritingThrough: false,
}


/**
 * @param {object} partial
 * @param {Set<string>} keys
 * @return {object|null} the per-model part of `partial`, or null with none
 */
function modelPart(partial, keys) {
  let part = null
  for (const key of Object.keys(partial)) {
    if (keys.has(key)) {
      part = part ?? {}
      part[key] = partial[key]
    }
  }
  return part
}


/**
 * The zustand middleware (`create(withModelProjection((set, get) => …))`).
 *
 * @param {Function} config the store's initializer
 * @return {Function} the wrapped initializer
 */
export function withModelProjection(config) {
  return (set, get, api) => {
    const keys = modelStateKeys()
    projection.rawSet = set
    projection.get = get
    const wrapped = (partial, replace) => {
      const resolved = typeof partial === 'function' ? partial(get()) : partial
      const session = projection.bound
      if (session !== null && resolved !== null && typeof resolved === 'object') {
        const part = modelPart(resolved, keys)
        if (part !== null) {
          projection.isWritingThrough = true
          try {
            session.state.set(part)
          } finally {
            projection.isWritingThrough = false
          }
        }
      }
      set(resolved, replace)
    }
    api.setState = wrapped
    projection.setState = wrapped
    return config(wrapped, get, api)
  }
}


/**
 * Show `session`'s per-model state in the store, and keep it shown.
 *
 * @param {object} session a ModelSession
 * @param {object} [options]
 * @param {boolean} [options.inherit] the session takes the store's present
 *   per-model fields first, so the bind changes nothing the store shows: a
 *   new session under the in-app switch's kill switch, where a switch left
 *   the left model's fields up until the next load wrote its own
 *   (design/new/in-app-model-switch.md §4.5a), and still does
 */
export function bindSession(session, {inherit = false} = {}) {
  dropBinding()
  if (inherit && projection.get !== null) {
    const keys = modelStateKeys()
    session.state.set(modelPart(projection.get(), keys) ?? {})
  }
  projection.bound = session
  projection.rawSet?.(session.state.all())
  projection.unsubscribe = session.state.subscribe((changed) => {
    if (!projection.isWritingThrough) {
      projection.rawSet?.(changed)
    }
  })
}


/**
 * Stop showing the bound session, and show the defaults.
 *
 * @param {object} [options]
 * @param {boolean} [options.reset] write the defaults to the store; false
 *   under the kill switch (see `bindSession`'s `inherit`)
 */
export function unbindSession({reset = true} = {}) {
  dropBinding()
  if (reset) {
    projection.rawSet?.(modelStateDefaults())
  }
}


/** @return {object|null} the session the store shows, for tests and the dev hook */
export function boundSession() {
  return projection.bound
}


/** Unsubscribe from the bound session and clear `bound`. */
function dropBinding() {
  projection.unsubscribe?.()
  projection.unsubscribe = null
  projection.bound = null
}


/**
 * The projection as the page's model session host takes it
 * (session/modelSession.js#ModelSessionHost#configure): bind the active
 * session, unbind it, and write through the store while one is active.
 *
 * Under the in-app switch's kill switch or rollback (utils/spaModelNavMode.js)
 * a switch keeps the store as it was, as before step A
 * (design/new/in-app-model-switch.md §4.5a): the new session takes the
 * store's present fields (`inherit`) and a leave writes no defaults, so only
 * CadView's partial forget (store/modelState.js#forgetModelState) changes
 * anything, through the wrapped setter, as it did before the projection.
 */
export const storeProjection = Object.freeze({
  bind: (session) => bindSession(session, {inherit: !isSpaModelNavOn()}),
  unbind: () => unbindSession({reset: isSpaModelNavOn()}),
  write: (partial) => projection.setState?.(partial),
})
