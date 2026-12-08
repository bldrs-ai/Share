/* eslint-disable no-magic-numbers */
// A loaded IFC-shaped model for the Assist view-tool suites, built from the
// production pieces wherever Jest can run them: the batched geometry comes
// from `flatMeshToBatchedModel` + `decorateBatchMeshes` (as a Conway-direct
// load builds it), hide / isolate run through a real IfcIsolator over it (so
// visibility is the per-instance mask a user's click produces), the store is
// the real zustand store, the SearchIndex is real and indexed from the tree,
// and `elementTypesMap` comes from `groupElementsByTypes`. What's doubled is
// what jsdom can't host: the Conway property API (entities and psets below,
// in the shapes Conway's compat surface returns), the renderer, and the
// camera-controls instance.
import {Group, Matrix4, Quaternion, Vector3} from 'three'
import SearchIndex from '../search/SearchIndex'
import useStore from '../store/useStore'
import {storeStatePort} from '../store/statePort'
import {groupElementsByTypes} from '../utils/ifc'
import {decorateBatchMeshes} from '../model/buildBatchedConwayModel'
import {SHAPE_ID, SPACING, unitTriangleApi} from '../model/batchedModel.fixture'
import {flatMeshToBatchedModel} from '../model/flatMeshToBatchedModel'
import IfcIsolator from '../viewer/three/IfcIsolator'


/** Products with geometry, in emission order (= batch id). */
export const PRODUCTS = [100, 101, 102, 103, 200, 201, 202]

/**
 * A GlobalId per node: 22 characters of IFC's base-64 alphabet. The `_` ends
 * the id, so `G1_…` and `G100_…` can't pad into the same string.
 *
 * @param {number} id
 * @return {string}
 */
export function globalIdOf(id) {
  return `G${id}_`.padEnd(22, 'A')
}


/**
 * @param {number} expressID
 * @param {string} type
 * @param {string} name
 * @param {Array<object>} [children]
 * @return {object} a NavTree node, shaped as Conway's 'names' spatial walk
 */
function node(expressID, type, name, children = []) {
  return {
    expressID,
    type,
    Name: {type: 1, value: name},
    GlobalId: {type: 1, value: globalIdOf(expressID)},
    children,
  }
}


/**
 * Project 1 › Site 2 › Building 3 › Level 1 (10) and Level 2 (20):
 *
 *   Level 1: Wall A 100, Wall B 101, Window 1 102, Window 2 103
 *   Level 2: Wall C 200, Window 3 201, Front Door 202
 *
 * @return {object} the spatial tree root
 */
export function makeTree() {
  return node(1, 'IFCPROJECT', 'Proj', [
    node(2, 'IFCSITE', 'Site', [
      node(3, 'IFCBUILDING', 'Bldg', [
        node(10, 'IFCBUILDINGSTOREY', 'Level 1', [
          node(100, 'IFCWALL', 'Wall A'),
          node(101, 'IFCWALL', 'Wall B'),
          node(102, 'IFCWINDOW', 'Window 1'),
          node(103, 'IFCWINDOW', 'Window 2'),
        ]),
        node(20, 'IFCBUILDINGSTOREY', 'Level 2', [
          node(200, 'IFCWALL', 'Wall C'),
          node(201, 'IFCWINDOW', 'Window 3'),
          node(202, 'IFCDOOR', 'Front Door'),
        ]),
      ]),
    ]),
  ])
}


/**
 * The entities `getItemProperties` serves. Wall A carries a typed array
 * among its attributes — the shape a geometry-bearing field would have —
 * so a summarizer that passed raw values through would put it in a result.
 *
 * @return {object} express id → entity
 */
