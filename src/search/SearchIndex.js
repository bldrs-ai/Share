import * as Ifc from '@bldrs-ai/ifclib'
import debug from '../utils/debug'
import {deleteProperties} from '../utils/objects'


/** TODO(pablo): maybe refactor into {IfcSearchIndex extends SearchIndex}. */
export default class SearchIndex {
  /** Initializes all the index lookup objects. */
  constructor() {
    this.eltsByType = {}
    this.eltsByName = {}
    this.eltsByGlobalId = {}
    this.eltsByExpressId = {}
    this.eltsByText = {}
    // Prefix lookup's sorted keys per table (prefixTable), built on the
    // first prefix search and dropped by any write (indexElementByString,
    // clearIndex), so a list from an earlier model can never answer.
    this.prefixTables = null
  }


  /**
   * Recursively visits elt and indexes properties.
   *
   * @param {object} model IFC model.
   * @param {object} elt async callback for rendering sub-object
   */
  indexElement(model, elt) {
    const type = Ifc.getType(model, elt)
    if (type) {
      this.indexElementByString(this.eltsByType, type, elt)
      const ifcPrefix = 'IFC'
      if (type.startsWith(ifcPrefix)) {
        this.indexElementByString(this.eltsByType, type.substring(ifcPrefix.length), elt)
      }
    }

    const name = Ifc.getName(elt)
    if (name) {
      this.indexElementByString(this.eltsByName, name, elt)
      this.indexElementByStringSet(this.eltsByName, this.tokenize(name), elt)
    }

    const reifiedName = Ifc.reifyName(model, elt)
    if (reifiedName) {
      this.indexElementByString(this.eltsByName, reifiedName, elt)
      this.indexElementByStringSet(this.eltsByName, this.tokenize(reifiedName), elt)
    }

    if (elt.GlobalId && elt.GlobalId.value) {
      this.indexElementByString(this.eltsByGlobalId, elt.GlobalId.value, elt)
    }

    if (elt.expressID) {
      this.indexElementByString(this.eltsByExpressId, elt.expressID.toString(), elt)
    }

    const description = Ifc.getDescription(elt)
    if (description) {
      this.indexElementByStringSet(this.eltsByGlobalId,
        this.tokenize(description),
        elt)
    }

    // Recurse.
    for (const child of elt.children) {
      this.indexElement(model, child)
    }
  }


  /**
   * Returns a set of word tokens from the string.
   *
   * @param {str} str
   * @return {Set} token
   */
  tokenize(str) {
    return new Set(str.match(/(\w+)/g))
  }


  /**
   * Create index set of found results
   *
   * @param {object} index
   * @param {string} key
   * @return {object} The index set.
   */
  findCreateIndexSet(index, key) {
    let set = index[key]
    if (set === undefined) {
      set = index[key] = new Set()
    }
    return set
  }


  /**
   * Add entry for key in index pointing to given elt
   *
   * @param {object} index
   * @param {string} key
   * @param {object} elt
   */
  indexElementByString(index, key, elt) {
    this.prefixTables = null
    this.findCreateIndexSet(index, key).add(elt)
    this.findCreateIndexSet(index, key.toLowerCase()).add(elt)
  }


  /**
   * Add entry for key in index pointing to given elt for each key in the set
   *
   * @param {object} index index of the element in the set
   * @param {Set} strSet set of strings
   * @param {object} elt IFC element
   */
  indexElementByStringSet(index, strSet, elt) {
    for (const str of strSet) {
      this.indexElementByString(index, str, elt)
    }
  }


  /** Clear all entries in the search index. */
  clearIndex() {
    this.prefixTables = null
    deleteProperties(this.eltsByType)
    deleteProperties(this.eltsByName)
    deleteProperties(this.eltsByGlobalId)
    deleteProperties(this.eltsByExpressId)
    deleteProperties(this.eltsByText)
  }


  /**
   * The sorted, lower-cased keys of one table, for a prefix lookup, and for
   * each the table's own keys that lower-case to it (a table holds a key as
   * written and lower-cased, indexElementByString). Built once per table
   * after the index last changed.
   *
   * @param {object} index One of the `eltsBy*` tables
   * @return {{keys: Array<string>, originals: Map<string, Array<string>>}}
   */
  prefixTable(index) {
    if (this.prefixTables === null) {
      this.prefixTables = new Map()
    }
    let table = this.prefixTables.get(index)
    if (table === undefined) {
      const originals = new Map()
      for (const key of Object.keys(index)) {
        const lower = key.toLowerCase()
        const same = originals.get(lower)
        if (same === undefined) {
          originals.set(lower, [key])
        } else {
          same.push(key)
        }
      }
      // Code-unit order, which is what startsWith and the binary search
      // below compare by (localeCompare's order is not).
      const keys = [...originals.keys()].sort((a, b) => (a < b ? -1 : (a > b ? 1 : 0)))
      table = {keys, originals}
      this.prefixTables.set(index, table)
    }
    return table
  }


