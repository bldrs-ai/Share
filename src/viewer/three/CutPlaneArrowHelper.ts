import {
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  Vector3,
} from 'three'
import {requestPaint} from './renderDemand'


/**
 * CutPlaneArrowHelper - Helper class for creating arrow helpers for cutting planes.
 */
export default class CutPlaneArrowHelper extends Group {
  material: MeshBasicMaterial
  /**
   * Half the total length, tip to tip, along local +y: where the arrow's
   * axis ends, which arrowFade.js measures the pointer against.
   */
  halfLength: number

  /**
   * @param direction - The direction of the arrow.
   * @param color - The color of the arrow.
   * @param length - Total arrow length.
   * @param headLength - The length of each arrow head.
   * @param headWidth - The width of each arrow head.
   * @param shaftRadius - The radius of the arrow shaft.
   */
  constructor(
    direction: Vector3,
    color = 0x0000ff,
    // length 2 (was 1): a longer arrow is easier to grab and matches the
    // pre-5d.2 fork gizmo's reach. The shaft auto-fits between the heads
    // (shaftHeight = length - 2*headLength), so doubling length lengthens
    // the shaft while the heads keep their absolute size.
    length = 2,
    // Large, chunky heads (relative to the thin shaft) for visibility —
    // restores the pre-5d.2 fork-gizmo look. headLength/headWidth were
    // 0.1/0.05 ("too small arrow ends").
    headLength = 0.25,
    headWidth = 0.16,
    shaftRadius = 0.02,
  ) {
    super()
    this.name = 'CutPlaneArrowHelper'
    this.halfLength = length / 2

    const normalizedDirection = direction.clone().normalize()

    this.material = new MeshBasicMaterial({color})

    const shaftHeight = Math.max(length - (headLength * 2), 0)
    const shaftGeometryHeight = Math.max(shaftHeight, MIN_SHAFT_HEIGHT)
    const shaftGeometry = new CylinderGeometry(shaftRadius, shaftRadius, shaftGeometryHeight, SHAFT_RADIAL_SEGMENTS)
    const shaft = new Mesh(shaftGeometry, this.material)
    this.add(shaft)

    const headGeometry = new ConeGeometry(headWidth / 2, headLength, HEAD_RADIAL_SEGMENTS)
    const halfHeadLength = headLength / 2
    const headOffset = (shaftHeight / 2) + halfHeadLength
    const head = new Mesh(headGeometry, this.material)
    head.position.y = headOffset
    this.add(head)

    const tail = new Mesh(headGeometry.clone(), this.material)
    tail.rotation.x = Math.PI
    tail.position.y = -headOffset
    this.add(tail)

    /*
    const debugSphereGeometry = new SphereGeometry(pickingRadius, HEAD_RADIAL_SEGMENTS, HEAD_RADIAL_SEGMENTS)
    const debugSphere = new Mesh(debugSphereGeometry, this.material.clone())
    debugSphere.material.transparent = true
    debugSphere.material.opacity = 0.25
    debugSphere.name = 'CutPlaneArrowHelperDebugSphere'
    this.add(debugSphere)
    */
    const defaultDirection = new Vector3(0, 1, 0)
    const quaternion = new Quaternion().setFromUnitVectors(defaultDirection, normalizedDirection)
    this.applyQuaternion(quaternion)
  }

  /**
   * Sets the color of the arrow.
   *
   * @param color - The color to set.
   */
  setColor(color: number) {
    this.material.color.setHex(color)
    // A colour is no change the render-on-demand hooks see (renderDemandHooks.js).
    requestPaint()
  }

  /**
   * Free the arrow's geometries and its material, once it is out of the
   * scene for good (MeshClipper#deletePlane, #deleteAllPlanes). With a viewer
   * per open the renderer's own dispose freed them; with one viewer for the
   * page (open-t200 slice 2d) each plane's arrow would stay on the GPU.
   */
  dispose() {
    this.traverse((object) => {
      (object as Mesh).geometry?.dispose()
    })
    this.material.dispose()
  }
}


const MIN_SHAFT_HEIGHT = 0.001
const SHAFT_RADIAL_SEGMENTS = 16
const HEAD_RADIAL_SEGMENTS = 32