function makeEntities() {
  const wrap = (value) => ({type: 1, value})
  return {
    100: {
      expressID: 100, type: 'IFCWALL', GlobalId: wrap(globalIdOf(100)), Name: wrap('Wall A'),
      ObjectPlacement: {type: 5, value: 500}, Tag: wrap('W\\X2\\00E9\\X0\\-A'),
      Position: new Float32Array([1, 2, 3]),
    },
    102: {
      expressID: 102, type: 'IFCWINDOW', GlobalId: wrap(globalIdOf(102)), Name: wrap('Window 1'),
      OverallHeight: {type: 4, value: 1.2}, Description: wrap('x'.repeat(500)),
    },
    600: {
      expressID: 600, type: 'IFCPROPERTYSET', Name: wrap('Pset_WindowCommon'),
      HasProperties: [{type: 5, value: 601}, {type: 5, value: 602}, {type: 5, value: 999}],
    },
    601: {expressID: 601, Name: wrap('IsExternal'), NominalValue: {type: 3, value: true}},
    602: {expressID: 602, Name: wrap('ThermalTransmittance'), NominalValue: {type: 4, value: 1.4}},
    610: {
      expressID: 610, type: 'IFCELEMENTQUANTITY', Name: wrap('Qto_WindowBaseQuantities'),
      Quantities: [{type: 5, value: 611}],
    },
    611: {expressID: 611, Name: wrap('Area'), AreaValue: {type: 4, value: 2.5}},
  }
}


/**
 * @param {number} x
 * @return {Array<number>} column-major translation matrix
 */
function translateX(x) {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]
}


/**
 * @return {object} the model root: a Group around the decorated batch, with
 *   the model API the viewer and Properties panel use
 */
export function makeModel() {
  const flatMeshes = PRODUCTS.map((expressID, i) => ({
    expressID,
    geometries: [{
      geometryExpressID: SHAPE_ID,
      flatTransformation: translateX(i * SPACING),
      color: {x: 0.5, y: 0.5, z: 0.5, w: 1},
    }],
  }))
  const {batches} = flatMeshToBatchedModel(flatMeshes, unitTriangleApi(), 0)
  decorateBatchMeshes(batches)
  const model = new Group()
  batches.forEach(({mesh}) => model.add(mesh))
  const tree = makeTree()
  const entities = makeEntities()
  const psets = {102: [entities[600], entities[610]]}
  model.format = 'ifc'
  model.getSpatialStructure = () => Promise.resolve(tree)
  model.getItemProperties = (id) => Promise.resolve(entities[id] ?? null)
  model.getPropertySets = (id) => Promise.resolve(psets[id] ?? [])
  return {model, tree, batch: batches[0].mesh}
}


/** Products the measure fixture places: 100, 101, 102 (Level 1), 200 (Level 2). */
export const MEASURE_PRODUCTS = [100, 101, 102, 200]

// Conway geometry ids of the measure fixture's two shapes.
const CUBE_SHAPE = 1
const OPEN_BOX_SHAPE = 2

// Each cube face as a quad whose first three corners wind counter-clockwise
// seen from outside, so the signed volume is positive and every edge has its
// opposite once (a closed, consistently wound mesh).
const CUBE_FACES = {
  top: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
  bottom: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]],
  right: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
  left: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
  back: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
  front: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
}


/**
 * @param {Array<string>} faces which of CUBE_FACES to emit
 * @return {object} `{verts, indices}` for a unit cube with those faces, each
 *   face its own four vertices (a triangulation does not share corners
 *   across faces, so measuring must weld them)
 */
function cubeGeometry(faces) {
  const verts = []
  const indices = []
  for (const face of faces) {
    const base = verts.length / 6
    for (const corner of CUBE_FACES[face]) {
      verts.push(...corner, 0, 0, 0)
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  return {verts: new Float32Array(verts), indices: new Uint32Array(indices)}
}


/** @return {object} a mock Conway IfcAPI serving the closed cube and an open box */
function cubeApi() {
  const shapes = {
    [CUBE_SHAPE]: cubeGeometry(Object.keys(CUBE_FACES)),
    [OPEN_BOX_SHAPE]: cubeGeometry(['bottom', 'right', 'left', 'back', 'front']),
  }
  return {
    GetGeometry: (_modelID, id) => (shapes[id] ? {
      GetVertexData: () => id,
      GetIndexData: () => id,
      GetVertexDataSize: () => shapes[id].verts.length,
      GetIndexDataSize: () => shapes[id].indices.length,
    } : null),
    GetVertexArray: (id) => shapes[id].verts,
    GetIndexArray: (id) => shapes[id].indices,
  }
}


/**
 * @param {Array<number>} position
 * @param {number} rotateZ radians
 * @param {Array<number>} scale
 * @return {Array<number>} column-major placement matrix
 */
function placement(position, rotateZ, scale) {
  return new Matrix4().compose(
    new Vector3(...position),
    new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), rotateZ),
    new Vector3(...scale)).toArray()
}


