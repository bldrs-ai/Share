import {glbInfo} from '../utils/glbLog'


/**
 * Publishing the `glbArtifact` field: the OPFS file the Export section
 * downloads (design/new/glb-export-premium.md §1.2).
 *
 * TWO producers write it, both of which can outlive the load that started
 * them:
 *
 * - the cache writer (`glbExport.js#exportAndCacheGlb`), fire-and-forget and
 *   idle-scheduled, so it commonly finishes seconds after `load()` returned;
 * - the cache reader (`Loader.js#tryLoadCachedGlb`), which awaits OPFS.
 *
 * Both publish through their load's state writer (`ctx.state`,
 * design/tracks/open-t200/layering.md §4.3), which writes the load's own
 * session's state and drops the write once the run is not current: the user
 * left the model, or a new run of it began. So a writer that finishes after
 * an in-app switch can never hand model B's "Download GLB" model A's file,
 * and a `.bld` assembly's objects, whose nested state writer drops
 * everything (`loadContext.js#child`), never clear or publish the slot the
 * assembly's own load owns. That replaced the page-wide generation counter
 * and its `NESTED_LOAD_GENERATION` sentinel (open-t200 slice 3a).
 */


/**
 * Clear the slot at the start of a load: whatever the previous run left is
 * not this load's artifact. Before anything can fail or return early, so the
 * Export section never offers a download of the model the user just left.
 *
 * @param {object} state the load's state writer (`ctx.state`)
 */
export function beginGlbArtifactLoad(state) {
  state.set({glbArtifact: null})
}


/**
 * Publish an artifact descriptor, unless the load that produced it is no
 * longer current.
 *
 * @param {object} state the producing load's state writer (`ctx.state`)
 * @param {object} artifact `{cacheKeyArgs, schemaVer, writtenAt, kindLabel}`
 * @return {boolean} whether the slot was set
 */
export function publishGlbArtifact(state, artifact) {
  const isPublished = state.set({glbArtifact: artifact})
  if (!isPublished) {
    glbInfo('artifact: not publishing (its load is no longer current, or is a nested load)')
  }
  return isPublished
}
