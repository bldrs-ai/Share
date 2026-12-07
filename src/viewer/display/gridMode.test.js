/* eslint-disable no-magic-numbers */
import {Matrix4, Raycaster, Scene, Vector3} from 'three'
import {
  createGridOverlay,
  fetchGridAxes,
  gridAxisCount,
  gridFrameOf,
  gridLinePositions,
  gridOrDefault,
  gridOverlayIn,
  modelCanFetchGrid,
  modelOffersGrid,
  showGridOverlay,
  validGridRecords,
} from './gridMode'
import {requestPaint} from '../three/renderDemand'


jest.mock('../three/renderDemand', () => ({requestPaint: jest.fn()}))


// conway's A for a millimetre model near the origin: scale(1/1000) * the
// Z-up -> Y-up NormalizeMat, no recentre (column-major).
const MM_TO_M_Y_UP = [
  0.001, 0, 0, 0,
  0, 0, -0.001, 0,
  0, 0.001, 0, 0,
  0, 0, 0, 1,
]

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]


/**
 * One grid with a three-point U axis and a two-point V axis, in authored
 * (mm, Z-up) coordinates.
 *
 * @return {Array<object>} conway GridAxes records
 */
function records() {
  return [{
    expressID: 100,
    globalId: 'g',
    name: 'Grid',
    skippedAxes: 0,
    axes: [
      {expressID: 110, tag: 'A', family: 'U', points: [1000, 2000, 0, 1000, 7000, 0, 1000, 12000, 0]},
      {expressID: 130, tag: '1', family: 'V', points: [2000, 2000, 0, -3000, 2000, 0]},
    ],
  }]
}


/**
 * A model double carrying what a fresh IFC parse leaves on one: the engine
 * and the frame stamps.
 *
 * @param {object} [options]
 * @return {object}
 */
function modelDouble({
  gridAxes = jest.fn(() => Promise.resolve(records())),
  capability = true,
  closed = false,
  applied = MM_TO_M_Y_UP,
  offset,
} = {}) {
  const userData = {}
  if (applied !== undefined) {
    userData.appliedCoordination = applied
  }
  if (offset !== undefined) {
    userData.coordinationOffset = offset
  }
  return {
    userData,
    matrixWorld: new Matrix4(),
    updateWorldMatrix: jest.fn(),
    engine: {capabilities: {gridAxes: capability}, closed, gridAxes},
  }
}


/**
 * @param {Float32Array} positions
 * @return {Array<Array<number>>} xyz triples, rounded off float32 noise
 */
function triples(positions) {
  const out = []
  for (let i = 0; i < positions.length; i += 3) {
    out.push([positions[i], positions[i + 1], positions[i + 2]].map((v) => (Math.round(v * 1e4) / 1e4) + 0))
  }
  return out
}