/**
 * The units a project states, in the shapes Conway's property API returns
 * them: an IfcSIUnit, a prefixed IfcSIUnit, or an IfcConversionBasedUnit
 * (feet) with its IfcMeasureWithUnit. Ids from 2000.
 *
 * @param {string} units 'm', 'mm' (a milli prefix, area and volume implied
 *   from it), 'mm-prefixed' (milli on all three) or 'ft' (conversion-based length, area and volume)
 * @return {{entities: object, factors: object}} entities by id, and the
 *   factor each kind's raw value is multiplied by to get SI
 */
function unitEntities(units) {
  const wrap = (value, type = 1) => ({type, value})
  const ref = (value) => ({type: 5, value})
  // The pre-conway#790 layout of an IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)
  // (ifcQuantities.js `siUnitFields`): one attribute early, `Name` absent. GLB
  // artifacts cached by older engines can still carry it. And, as for every
  // entity it returns, `type` is the numeric type code, never a name.
  const si = (id, unitType, name, prefix = null) => ({
    expressID: id, type: 448429030, Dimensions: wrap(unitType, 3), UnitType: prefix ? wrap(prefix, 3) : null,
    Prefix: wrap(name, 3),
  })
  const conversion = (id, unitType, name, factor, measureId, siId, siName, siType) => ({
    [id]: {expressID: id, type: 2889183280, UnitType: wrap(unitType, 3), Name: wrap(name),
      ConversionFactor: ref(measureId)},
    [measureId]: {expressID: measureId, type: 2415094496, ValueComponent: wrap(factor, 4),
      UnitComponent: ref(siId)},
    [siId]: si(siId, siType, siName),
  })
  const FOOT = 0.3048
  if (units === 'mm') {
    return {
      entities: {2000: {expressID: 2000, type: 180925521, Units: [ref(2001)]},
        2001: si(2001, 'LENGTHUNIT', 'METRE', 'MILLI')},
      factors: {length: 1e-3, area: 1e-6, volume: 1e-9},
    }
  }
  if (units === 'mm-prefixed') {
    // Prefixes on the area and volume units themselves: (10^-3)^2 and ^3.
    return {
      entities: {
        2000: {expressID: 2000, type: 180925521, Units: [ref(2001), ref(2002), ref(2003)]},
        2001: si(2001, 'LENGTHUNIT', 'METRE', 'MILLI'),
        2002: si(2002, 'AREAUNIT', 'SQUARE_METRE', 'MILLI'),
        2003: si(2003, 'VOLUMEUNIT', 'CUBIC_METRE', 'MILLI'),
      },
      factors: {length: 1e-3, area: 1e-6, volume: 1e-9},
    }
  }
  if (units === 'ft') {
    return {
      entities: {
        2000: {expressID: 2000, type: 180925521, Units: [ref(2001), ref(2002), ref(2003)]},
        ...conversion(2001, 'LENGTHUNIT', 'FOOT', FOOT, 2010, 2011, 'METRE', 'LENGTHUNIT'),
        ...conversion(2002, 'AREAUNIT', 'SQUARE FOOT', FOOT ** 2, 2020, 2021, 'SQUARE_METRE', 'AREAUNIT'),
        ...conversion(2003, 'VOLUMEUNIT', 'CUBIC FOOT', FOOT ** 3, 2030, 2031, 'CUBIC_METRE', 'VOLUMEUNIT'),
      },
      factors: {length: FOOT, area: FOOT ** 2, volume: FOOT ** 3},
    }
  }
  return {
    entities: {
      2000: {expressID: 2000, type: 180925521, Units: [ref(2001), ref(2002), ref(2003)]},
      2001: si(2001, 'LENGTHUNIT', 'METRE'),
      2002: si(2002, 'AREAUNIT', 'SQUARE_METRE'),
      2003: si(2003, 'VOLUMEUNIT', 'CUBIC_METRE'),
    },
    factors: {length: 1, area: 1, volume: 1},
  }
}


