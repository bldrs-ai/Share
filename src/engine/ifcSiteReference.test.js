/* eslint-disable no-magic-numbers, new-cap */
import fs from 'fs'
import path from 'path'
import {IfcAPI, IFCGEOMETRICREPRESENTATIONCONTEXT, IFCSITE} from '@bldrs-ai/conway/web-ifc'
import {readIfcSiteReference} from './ifcSiteReference'


const DEMO_IFC = path.resolve(__dirname, '../../public/index.ifc')
// A cold engine instantiation (wasm compile), plus a parse.
const TIMEOUT_MS = 60_000
// The windowed case's window size: small enough that most records of the
// 18 KB demo are not resident.
const WINDOW_BYTES = 4096


describe('engine/ifcSiteReference', () => {
  it('reads index.ifc\'s IfcSite and TrueNorth from the real engine, as plain numbers', async () => {
    const consoleLog = jest.spyOn(console, 'log').mockImplementation(() => undefined)
    try {
      const api = new IfcAPI()
      await api.Init()
      const id = await api.OpenModel(new Uint8Array(fs.readFileSync(DEMO_IFC)))
      // index.ifc: IFCSITE(..., (46,54,0,0), (8,15,0,0), 0., ...), and a
      // Model context whose TrueNorth is (0, 1).
      const resident = await readIfcSiteReference(api, id)
      expect(resident).toEqual({
        RefLatitude: [46, 54, 0, 0],
        RefLongitude: [8, 15, 0, 0],
        RefElevation: 0,
        trueNorth: [0, 1],
      })

      // A windowed source (#2038; how every IFC staged in OPFS opens): spill
      // the 18 KB demo into 4 KiB windows with one resident, as
      // bldrsCaptureWindowed.test.js does, so a sync read of the site
      // record throws. The reader must still find it (Codex on #2415).
      const bytes = new Uint8Array(fs.readFileSync(DEMO_IFC))
      expect(api.SpillModelSource(id, {
        byteLength: bytes.byteLength,
        read: (offset, length) => Promise.resolve(bytes.slice(offset, offset + length)),
      }, WINDOW_BYTES, 1)).toBe(true)
      const proxy = api.getPassthrough(id)
      expect(proxy.sourceIsExternal).toBe(true)
      expect(() => api.GetLine(id, api.GetLineIDsWithType(id, IFCSITE).get(0), false)).toThrow(/not resident/)
      await expect(readIfcSiteReference(api, id)).resolves.toEqual(resident)
      api.CloseModel(id)
    } finally {
      consoleLog.mockRestore()
    }
  }, TIMEOUT_MS)

  /**
   * A stub engine over a table of lines.
   *
   * @param {object} lines expressID → line
   * @param {object} byType type code → expressIDs
   * @return {object}
   */
  function stubApi(lines, byType) {
    return {
      GetLineIDsWithType: (_m, type) => byType[type] ?? [],
      GetLine: (_m, id) => lines[id],
    }
  }

  it('takes the first site that has a location, and the Model context\'s north', async () => {
    const api = stubApi({
      1: {RefLatitude: null, RefLongitude: null},
      2: {RefLatitude: [{value: 40}, {value: 0}, {value: 0}], RefLongitude: [-73, 0, 0]},
      10: {ContextType: {value: 'Plan'}, TrueNorth: {value: 20}},
      11: {ContextType: {value: 'Model'}, TrueNorth: {value: 21}},
      20: {DirectionRatios: [1, 0]},
      21: {DirectionRatios: [{value: 0.6}, {value: 0.8}]},
    }, {[IFCSITE]: [1, 2], [IFCGEOMETRICREPRESENTATIONCONTEXT]: [10, 11]})
    await expect(readIfcSiteReference(api, 0)).resolves.toEqual({
      RefLatitude: [40, 0, 0],
      RefLongitude: [-73, 0, 0],
      trueNorth: [0.6, 0.8],
    })
  })

  it('answers null for no site, no engine, or an engine that throws', async () => {
    await expect(readIfcSiteReference(stubApi({}, {}), 0)).resolves.toBeNull()
    await expect(readIfcSiteReference(null, 0)).resolves.toBeNull()
    await expect(readIfcSiteReference({
      GetLineIDsWithType: () => {
        throw new Error('closed')
      },
      GetLine: () => null,
    }, 0)).resolves.toBeNull()
  })
})
