import {forgetRootModels, modelsOfRoot} from './loadEvents'
import {getMeshMaterials} from './ShareModel'


/**
 * Free everything under a session's root (design/tracks/open-t200/layering.md
 * §4.6, §4.9; slice 2b). The session calls it when its scene goes: at close,
 * and when a new run of the same session starts over its root
 * (`ModelSession#beginLoad`). Before 2b the viewer's dispose freed a root's
 * content, by walking the whole scene (`Containers/viewer.js#disposeViewer`)
 * and the registered models (`IfcContext#dispose`); a viewer now frees only
 * its own things, and the root's are freed here, by the owner of the root.
 *
 * In order:
 * 1. the root leaves whatever it is in (`removeFromParent`): the net for a
 *    root some code left in a scene. The binder detaches it first, on the
 *    session's `closing` (§4.6), so a viewer's attach state is gone already;
 * 2. each recorded model's isolation subsets (`disposeSubsets`), and the
 *    models themselves, even one a hide on the subset path took out of the
 *    root's tree for a while (`modelsOfRoot`);
 * 3. per object: its BVH (on a BatchedMesh, the patched `disposeBoundsTree`
 *    cancels the deferred build first, so it does not go on filling the slots
 *    the dispose empties: deferredBatchedBvh.js#disposeDeferredBatchedBoundsTree;
 *    called, not imported, which keeps the session layer's graph clear of
 *    that module's Sentry import, session/sessionImports.test.js), its geometry, its materials and every texture
 *    they hold (map slots and shader uniforms both), and the object's own
 *    `dispose` where it has one (a BatchedMesh's matrix and colour textures,
 *    an InstancedMesh's, a splat's SplatMesh);
 * 4. the root's per-format view resources, `userData.view.dispose()`;
 * 5. the root is emptied, so a new run fills it from nothing.
 *
 * Everything is disposed once, though shared: three's `dispose` is
 * idempotent, but a material shared by many meshes would dispatch its event
 * once per mesh. Nothing outside the root is touched: a texture or material
 * the viewer shares into the root (a highlight material on a subset) is the
 * viewer's to keep, which is why the binder detaches first and the viewer's
 * detach takes its subsets back out (ShareViewer#detach).
 *
 * After the renderer that uploaded the content is gone (a theme change
 * rebuilds the viewer before the next run frees the root), each `dispose`
 * finds no listener and frees only CPU memory: three's `renderer.dispose()`
 * removed its listeners (three 0.187, `WebGLGeometries.js:188`,
 * `WebGLTextures.js:391`).
 *
 * @param {object|null|undefined} root a session's root (model/loadEvents.js)
 */
export function disposeModelRoot(root) {
  if (!root) {
    return
  }
  root.removeFromParent()
  const seen = new Set()
  const models = modelsOfRoot(root)
  for (const model of models) {
    model.disposeSubsets?.()
  }
  for (const subtree of [root, ...models.filter((model) => !isUnder(model, root))]) {
    // An object with no `traverse` is the auto-mocked three.js some suites
    // load (CadView.test.jsx), where there is nothing to free.
    subtree.traverse?.((obj) => disposeObject(obj, seen, root))
  }
  try {
    root.userData.view?.dispose?.()
  } finally {
    delete root.userData.view
    forgetRootModels(root)
    root.clear()
  }
}


/**
 * @param {object} obj
 * @param {Set<object>} seen what was disposed already
 * @param {object} root not disposed itself: it is the session's, and a Group
 */
function disposeObject(obj, seen, root) {
  if (obj.isBatchedMesh) {
    obj.disposeBoundsTree?.()
  } else if (obj.geometry?.boundsTree) {
    obj.geometry.disposeBoundsTree?.()
  }
  disposeOnce(obj.geometry, seen)
  for (const material of getMeshMaterials(obj)) {
    if (seen.has(material)) {
      continue
    }
    for (const texture of texturesOf(material)) {
      disposeOnce(texture, seen)
    }
    disposeOnce(material, seen)
  }
  if (obj !== root && typeof obj.dispose === 'function') {
    disposeOnce(obj, seen)
  }
}


/**
 * @param {object|null|undefined} disposable
 * @param {Set<object>} seen
 */
function disposeOnce(disposable, seen) {
  if (!disposable || seen.has(disposable) || typeof disposable.dispose !== 'function') {
    return
  }
  seen.add(disposable)
  disposable.dispose()
}


/**
 * Every texture a material holds: its map slots (`map`, `normalMap`, …,
 * whatever three adds next) and a shader material's uniforms (a volume's
 * `Data3DTexture`).
 *
 * @param {object} material
 * @return {Array<object>}
 */
function texturesOf(material) {
  const textures = Object.values(material).filter((value) => value?.isTexture === true)
  for (const uniform of Object.values(material.uniforms ?? {})) {
    if (uniform?.value?.isTexture === true) {
      textures.push(uniform.value)
    }
  }
  return textures
}


/**
 * @param {object} obj
 * @param {object} root
 * @return {boolean} whether `obj` is `root` or below it
 */
function isUnder(obj, root) {
  for (let at = obj; at; at = at.parent) {
    if (at === root) {
      return true
    }
  }
  return false
}