/**
 * The model for the analysis tools (`model.measure`, `model.quantities`,
 * `model.spatial`): the IFC tree of {@link makeTree}, real batched geometry
 * of known solids, and quantity sets in the project's units.
 *
 * Geometry (hand-computed expectations in analysisTools.test.js):
 *   Wall A 100  unit cube scaled 2×1×3, turned 90° about Z, moved to x=5
 *   Wall B 101  unit cube scaled (-2, 2, 2): a mirror, a 2 m cube
 *   Window 1 102 a unit cube missing its top face: an open mesh
 *   Wall C 200  two unit cubes, at x = 40 and x = 50
 *   Window 2 103, Window 3 201, Front Door 202 have no geometry
 *
 * Quantities (SI values; stored in the project's units): Wall A NetSideArea 6,
 * NetVolume 6, Length 2; Wall B NetSideArea 8, NetVolume 8; Wall C
 * NetSideArea 2. Window 1 carries a property set and no quantities.
 *
 * @param {object} [opts]
 * @param {string} [opts.units] 'm' (default), 'mm' or 'ft'
 * @param {boolean} [opts.quantities] false builds a model with no quantity sets
 * @return {object} `{model, tree, batch}`, as {@link makeModel}
 */
export function makeMeasureModel({units = 'm', quantities = true} = {}) {
  const placements = [
    [100, CUBE_SHAPE, placement([5, 0, 0], Math.PI / 2, [2, 1, 3])],
    [101, CUBE_SHAPE, placement([20, 0, 0], 0, [-2, 2, 2])],
    [102, OPEN_BOX_SHAPE, placement([30, 0, 0], 0, [1, 1, 1])],
    [200, CUBE_SHAPE, placement([40, 0, 0], 0, [1, 1, 1])],
    [200, CUBE_SHAPE, placement([50, 0, 0], 0, [1, 1, 1])],
  ]
  const flatMeshes = placements.map(([expressID, shape, flatTransformation]) => ({
    expressID,
    geometries: [{
      geometryExpressID: shape,
      flatTransformation,
      color: {x: 0.5, y: 0.5, z: 0.5, w: 1},
    }],
  }))
  const {batches} = flatMeshToBatchedModel(flatMeshes, cubeApi(), 0)
  decorateBatchMeshes(batches)
  const model = new Group()
  batches.forEach(({mesh}) => model.add(mesh))
  const tree = makeTree()
  const wrap = (value, type = 1) => ({type, value})
  const ref = (value) => ({type: 5, value})
  const {entities: unitById, factors} = unitEntities(units)
  const raw = (kind, value) => value / factors[kind]
  const entities = {
    ...makeEntities(),
    ...unitById,
    1: {expressID: 1, type: 103090709, Name: wrap('Proj'), UnitsInContext: ref(2000)},
  }
  const psets = {102: [entities[600]]}
  // [element, set id, set name, [[id, ifc type, name, value key, kind, SI value]]]
  const sets = quantities ? [
    [100, 3100, 'Qto_WallBaseQuantities', [
      [3101, 2044713172, 'NetSideArea', 'AreaValue', 'area', 6],
      [3102, 931644368, 'Length', 'LengthValue', 'length', 2],
      [3103, 2405470396, 'NetVolume', 'VolumeValue', 'volume', 6],
    ]],
    [101, 3200, 'Qto_WallBaseQuantities', [
      [3201, 2044713172, 'NetSideArea', 'AreaValue', 'area', 8],
      [3203, 2405470396, 'NetVolume', 'VolumeValue', 'volume', 8],
    ]],
    [200, 3300, 'Qto_WallBaseQuantities', [
      [3301, 2044713172, 'NetSideArea', 'AreaValue', 'area', 2],
    ]],
  ] : []
  for (const [element, setId, setName, quantityList] of sets) {
    entities[setId] = {
      expressID: setId, type: 1883228015, Name: wrap(setName),
      Quantities: quantityList.map(([id]) => ref(id)),
    }
    for (const [id, type, name, key, kind, value] of quantityList) {
      entities[id] = {expressID: id, type, Name: wrap(name), [key]: wrap(raw(kind, value), 4)}
    }
    psets[element] = [...(psets[element] ?? []), entities[setId]]
  }
  model.format = 'ifc'
  model.getSpatialStructure = () => Promise.resolve(tree)
  model.getItemProperties = jest.fn((id) => Promise.resolve(entities[id] ?? null))
  model.getPropertySets = jest.fn((id) => Promise.resolve(psets[id] ?? []))
  return {model, tree, batch: batches[0].mesh}
}


