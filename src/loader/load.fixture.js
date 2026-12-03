import {load} from './Loader'
import {makeLoadContext} from './loadContext'
import {makeTestState} from './loadState.fixture'


export {makeTestState}


/**
 * `Loader.js#load(source, ctx)` called the way its tests were written before
 * slice 3a flipped the signature (design/tracks/open-t200/layering.md §4.3):
 * the source's fields and the context's, positionally. The one place the
 * old shape maps to the new, so 100-odd call sites keep reading as they did
 * and each says only what its test varies.
 *
 * @param {string|URL} url
 * @param {object|null} viewer `ctx.viewer`
 * @param {Function} onProgress `ctx.hooks.onProgress`
 * @param {boolean} isOpfsAvailable `ctx.env.isOpfsAvailable`
 * @param {Function} setOpfsFile called with every `opfsFile` the load writes
 * @param {string} [accessToken]
 * @param {object} [options] `{isUploadedRoute, onIndexed, onFirstMesh,
 *   signal, report, engine, root, state, recents}`; `state` replaces the
 *   default writer (`makeTestState`), which then does not see `opfsFile`
 * @return {Promise<object>} the model
 */
export function loadForTest(
  url, viewer, onProgress, isOpfsAvailable, setOpfsFile, accessToken = '',
  {
    isUploadedRoute = false, onIndexed = undefined, onFirstMesh = undefined, signal = undefined,
    report = null, engine = null, root = null, state = null, recents = null,
  } = {},
) {
  return load({url, accessToken, isUploadedRoute}, makeLoadContext({
    signal,
    report,
    engine,
    root,
    state: state ?? makeTestState({onOpfsFile: setOpfsFile}),
    env: {isOpfsAvailable, recents},
    hooks: {onProgress, onIndexed, onFirstMesh},
    viewer,
  }))
}
