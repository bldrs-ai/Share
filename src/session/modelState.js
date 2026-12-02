import {modelStateDefaults} from './modelStateFields'


/**
 * One model session's per-model state (open-t200 slice 3a;
 * design/tracks/open-t200/layering.md §4.5): the truth for the fields
 * `modelStateFields.js` declares. A load writes it through its job
 * (`LoadJob#set`), whether or not the session is the one the view shows,
 * and the store shows the bound session's through its projection
 * (`store/modelProjection.js`), which subscribes here.
 *
 * Only declared fields are held: a partial naming anything else is the
 * caller's mistake, and `set` drops those keys rather than let the state
 * grow fields the projection would never reset.
 */
export class ModelState {
  /**
   * @param {object} [defaults] the starting fields; every declared field's
   *   default when absent
   */
  constructor(defaults = modelStateDefaults()) {
    this.fields = {...defaults}
    /** @type {Set<Function>} */
    this.listeners = new Set()
  }

  /**
   * @param {string} key
   * @return {*}
   */
  get(key) {
    return this.fields[key]
  }

  /** @return {object} a shallow copy of every field */
  all() {
    return {...this.fields}
  }

  /**
   * @param {string} key
   * @return {boolean} whether `key` is one of this state's fields
   */
  has(key) {
    return Object.prototype.hasOwnProperty.call(this.fields, key)
  }

  /**
   * Merge `partial` in, synchronously, and tell the subscribers once with the
   * keys whose value changed (`Object.is`). A key that is not a field, or
   * whose value is unchanged, is left out; nothing changed tells nobody. That
   * is one of the two things that keep the projection from looping
   * (layering.md §4.5); its own writes being raw is the other.
   *
   * @param {object} partial
   * @return {object} what changed
   */
  set(partial) {
    const changed = {}
    let isChanged = false
    for (const [key, value] of Object.entries(partial)) {
      if (this.has(key) && !Object.is(this.fields[key], value)) {
        changed[key] = value
        isChanged = true
      }
    }
    if (!isChanged) {
      return changed
    }
    Object.assign(this.fields, changed)
    for (const listener of [...this.listeners]) {
      listener(changed)
    }
    return changed
  }

  /**
   * @param {Function} listener `(changed) => void`, after each `set` that
   *   changed something
   * @return {Function} stops telling it
   */
  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}