/**
 * A STEP-shaped assembly, as a Conway STEP load leaves it: NavTree rows are
 * NAUOs keyed by occurrence path, which own no geometry; placements belong to
 * the parts' product_definition_shape ids. The top-level product has an
 * empty occurrence path (`findSoleRootNode`) and geometry of its own (#1909):
 *
 *   Assembly 1 (path [])          own shell: owner 500
 *     Sub 10 [10]  › Bolt 11 [10,11], Bolt 12 [10,12]   owner 100, twice
 *     Plate 20 [20]                                       owner 200
 *
 * Placements in emission order (= batch id): 500, 100, 100, 200.
 *
 * @param {object} [opts]
 * @param {Array<number>} [opts.order] the placements above in the order a
 *   load emits them, as indices into that list: another load of the same
 *   file, whose instance ids name other placements (a worker's geometry
 *   arrives in no fixed order)
 * @return {object} `{model, tree, batch}`
 */
export function makeStepModel({order = [0, 1, 2, 3]} = {}) {
  const all = [[500, []], [100, [10, 11]], [100, [10, 12]], [200, [20]]]
  const placements = order.map((index) => all[index])
  const flatMeshes = placements.map(([expressID, occurrencePath], i) => ({
    expressID,
    geometries: [{
      geometryExpressID: SHAPE_ID,
      flatTransformation: translateX(i * SPACING),
      color: {x: 0.5, y: 0.5, z: 0.5, w: 1},
      occurrencePath,
    }],
  }))
  const {batches} = flatMeshToBatchedModel(flatMeshes, unitTriangleApi(), 0)
  decorateBatchMeshes(batches)
  const model = new Group()
  batches.forEach(({mesh}) => model.add(mesh))
  const row = (expressID, name, occurrencePath, children = []) =>
    ({expressID, type: 'NEXT_ASSEMBLY_USAGE_OCCURRENCE', Name: {type: 1, value: name}, occurrencePath, children})
  const tree = {
    ...row(1, 'Assembly', [], [
      row(10, 'Sub', [10], [row(11, 'Bolt', [10, 11]), row(12, 'Bolt', [10, 12])]),
      row(20, 'Plate', [20]),
    ]),
    type: 'PRODUCT_DEFINITION',
  }
  model.format = 'step'
  model.getSpatialStructure = () => Promise.resolve(tree)
  model.getItemProperties = () => Promise.resolve(null)
  model.getPropertySets = () => Promise.resolve([])
  return {model, tree, batch: batches[0].mesh}
}


/**
 * A reused sub-assembly: Sub (NAUO 10) with its Bolt (NAUO 11) is placed
 * twice, under A (30) and B (40). The copies' rows share their express ids
 * — the NavTree shows 10 and 11 twice — so only the occurrence path tells
 * them apart. One placement of owner 100 per copy, emission order
 * [30,10,11] then [40,10,11].
 *
 *   Top 1 (path []) › A 30 [30] › Sub 10 [30,10] › Bolt 11 [30,10,11]
 *                   › B 40 [40] › Sub 10 [40,10] › Bolt 11 [40,10,11]
 *
 * @param {object} [opts]
 * @param {Array<number>} [opts.order] the two copies in the order a load
 *   emits them, as in {@link makeStepModel}
 * @return {object} `{model, tree, batch}`
 */