describe('viewer/display/gridMode', () => {
  beforeEach(() => requestPaint.mockClear())

  // #2535: off by default.
  it('is off by default: only an explicit true shows the grid', () => {
    expect(gridOrDefault(undefined)).toBe(false)
    expect(gridOrDefault('1')).toBe(false)
    expect(gridOrDefault(false)).toBe(false)
    expect(gridOrDefault(true)).toBe(true)
  })

  describe('gridLinePositions', () => {
    it('maps authored points through A, as the meshes are, one segment per polyline edge', () => {
      const positions = gridLinePositions(records(), {applied: MM_TO_M_Y_UP, offset: [0, 0, 0]})
      // mm -> m, then (x, y, z) -> (x, z, -y). The 3-point axis is two
      // segments, the 2-point one is one: three segments, six points.
      expect(triples(positions)).toEqual([
        [1, 0, -2], [1, 0, -7],
        [1, 0, -7], [1, 0, -12],
        [2, 0, -2], [-3, 0, -2],
      ])
    })

    it('subtracts Share\'s own backstop offset after A', () => {
      const positions = gridLinePositions(records(), {applied: MM_TO_M_Y_UP, offset: [1, 0, -2]})
      expect(triples(positions)[0]).toEqual([0, 0, 0])
    })

    it('composes a georeferenced recentre in float64, before the float32 store', () => {
      // An LV95-scale easting: in float32 2600000.25 would round to 2600000.
      const recentred = [...IDENTITY]
      recentred[12] = -2600000
      const grid = [{axes: [{points: [2600000.25, 0, 0, 2600001.25, 0, 0]}]}]
      const positions = gridLinePositions(grid, {applied: recentred, offset: [0, 0, 0]})
      expect(positions[0]).toBe(0.25)
      expect(positions[3]).toBe(1.25)
    })
  })

  describe('validGridRecords', () => {
    it('drops axes that are not finite polylines, and grids left with none', () => {
      const valid = validGridRecords([
        {expressID: 1, axes: [
          {points: [0, 0, 0, 1, 0, 0]},
          {points: [0, 0, 0, NaN, 0, 0]},
          {points: [0, 0, 0]},
          {points: [0, 0, 0, 1, 0]},
          {points: 'no'},
        ]},
        {expressID: 2, axes: [{points: [0, 0, 0]}]},
        {expressID: 3},
        null,
      ])
      expect(valid.map((grid) => grid.expressID)).toEqual([1])
      expect(gridAxisCount(valid)).toBe(1)
      expect(validGridRecords(undefined)).toEqual([])
    })
  })

  describe('modelCanFetchGrid / gridFrameOf', () => {
    it('needs an open engine that serves grids, and the frame stamp', () => {
      expect(modelCanFetchGrid(modelDouble())).toBe(true)
      expect(modelCanFetchGrid(modelDouble({capability: false}))).toBe(false)
      expect(modelCanFetchGrid(modelDouble({closed: true}))).toBe(false)
      // A GLB cache hit keeps the stamp but has no engine.
      expect(modelCanFetchGrid({...modelDouble(), engine: null})).toBe(false)
      expect(modelCanFetchGrid(modelDouble({applied: null}))).toBe(false)
      expect(modelCanFetchGrid(modelDouble({applied: [1, 2, 3]}))).toBe(false)
      expect(modelCanFetchGrid(null)).toBe(false)
    })

    it('reads an absent offset as zero and refuses a garbage one', () => {
      expect(gridFrameOf(modelDouble()).offset).toEqual([0, 0, 0])
      expect(gridFrameOf(modelDouble({offset: [1, 2, 3]})).offset).toEqual([1, 2, 3])
      expect(gridFrameOf(modelDouble({offset: [1, NaN, 3]})).offset).toEqual([0, 0, 0])
    })
  })

  describe('fetchGridAxes', () => {
    it('reads the engine once per model, however often it is asked', async () => {
      const model = modelDouble()
      const [first, second] = await Promise.all([fetchGridAxes(model), fetchGridAxes(model)])
      expect(await fetchGridAxes(model)).toBe(first)
      expect(second).toBe(first)
      expect(model.engine.gridAxes).toHaveBeenCalledTimes(1)
      expect(gridAxisCount(first)).toBe(2)
    })

    it('answers [] without asking a model that can\'t fetch', async () => {
      const model = modelDouble({capability: false})
      expect(await fetchGridAxes(model)).toEqual([])
      expect(model.engine.gridAxes).not.toHaveBeenCalled()
    })

    it('turns a failed read into no grid, warning without the error\'s text', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
      try {
        const model = modelDouble({gridAxes: () => Promise.reject(new TypeError('C:/private/model.ifc'))})
        expect(await fetchGridAxes(model)).toEqual([])
        expect(warn).toHaveBeenCalledWith('Grid axes could not be read:', 'TypeError')
        expect(JSON.stringify(warn.mock.calls)).not.toContain('private')
      } finally {
        warn.mockRestore()
      }
    })

    it('marks a model whose read found no axis as offering no grid', async () => {
      const gridlessModel = modelDouble({gridAxes: () => Promise.resolve([])})
      expect(modelOffersGrid(gridlessModel)).toBe(true)
      await fetchGridAxes(gridlessModel)
      expect(modelOffersGrid(gridlessModel)).toBe(false)
      const model = modelDouble()
      await fetchGridAxes(model)
      expect(modelOffersGrid(model)).toBe(true)
    })

    it('checks the engine\'s reply', async () => {
      const model = modelDouble({gridAxes: () => Promise.resolve([{axes: [{points: [0, 0, 0, Infinity, 0, 0]}]}])})
      expect(await fetchGridAxes(model)).toEqual([])
    })
  })

  describe('the overlay', () => {
    it('is nothing without a frame or without an axis', () => {
      expect(createGridOverlay(modelDouble({applied: null}), records())).toBeNull()
      expect(createGridOverlay(modelDouble(), [])).toBeNull()
    })

    it('is one LineSegments, out of framing, placed by the model\'s matrix', () => {
      const model = modelDouble()
      model.matrixWorld.makeTranslation(5, 0, 0)
      const overlay = createGridOverlay(model, records())
      expect(overlay.isLineSegments).toBe(true)
      expect(overlay.userData).toEqual({isGridOverlay: true})
      expect(overlay.geometry.attributes.position.count).toBe(6)
      expect(overlay.matrixAutoUpdate).toBe(false)
      // The grey asked for, under any look's tone mapping.
      expect(overlay.material.toneMapped).toBe(false)
      expect(overlay.matrix.elements[12]).toBe(5)
    })

    it('can never be picked, even by a ray straight along one of its lines', () => {
      const overlay = createGridOverlay(modelDouble(), records())
      overlay.updateMatrixWorld(true)
      // Axis "1" runs along x at y = 0, z = -2 in the rendered frame.
      const raycaster = new Raycaster(new Vector3(0, 0, -2), new Vector3(1, 0, 0))
      raycaster.params.Line.threshold = 1
      expect(raycaster.intersectObject(overlay, true)).toEqual([])
    })

    it('goes into the scene and out again, freed, asking for a paint each way', () => {
      const scene = new Scene()
      const overlay = createGridOverlay(modelDouble(), records())
      const dispose = jest.spyOn(overlay.geometry, 'dispose')
      const remove = showGridOverlay(scene, overlay)
      expect(gridOverlayIn(scene)).toBe(overlay)
      expect(requestPaint).toHaveBeenCalledTimes(1)
      remove()
      expect(gridOverlayIn(scene)).toBeUndefined()
      expect(dispose).toHaveBeenCalled()
      expect(requestPaint).toHaveBeenCalledTimes(2)
    })
  })
})
