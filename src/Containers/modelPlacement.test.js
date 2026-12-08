import {sceneUnitOf} from './modelPlacement'


describe('Containers/modelPlacement', () => {
  // #2550: the load report's Bounds line names metres only where the
  // format's scene is in metres.
  it.each([
    ['ifc', 'm'], ['ifczip', 'm'], ['step', 'm'], ['stp', 'm'], ['glb', 'm'], ['gltf', 'm'],
    ['obj', undefined], ['stl', undefined], ['IFCOBJECT', undefined], [undefined, undefined],
  ])('names the scene unit of a %s model %s', (type, unit) => {
    expect(sceneUnitOf({type})).toBe(unit)
  })
})