export function makeReusedStepModel({order = [0, 1]} = {}) {
  const paths = order.map((index) => [[30, 10, 11], [40, 10, 11]][index])
  const flatMeshes = paths.map((occurrencePath, i) => ({
    expressID: 100,
    geometries: [{
      geometryExpressID: SHAPE_ID,
      flatTransformation: translateX(i * SPACING),
      color: {x: 0.5, y: 0.5, z: 0.5, w: 1},
      occurrencePath,
    }],
  }))
  const {batches} = flatMeshToBatchedModel(flatMeshes, unitTriangleApi(), 0)
  decorateBatchMeshes(batches)
  const model = new Group()
  batches.forEach(({mesh}) => model.add(mesh))
  const row = (expressID, name, occurrencePath, children = []) =>
    ({expressID, type: 'NEXT_ASSEMBLY_USAGE_OCCURRENCE', Name: {type: 1, value: name}, occurrencePath, children})
  const copy = (parent) => row(parent, parent === 30 ? 'A' : 'B', [parent], [
    row(10, 'Sub', [parent, 10], [row(11, 'Bolt', [parent, 10, 11])]),
  ])
  const tree = {...row(1, 'Top', [], [copy(30), copy(40)]), type: 'PRODUCT_DEFINITION'}
  model.format = 'step'
  model.getSpatialStructure = () => Promise.resolve(tree)
  model.getItemProperties = () => Promise.resolve(null)
  model.getPropertySets = () => Promise.resolve([])
  return {model, tree, batch: batches[0].mesh}
}


/**
 * `twoRootShells.step` as Conway's tree carries it (src/tests/fixtures/; the
 * same shape `utils/occurrencePaths.test.js` models): a synthetic `Model`
 * wrapper (0) over two disconnected top-level parts, EVERY node at the empty
 * occurrence path, each part listing the product_definition_shape its
 * placements report as their owner — Shells #7 → 8, Plates #3007 → 3008.
 * No row has a pathful key. Two placements per part, in emission order:
 * 8, 8, 3008, 3008.
 *
 * With `withChild`, Plates also has a child occurrence (NAUO 3100, a part
 * whose placement reports owner 9008, path [3100]), placed fifth: a wrapper
 * whose part has children.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.withChild]
 * @return {object} `{model, tree, batch}`
 */
export function makeTwoRootStepModel({withChild = false} = {}) {
  const owners = [8, 8, 3008, 3008, ...(withChild ? [9008] : [])]
  const flatMeshes = owners.map((expressID, i) => ({
    expressID,
    geometries: [{
      geometryExpressID: SHAPE_ID,
      flatTransformation: translateX(i * SPACING),
      color: {x: 0.5, y: 0.5, z: 0.5, w: 1},
      occurrencePath: expressID === 9008 ? [3100] : [],
    }],
  }))
  const {batches} = flatMeshToBatchedModel(flatMeshes, unitTriangleApi(), 0)
  decorateBatchMeshes(batches)
  const model = new Group()
  batches.forEach(({mesh}) => model.add(mesh))
  const part = (expressID, name, shape, children = []) => ({
    expressID, type: 'product', Name: {type: 1, value: name}, occurrencePath: [],
    productDefinitionShapeExpressIDs: [shape], children,
  })
  const child = {
    expressID: 3100, type: 'NEXT_ASSEMBLY_USAGE_OCCURRENCE', Name: {type: 1, value: 'Bolt'},
    occurrencePath: [3100], children: [],
  }
  const tree = {
    expressID: 0, type: 'product_structure', Name: {type: 1, value: 'Model'}, occurrencePath: [],
    productDefinitionShapeExpressIDs: [],
    children: [part(7, 'Shells', 8), part(3007, 'Plates', 3008, withChild ? [child] : [])],
  }
  model.format = 'step'
  model.getSpatialStructure = () => Promise.resolve(tree)
  model.getItemProperties = () => Promise.resolve(null)
  model.getPropertySets = () => Promise.resolve([])
  return {model, tree, batch: batches[0].mesh}
}


/**
 * @return {object} a camera-controls double that records its moves. Its
 *   getters allocate when called without an `out`, as camera-controls' do
 *   (`addCameraUrlParams` relies on that).
 */
export function makeCameraControls() {
  const position = new Vector3(50, 50, 50)
  const target = new Vector3(0, 0, 0)
  return {
    position,
    target,
    getPosition: (out = new Vector3()) => out.copy(position),
    getTarget: (out = new Vector3()) => out.copy(target),
    fitToSphere: jest.fn(() => Promise.resolve()),
    setLookAt: jest.fn((px, py, pz, tx, ty, tz) => {
      position.set(px, py, pz)
      target.set(tx, ty, tz)
      return Promise.resolve()
    }),
  }
}


