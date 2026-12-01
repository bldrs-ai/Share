// The OPFS ordering contract (design/tracks/open-t200/layering.md §4.7): every
// OPFS write, remove or re-stage of an entry first waits until every engine
// holding that entry has closed. An engine reading its model through a sync
// access handle locks the entry against removal and rewriting (engine-worker.md
// §7 step 4); before this gate such a write met the lock, and the load fell
// back to the network.
//
// Enforced in one place, the mutators of OPFS/utils.js, which await
// `entryFree(key)` before they post to the OPFS worker
// (entryGate.test.js lists them). The engine host registers the gate at
// construction (engine/EngineHost.js), so this base module imports nothing
// from the engine layer.
//
// An entry key is a path prefix under the OPFS root, as the engine knows its
// entry (engineSources.js#locateOpfsEntry's `/`-joined path): a GitHub model
// is `owner/repo/branch/path/to/file.ifc.<commit>`, so a mutator that knows
// only the owner, repo, branch and file passes `owner/repo/branch/path/to/file.ifc`
// and matches every version; an upload is its root-level `<uuid>.<ext>`; the
// empty key is every entry (Clear cache).

let gate = null


/**
 * Install the gate, or remove it with null (tests).
 *
 * @param {function(string): Promise<void>|null} fn `(entryKey) => Promise`
 */
export function setEntryGate(fn) {
  gate = typeof fn === 'function' ? fn : null
}


/**
 * Wait until no engine holds an entry under `entryKey`. Resolves at once when
 * no gate is set (tests, Node), and never rejects: a gate that fails lets the
 * write go ahead, which is what happened before the gate existed (it meets the
 * lock, and the caller's fallback runs).
 *
 * @param {string} entryKey a path prefix under the OPFS root; '' for all
 * @return {Promise<void>}
 */
export async function entryFree(entryKey) {
  if (gate === null) {
    return
  }
  try {
    await gate(String(entryKey ?? ''))
  } catch (e) {
    console.warn('[opfs] entry gate failed; writing anyway:', e?.message ?? e)
  }
}


/**
 * The entry key of a GitHub-shaped model, every version of it.
 *
 * @param {string} owner
 * @param {string} repo
 * @param {string} branch
 * @param {string} filePath the path inside the repo
 * @return {string}
 */
export function modelEntryKey(owner, repo, branch, filePath) {
  const path = String(filePath ?? '').replace(/^\/+/, '')
  return `${owner}/${repo}/${branch}/${path}`
}
