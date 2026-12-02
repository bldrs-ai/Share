// A viewer's scene showing one session root, for the tests that pin
// layering.md §7 "2a": everything a load adds to a scene goes under its
// session's root, never into the viewer's scene directly.
import {AmbientLight, Mesh, MeshBasicMaterial, PlaneGeometry, Scene} from 'three'
import ShareIfc from '../viewer/ifc/ShareIfc'
import {createModelRoot} from '../model/loadEvents'
import {SPARK_RENDERER_NAME} from './splats'


/**
 * A scene holding a few objects of the viewer's own (a light, a ground) and
 * a session root, added as ShareViewer#attach adds it at a load's
 * start; and the viewer's real IFC namespace over it, whose registry a load
 * must leave alone (the viewer registers the root's models, slice 2b).
 *
 * @return {{scene: Scene, own: Array<object>, root: object, ifc: ShareIfc}}
 */
export function makeViewerScene() {
  const scene = new Scene()
  const own = [new AmbientLight(), new Mesh(new PlaneGeometry(), new MeshBasicMaterial())]
  own.forEach((obj) => scene.add(obj))
  const root = createModelRoot()
  scene.add(root)
  const ifc = new ShareIfc({items: {ifcModels: [], pickableIfcModels: []}, getScene: () => scene})
  return {scene, own, root, ifc}
}


/**
 * What a load put in the viewer's scene: its children but the viewer's own
 * and a splat's SparkRenderer, which the root's view resources add at attach
 * (loader/splats.js#SPARK_RENDERER_NAME), each by name (or type). The rule
 * holds when this is exactly `[MODEL_ROOT_KEY]`, the root's name.
 *
 * Names rather than the objects: a failing match on three.js objects, whose
 * parent and children refer to each other, crashes the Jest worker that
 * reports it instead of failing the test.
 *
 * @param {Scene} scene
 * @param {Array<object>} own
 * @return {Array<string>}
 */
export function loadAddedToScene(scene, own) {
  return scene.children
    .filter((child) => !own.includes(child) && child.name !== SPARK_RENDERER_NAME)
    .map(nameOf)
}


/**
 * @param {object} obj
 * @return {string} its name, or its type when it has none
 */
export function nameOf(obj) {
  return obj.name || obj.type
}