  /**
   * Every element under a key of the table that starts with the prefix,
   * without regard to case, in key order.
   *
   * @param {object} index One of the `eltsBy*` tables
   * @param {string} lowerPrefix Lower-cased, not empty
   * @param {Function} addAll Takes one key's element set
   */
  addByPrefix(index, lowerPrefix, addAll) {
    const {keys, originals} = this.prefixTable(index)
    // The first key not below the prefix; the matches run from there.
    let lo = 0
    let hi = keys.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (keys[mid] < lowerPrefix) {
        lo = mid + 1
      } else {
        hi = mid
      }
    }
    for (let i = lo; i < keys.length && keys[i].startsWith(lowerPrefix); i++) {
      for (const key of originals.get(keys[i])) {
        addAll(index[key])
      }
    }
  }


  /**
   * Search the index with the given query and return the express IDs of matching IFC elements
   *
   * With `prefix` (the new shell's path search, #2532), a query also
   * matches every key that starts with it, without regard to case: a name,
   * each word of it, the reified name and its words, the type with and
   * without `IFC`, a GlobalId, a description word. The element id stays
   * exact: a number's prefix ("1" for 1, 12, 1234...) is noise. The exact
   * matches come first, as without the option, then the prefix matches in
   * key order, each element once. Off by default, so every other caller
   * (the old shell's search, the widget API, ref resolution) is unchanged.
   *
   * @param {string} query The search query.
   * @param {object} [options]
   * @param {boolean} [options.prefix] Match keys that start with the query too
   * @return {string} resultIDs
   */
  search(query, {prefix = false} = {}) {
    // Need to ensure only expressID strings
    const toExpressIds = (results) => {
      results = results.filter((elt) => elt !== null &&
                               elt !== undefined &&
                               typeof elt.expressID === 'number' &&
                               !isNaN(elt.expressID))
      return results.map((elt) => elt.expressID)
    }

    const resultSet = new Set()
    const addAll = (other) => {
      if (other) {
        for (const o of other) {
          resultSet.add(o)
        }
      }
    }

    if (query.startsWith(':') && !query.startsWith('::')) {
      query = `::**[${query.substring(1)}]`
    }

    debug().log(`SearchIndex#search: query rewrite: ${query}`)

    const token = query // TODO(pablo): tokenization
    debug().log('SearchIndex#search: this: ', this)

    addAll(this.eltsByName[token])
    addAll(this.eltsByType[token])

    const lowerToken = token.toLowerCase()
    addAll(this.eltsByName[lowerToken])
    addAll(this.eltsByType[lowerToken])

    addAll(this.eltsByGlobalId[token])
    addAll(this.eltsByExpressId[token])

    addAll(this.eltsByText[token])

    if (prefix && lowerToken !== '') {
      this.addByPrefix(this.eltsByName, lowerToken, addAll)
      this.addByPrefix(this.eltsByType, lowerToken, addAll)
      this.addByPrefix(this.eltsByGlobalId, lowerToken, addAll)
      this.addByPrefix(this.eltsByText, lowerToken, addAll)
    }

    const resultIDs = toExpressIds(Array.from(resultSet))
    debug().log('result IDs: ', resultIDs)
    return resultIDs
  }

  /**
   * @param {string} expressId
   * @return {string} globalId
   */
  getGlobalIdByExpressId(expressId) {
    if (Object.prototype.hasOwnProperty.call(this.eltsByExpressId, expressId)) {
      const set = this.eltsByExpressId[expressId]
      const element = (set.values().next().value)
      if (Object.prototype.hasOwnProperty.call(element, 'GlobalId')) {
        return element['GlobalId'].value
      }
    }
    return undefined
  }

  /**
   * @param {string} globalId
   * @return {string} expressId
   */
  getExpressIdByGlobalId(globalId) {
    if (Object.prototype.hasOwnProperty.call(this.eltsByGlobalId, globalId)) {
      const set = this.eltsByGlobalId[globalId]
      const element = (set.values().next().value)
      if (Object.prototype.hasOwnProperty.call(element, 'expressID')) {
        return element['expressID'].toString()
      }
    }
    return undefined
  }
}
