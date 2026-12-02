/* eslint-disable no-magic-numbers */
import {Box3, Vector3} from 'three'
import {SMALL_MODEL_EXTENT, groundYFor, walkScaleFor} from './walkScale'


describe('viewer/walk/walkScale', () => {
  const boxOf = (min, max) => new Box3(new Vector3(...min), new Vector3(...max))

  it('walks IFC at human size, whatever its extent', () => {
    expect(walkScaleFor(boxOf([0, 0, 0], [0.1, 0.1, 0.1]), true)).toBe(1)
  })

  it('scales the walker down to a small part', () => {
    expect(walkScaleFor(boxOf([0, 0, 0], [0.05, 0.02, 0.01]), false)).toBeCloseTo(0.05 / SMALL_MODEL_EXTENT, 9)
  })

  it('leaves a large model and a missing box at scale 1', () => {
    expect(walkScaleFor(boxOf([0, 0, 0], [40, 5, 5]), false)).toBe(1)
    expect(walkScaleFor(null, false)).toBe(1)
    expect(walkScaleFor(new Box3(), false)).toBe(1)
  })

  it('stands on y=0 where the model spans it, else on its lowest point', () => {
    expect(groundYFor(boxOf([-1, -3, -1], [1, 10, 1]))).toBe(0)
    expect(groundYFor(boxOf([-1, 2, -1], [1, 10, 1]))).toBe(2)
    expect(groundYFor(boxOf([-1, -8, -1], [1, -2, 1]))).toBe(-8)
    expect(groundYFor(null)).toBe(0)
  })
})
