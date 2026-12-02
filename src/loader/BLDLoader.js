import {Object3D} from 'three'
import {assertDefined} from '../utils/assert'
import debug from '../utils/debug'
import {load} from './Loader'
import {makeLoadContext} from './loadContext'


/** Similar to https://github.com/mrdoob/three.js/wiki/JSON-Object-Scene-format-4 */
export default class BLDLoader {
  /**
   * @param {object} viewer the viewer the assembly's load was given; its
   *   nested loads take it from the load's context (`ctx.child`)
   */
  constructor(viewer) {
    this.viewer = viewer
  }


  /**
   * @param {string|Buffer} data
   * @param {string} basePath
   * @param {object} [options]
   * @param {object} [options.ctx] the assembly's load context (layering.md
   *   §4.3). Each object loads with its `child` (loadContext.js): the
   *   assembly's reporter, which takes each nested load's lines (its source,
   *   its model line) but not its progress events, as before; an engine port
   *   under a model key of the object's own, so the session holds one lease
   *   per object and closing it releases them all, and siblings do not
   *   supersede each other; the assembly's root, which each object loads
   *   under before it is moved into the assembly; and a state writer that
   *   drops everything, so an object never clears or publishes the
   *   assembly's GLB artifact (loader/glbArtifactPublish.js)
   * @return {Object3D}
   */
  async parse(data, basePath, {ctx = null} = {}) {
    const loadCtx = ctx ?? makeLoadContext({viewer: this.viewer})
    assertDefined(data)
    const model = JSON.parse(data)
    const root = new Object3D
    // Model's base overrides system hint
    if (model.base) {
      basePath = model.base
    }
    if (model.scale) {
      root.scale.setScalar(model.scale)
    }
    debug().log(`BLDLoader#parse: basePath(${basePath}), data:`, data)

    for (const objRef of model.objects) {
      // TODO(pablo):
      if (basePath && basePath.startsWith('blob:')) {
        basePath = basePath.substring('blob:'.length)
      }
      const subUrl = basePath ? new URL(objRef.href, basePath) : new URL(objRef.href)
      // TODO(pablo): error handling
      const subUrlStr = subUrl.toString()
      debug().log('subUrlStr', subUrlStr, 'should be from these:', objRef.href, basePath)
      // A NESTED load: this object renders into the assembly the caller is
      // loading, so its context's state writer drops what it writes: neither
      // clearing the `glbArtifact` slot (which the top of `load` does) nor
      // publishing its own file, or "Download GLB" on a two-object .bld
      // would hand the user whichever object finished last.
      const subModel = await load({url: subUrlStr}, loadCtx.child({root: loadCtx.root, modelKey: subUrlStr}))
      debug().log('adding submodel:', subModel)
      root.add(subModel)

      if (objRef.pos) {
        if (objRef.pos.length !== 3) {
          continue
        }
        subModel.position.set(objRef.pos[0], objRef.pos[1], objRef.pos[2])
      }

      // Object scale property overrides base
      if (objRef.scale) {
        subModel.scale.setScalar(objRef.scale)
      } else if (model.objScale) {
        subModel.scale.setScalar(model.objScale)
      }
    }
    debug().log('BLDLoader#parse: returning root:', root)
    return root
  }
}