/**
 * The selection funnel's store contract (CadView#selectItemsInScene, IFC
 * branch): what every selection source writes. CadView's own funnel is
 * exercised by CadView.test.jsx; this one stands in for it where there's no
 * CadView.
 *
 * @return {Function} a jest.fn funnel
 */
export function makeStoreFunnel() {
  return jest.fn((resultIDs, updateNavigation = true, instanceIds = [], occurrencePath = null,
    solidExpressId = null, anchorIds = null, keepRootNarrowing = false, {occurrenceRows = null} = {}) => {
    const resIds = resultIDs.map((id) => `${id}`)
    useStore.setState({
      // A multi-selection's own occurrences (#2531); a single selection's is its path.
      selectedOccurrenceRows: (occurrencePath === null && occurrenceRows?.length > 0) ? occurrenceRows : null,
      selectedElements: resIds,
      selectedAnchorIds: anchorIds === null ? resIds : anchorIds.map((id) => `${id}`),
      selectedInstanceIds: instanceIds,
      selectedOccurrencePath: occurrencePath,
      selectedSolidExpressId: solidExpressId,
      // The funnel's instances are derived unless the pick funnel says so.
      selectedInstancesExact: false,
      selectedRootGeometryId: null,
    })
  })
}


/**
 * Load the fixture into the real store, behind a viewer whose isolator is
 * real, as CadView#onModel leaves things.
 *
 * @param {object} [opts]
 * @param {Function} [opts.build] the model builder (`makeModel`, `makeStepModel`)
 * @param {object} [opts.viewer] the viewer to dress, e.g. an
 *   `Object.create(ShareViewer.prototype)` whose real occurrence resolvers
 *   should run; its `IFC` is pointed at the model
 * @return {Promise<object>} `{viewer, model, tree, batch, controls, searchIndex}`
 */
export async function loadFixture({build = makeModel, viewer = {}} = {}) {
  const {model, tree, batch} = build()
  const controls = makeCameraControls()
  const scene = {add: jest.fn(), remove: jest.fn()}
  const isolatorContext = {
    getScene: () => scene,
    getPickableModels: () => [],
    getClippingPlanes: () => [],
    renderer: {update: jest.fn()},
    items: {pickableIfcModels: []},
  }
  Object.assign(viewer, {
    // What ShareViewer#_modelById reads.
    IFC: {context: {items: {ifcModels: [model]}}},
    postProcessor: {createOutlineEffect: jest.fn(() => ({setSelection: jest.fn()}))},
    setSelection: jest.fn(),
    setInstanceSelection: jest.fn(),
    getSelectedIds: jest.fn(() => []),
    highlighter: {setHighlighted: jest.fn()},
    _clearPreselectionForAllModels: jest.fn(),
    _clearConwaySelectionSubsets: jest.fn(),
    context: {getCameraControls: () => controls, fitModelToFrame: jest.fn()},
  })
  viewer.isolator = new IfcIsolator(isolatorContext, viewer)
  // The store as the attached model's state, as the binder hands it over at
  // attach (Containers/rootBinding.js).
  viewer.isolator.setStatePort(storeStatePort)
  await viewer.isolator.setModel(model)
  const searchIndex = new SearchIndex()
  searchIndex.indexElement({properties: {getIfcType: (type) => type}}, tree)
  useStore.setState({
    viewer,
    model,
    rootElement: tree,
    elementTypesMap: groupElementsByTypes(tree),
    searchIndex,
    modelPath: {filepath: '/index.ifc'},
    selectedElements: [],
    selectedAnchorIds: [],
    selectedInstanceIds: [],
    selectedOccurrencePath: null,
    selectedSolidExpressId: null,
    hiddenElements: {},
    isolatedElements: {},
    isTempIsolationModeOn: false,
    cameraControls: controls,
    displayOverrides: {},
  })
  return {viewer, model, tree, batch, controls, searchIndex}
}


/**
 * @param {object} batch the fixture's BatchedMesh
 * @return {Array<number>} the products whose instances are visible
 */
export function visibleProducts(batch) {
  const visible = []
  for (let batchId = 0; batchId < batch.instanceCount; batchId++) {
    if (batch.getVisibleAt(batchId)) {
      visible.push(batch.instanceParents[batchId])
    }
  }
  return visible.sort((a, b) => a - b)
}
