import {Object3D} from 'three'
import {assertDefined} from '../utils/assert'
import debug from '../utils/debug'
import {load} from './Loader'


/** Similar to https://github.com/mrdoob/three.js/wiki/JSON-Object-Scene-format-4 */
export default class BLDLoader {
  /**
   * @param {object} viewer
   */
  constructor(viewer) {
    this.viewer = viewer
  }


  /**
   * @param {string|Buffer} data
   * @param {string} basePath
   * @param {object} [options]
   * @param {object} [options.report] the assembly's load reporter
   *   (loadProgress.js#LoadReporter): each nested load's lines (its source,
   *   its model line) go to it, as they did when one reporter served the
   *   page. Their progress events do not, as before.
   * @param {object} [options.engine] the assembly's engine port (layering.md
   *   §4.3): each object acquires through its `child`, under a model key of
   *   its own, so the session holds one lease per object and closing it
   *   releases them all (before slice 1b only the viewer's dispose found
   *   them), and siblings do not supersede each other
   * @param {object} [options.root] the assembly's load root (layering.md
   *   §4.3, `ctx.root`): each object loads under it, as it loaded into the
   *   viewer's scene before slice 2a, and is then moved into the assembly
   * @return {Object3D}
   */
  async parse(data, basePath, {report = null, engine = null, root: loadRoot = null} = {}) {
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
      // loading, so it must not touch the page-level `glbArtifact` slot —
      // neither clearing it (which the generation bump at the top of `load`
      // does) nor publishing its own file, or "Download GLB" on a two-object
      // .bld hands the user whichever object finished last
      // (loader/glbArtifactPublish.js).
      // eslint-disable-next-line no-empty-function
      const subModel = await load(subUrlStr, this.viewer, () => {}, () => {}, () => {}, '', {
        isNestedLoad: true, report, engine: engine?.child?.(subUrlStr) ?? null, root: loadRoot,
      })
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
