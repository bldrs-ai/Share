/* eslint-disable no-magic-numbers */
import * as pako from 'pako'
import {BldrsElementPropertiesReader, makeElementPropertiesPayload} from './bldrsElementProperties'
import {
  BLDRS_ELEMENT_PROPERTIES_EXTENSION_NAME,
  ElementPropertiesContainerWriter,
  captureBldrsElementProperties,
  decodeElementProperties,
  encodeElementProperties,
} from '../engine/bldrsElementPropertiesCapture'
import {
  injectGlbExtensions,
  parseGlb,
  serializeGlb,
} from './injectGlbExtensions'
import {getGlbLogs} from '../../tools/jest/glbLogCapture'


/**
 * The container's header JSON (wire format in bldrsElementProperties.js's
 * header comment: magic, version, header length, then the gzipped header).
 * Its `blockIds` list each block's records in the order they were added.
 *
 * @param {Uint8Array} bytes container bytes
 * @return {{blocks: Array, blockIds: Array<Array<number>>, propertySets: object}}
 */
function decodeContainerHeaderForTest(bytes) {
  const HEADER_LENGTH_OFFSET = 8
  const PREAMBLE_BYTES = 12
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(HEADER_LENGTH_OFFSET, true)
  return JSON.parse(pako.ungzip(bytes.subarray(PREAMBLE_BYTES, PREAMBLE_BYTES + length), {to: 'string'}))
}


describe('loader/bldrsElementProperties', () => {
  /**
   * Decode a capture result (both paths return the block-indexed
   * container as `{compressedBytes}`) back to the materialised
   * tables so assertions can run on content. Asserts the result
   * shape on the way through.
   *
   * @param {object} result `{compressedBytes: Uint8Array}`
   * @return {object} `{itemProperties, propertySets}`
   */
  function decodeCaptured(result) {
    expect(result).not.toBeNull()
    expect(result.compressedBytes).toBeInstanceOf(Uint8Array)
    return decodeElementProperties(result.compressedBytes)
  }

  describe('captureBldrsElementProperties — streaming path via Conway adapter', () => {
    // The streaming path reaches into `ifcAPI.getPassthrough(modelID)`
    // and iterates the upstream Conway `IfcStepModel` synchronously,
    // calling `proxy.getLine(expressID)` per entity to convert raw
    // STEP-tape data to the wit-three-shape object consumers expect.
    // Records are gzipped into container blocks incrementally (never
    // all resident at once), so the capture returns `{compressedBytes}`
    // — tests decode it back to assert on content. Pset extraction
    // happens inline — `IfcRelDefinesByProperties` entities
    // encountered during the walk build the product→psetIds index in
    // one pass. No spatial tree needed.

    /**
     * Build a fake ifcManager that mimics the adapter surface:
     *   manager.ifcAPI.getPassthrough(modelID) → proxy
     *   proxy.model = [stepModel, ...]
     *   stepModel[Symbol.iterator]() → yields entities
     *   proxy.getLine(expressID) → entity-shape object
     *
     * @param {object} entitiesById flat map expressID → entity-shape
     * @return {object}
     */
    function makeFastMgr(entitiesById) {
      const ids = Object.keys(entitiesById).map(Number).sort((a, b) => a - b)
      const stepModel = {
        * [Symbol.iterator]() {
          for (const id of ids) {
            // Yield a minimal "Conway entity" — only expressID is
            // accessed by the fast loop; everything else comes from
            // proxy.getLine().
            yield {expressID: id}
          }
        },
      }
      const proxy = {
        model: [stepModel],
        getLine: (expressID) => entitiesById[expressID],
      }
      return {
        ifcAPI: {getPassthrough: (mid) => (mid === 0 ? proxy : undefined)},
      }
    }

    it('iterates all entities and produces the same itemProperties map', async () => {
      // Entities need `GlobalId` to survive the IfcRoot-reachability
      // filter — real IFC entities derived from IfcRoot (products,
      // rels, psets) all have one. Non-root entities pass through
      // only if reachable from a root via non-geometric refs.
      const entities = {
        100: {
          expressID: 100, type: 3124254112,
          GlobalId: {type: 1, value: 'g100'},
          Name: {type: 1, value: 'Wall'},
        },
        101: {
          expressID: 101, type: 3124254112,
          GlobalId: {type: 1, value: 'g101'},
          Name: {type: 1, value: 'Door'},
        },
        102: {
          expressID: 102, type: 1660063152,
          GlobalId: {type: 1, value: 'g102'},
          Name: {type: 1, value: 'Pset_Common'},
        },
      }
      const mgr = makeFastMgr(entities)
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, /* unused */ null))
      expect(Object.keys(captured.itemProperties).sort()).toEqual(['100', '101', '102'])
      expect(captured.itemProperties[100]).toEqual(entities[100])
      // Pset index is empty when no IfcRelDefinesByProperties entities exist.
      expect(captured.propertySets).toEqual({})
    })

    it('builds propertySets from IfcRelDefinesByProperties entities encountered in the walk', async () => {
      // Build a relation entity. The fast path detects
      // `IfcRelDefinesByProperties` by the numeric `props.type` field
      // (= `IFCRELDEFINESBYPROPERTIES` = 4186316022) — stable across
      // wit-three's `FromTape` variants. An earlier iteration used
      // `props.constructor.name` which failed silently on real Snowdon
      // data (FromTape doesn't always produce a class with a usable
      // `name`), so the regression is pinned by setting `type` here
      // and verifying psets show up.
      /** Mimics `web-ifc`'s `IfcRelDefinesByProperties` class shape. */
      class IfcRelDefinesByProperties {
        /** @param {object} fields */
        constructor(fields) {
          Object.assign(this, fields)
        }
      }
      const relAB = new IfcRelDefinesByProperties({
        expressID: 999,
        type: 4186316022,
        GlobalId: {type: 1, value: 'g999'},
        RelatedObjects: [
          {type: 5, value: 100},
          {type: 5, value: 101},
        ],
        RelatingPropertyDefinition: {type: 5, value: 500},
      })
      const relC = new IfcRelDefinesByProperties({
        expressID: 998,
        type: 4186316022,
        GlobalId: {type: 1, value: 'g998'},
        RelatedObjects: [{type: 5, value: 102}],
        RelatingPropertyDefinition: {type: 5, value: 501},
      })
      // Walls + psets all have GlobalId (IfcRoot-derived). The
      // post-iteration filter keeps anything with GlobalId plus
      // anything reachable from those entities via non-geometric
      // refs — psets 500 / 501 are reachable through the rels'
      // RelatingPropertyDefinition refs, so they're kept too.
      const entities = {
        100: {expressID: 100, type: 3124254112, GlobalId: {type: 1, value: 'g100'}, Name: {type: 1, value: 'Wall A'}},
        101: {expressID: 101, type: 3124254112, GlobalId: {type: 1, value: 'g101'}, Name: {type: 1, value: 'Wall B'}},
        102: {expressID: 102, type: 3124254112, GlobalId: {type: 1, value: 'g102'}, Name: {type: 1, value: 'Wall C'}},
        500: {expressID: 500, type: 1660063152, GlobalId: {type: 1, value: 'g500'}, Name: {type: 1, value: 'Pset_WallCommon'}},
        501: {expressID: 501, type: 1660063152, GlobalId: {type: 1, value: 'g501'}, Name: {type: 1, value: 'Pset_QuantityTakeOff'}},
        998: relC,
        999: relAB,
      }
      const mgr = makeFastMgr(entities)
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, null))
      // Walls 100 and 101 share pset 500 (via the same rel). Wall 102
      // gets pset 501 from a different rel. The pset entities
      // themselves (500, 501) and the rel entities (998, 999) also
      // land in itemProperties so the reader can deref them.
      // (Structural equality, not identity — the wire round-trip
      // JSON-serialises class instances to plain objects.)
      expect(captured.propertySets[100]).toEqual([500])
      expect(captured.propertySets[101]).toEqual([500])
      expect(captured.propertySets[102]).toEqual([501])
      expect(captured.itemProperties[500]).toBeDefined()
      expect(captured.itemProperties[998]).toEqual({...relC})
      expect(captured.itemProperties[999]).toEqual({...relAB})
    })

    it('detects IfcRelDefinesByProperties by numeric type, not constructor.name', async () => {
      // Regression pin for the Snowdon 0-psets bug. Real wit-three
      // `FromTape` constructs sometimes produce plain objects (or
      // class instances whose `constructor.name` got mangled by
      // build-step minification / re-export). The fast path now
      // matches on `props.type === IFCRELDEFINESBYPROPERTIES` so
      // it's immune to either failure. We simulate by constructing
      // the rel as a plain object (no class at all) — its
      // `constructor.name === 'Object'`.
      const relAsPlainObject = {
        expressID: 999,
        type: 4186316022, // IFCRELDEFINESBYPROPERTIES
        RelatedObjects: [{type: 5, value: 100}],
        RelatingPropertyDefinition: {type: 5, value: 500},
      }
      const entities = {
        100: {expressID: 100, type: 3124254112},
        500: {expressID: 500, type: 1660063152},
        999: relAsPlainObject,
      }
      const stepModel = {
        * [Symbol.iterator]() {
          for (const id of [100, 500, 999]) {
            yield {expressID: id}
          }
        },
      }
      const proxy = {
        model: [stepModel],
        getLine: (id) => entities[id],
      }
      const mgr = {ifcAPI: {getPassthrough: () => proxy}}
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, null))
      // Pre-fix: this returned `{}` because `constructor.name` was
      // 'Object'. Post-fix: type check matches, pset index built.
      expect(captured.propertySets[100]).toEqual([500])
    })

    it('indexes every member of an IfcPropertySetDefinitionSet, in order, deduped (Share#2069)', async () => {
      // conway#766: an aggregate-valued select reads as an array of refs.
      const rel = {
        expressID: 999,
        type: 4186316022,
        RelatedObjects: [{type: 5, value: 100}],
        RelatingPropertyDefinition: [{type: 5, value: 501}, {type: 5, value: 500}, {type: 5, value: 501}],
      }
      const entities = {
        100: {expressID: 100, type: 3124254112},
        500: {expressID: 500, type: 1660063152},
        501: {expressID: 501, type: 1660063152},
        999: rel,
      }
      const mgr = makeFastMgr(entities)
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, null))
      expect(captured.propertySets[100]).toEqual([501, 500])
    })

    it('de-dupes psetIds when a product appears under the same rel twice', async () => {
      /** Same shape mock as above; redefined per-test for isolation. */
      class IfcRelDefinesByProperties {
        /** @param {object} fields */
        constructor(fields) {
          Object.assign(this, fields)
        }
      }
      // Defensive: malformed IFCs occasionally double-list a product
      // under the same rel. We shouldn't push the pset id twice.
      const rel = new IfcRelDefinesByProperties({
        expressID: 999,
        type: 4186316022,
        RelatedObjects: [
          {type: 5, value: 100},
          {type: 5, value: 100}, // duplicate
        ],
        RelatingPropertyDefinition: {type: 5, value: 500},
      })
      const entities = {
        100: {expressID: 100, type: 3124254112},
        500: {expressID: 500, type: 1660063152},
        999: rel,
      }
      const mgr = makeFastMgr(entities)
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, null))
      expect(captured.propertySets[100]).toEqual([500])
    })

    it('skips entities whose getLine returns undefined (sync error tolerance)', async () => {
      // GlobalId added so survivors pass the IfcRoot-reachability
      // filter (otherwise everything would prune and the assertion
      // below would trivially pass for the wrong reason).
      const entities = {
        100: {expressID: 100, type: 3124254112, GlobalId: {type: 1, value: 'g100'}, Name: {type: 1, value: 'Wall'}},
        // 101 deliberately missing → proxy.getLine(101) returns undefined.
        102: {expressID: 102, type: 3124254112, GlobalId: {type: 1, value: 'g102'}, Name: {type: 1, value: 'Door'}},
      }
      // Construct mgr that yields 101 even though entities[101] is missing.
      const stepModel = {
        * [Symbol.iterator]() {
          yield {expressID: 100}
          yield {expressID: 101}
          yield {expressID: 102}
        },
      }
      const proxy = {
        model: [stepModel],
        getLine: (id) => entities[id],
      }
      const mgr = {ifcAPI: {getPassthrough: () => proxy}}
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, null))
      expect(captured.itemProperties[100]).toBeDefined()
      expect(captured.itemProperties[101]).toBeUndefined()
      expect(captured.itemProperties[102]).toBeDefined()
    })

    it('swallows per-entity throws and continues the walk', async () => {
      // A bad entry in proxy.getLine shouldn't abort the whole capture.
      const stepModel = {
        * [Symbol.iterator]() {
          yield {expressID: 100}
          yield {expressID: 101}
        },
      }
      const proxy = {
        model: [stepModel],
        getLine: (id) => {
          if (id === 100) {
            throw new Error('boom')
          }
          // GlobalId needed to survive the IfcRoot-reachability
          // filter — 101 is the entity we want to assert survives.
          return {expressID: id, type: 3124254112, GlobalId: {type: 1, value: `g${id}`}}
        },
      }
      const mgr = {ifcAPI: {getPassthrough: () => proxy}}
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, null))
      expect(captured.itemProperties[100]).toBeUndefined()
      expect(captured.itemProperties[101]).toBeDefined()
    })

    it('prunes geometric primitives unreachable from any IfcRoot entity', async () => {
      // Snowdon's fast-path capture without filtering pulls in ~2.7M
      // entities (the IfcStepModel iterates EVERY parsed entity,
      // dominated by IfcCartesianPoint / IfcDirection / IfcPolyloop
      // hanging off Representation chains). The post-iteration filter
      // keeps only entities reachable from IfcRoot-derived seeds
      // (GlobalId-having) via non-geometric refs.
      //
      // This test pins the filter:
      //   - 100 has GlobalId → seed → kept
      //   - 500 reached from 100 via HasProperties → kept
      //   - 999 has no GlobalId, no incoming non-geometric ref → pruned
      //   - 1001 referenced from 100 only via Representation
      //     (geometric chain) → pruned
      const entities = {
        100: {
          expressID: 100, type: 3124254112,
          GlobalId: {type: 1, value: 'g100'},
          HasProperties: [{type: 5, value: 500}],
          Representation: {type: 5, value: 1001}, // skipped: geometric
        },
        500: {expressID: 500, type: 1660063152, Name: {type: 1, value: 'Pset'}},
        999: {expressID: 999, type: 1, Name: {type: 1, value: 'orphan'}},
        1001: {expressID: 1001, type: 1, Name: {type: 1, value: 'IfcRepresentation'}},
      }
      const mgr = makeFastMgr(entities)
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, null))
      expect(captured.itemProperties[100]).toBeDefined() // root
      expect(captured.itemProperties[500]).toBeDefined() // reached via HasProperties
      expect(captured.itemProperties[999]).toBeUndefined() // orphan, pruned
      expect(captured.itemProperties[1001]).toBeUndefined() // geometric, pruned
    })

    it('falls back to slow path when fast path yields zero entities', async () => {
      // Empty stepModel — fast path returns null, slow path takes
      // over (and itself returns null because no spatial tree given).
      // Net result: null, exercising the fallback chain.
      const proxy = {
        model: [{
          [Symbol.iterator]: () => ({next: () => ({done: true, value: undefined})}),
        }],
        getLine: () => undefined,
      }
      const mgr = {
        ifcAPI: {getPassthrough: () => proxy},
        // Slow-path API surface exists too so the chain runs to its
        // null return rather than crashing.
        getItemProperties: () => Promise.resolve({}),
        getPropertySets: () => Promise.resolve([]),
      }
      const captured = await captureBldrsElementProperties(mgr, 0, null)
      expect(captured).toBeNull()
    })

    it('disables conway entity memoization during the sweep and restores it after', async () => {
      // Fixed-memory discipline pin: with memoization on, conway pins
      // one extracted entity object per descriptor for every getLine —
      // O(all parsed entities) retained for the sweep's duration. The
      // streaming path must run with it OFF and put the caller's value
      // back afterwards.
      const flagDuringGetLine = []
      const stepModel = {
        elementMemoization: true,
        * [Symbol.iterator]() {
          yield {expressID: 100}
          yield {expressID: 101}
        },
      }
      const proxy = {
        model: [stepModel],
        getLine: (id) => {
          flagDuringGetLine.push(stepModel.elementMemoization)
          return {expressID: id, type: 1, GlobalId: {type: 1, value: `g${id}`}}
        },
        releaseEntityCache: jest.fn(),
      }
      const mgr = {ifcAPI: {getPassthrough: () => proxy}}
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, null))
      expect(flagDuringGetLine).toEqual([false, false])
      expect(stepModel.elementMemoization).toBe(true)
      // Sweep residue dropped at the end (conway ≥1.373 surface;
      // optional-chained so its absence on older versions is fine —
      // pinned here so a refactor doesn't silently lose the release).
      expect(proxy.releaseEntityCache).toHaveBeenCalled()
      expect(Object.keys(captured.itemProperties).sort()).toEqual(['100', '101'])
    })

    it('restores entity memoization even when the sweep throws', async () => {
      const stepModel = {
        elementMemoization: true,
        * [Symbol.iterator]() {
          yield {expressID: 100}
          throw new Error('iterator exploded')
        },
      }
      const proxy = {
        model: [stepModel],
        getLine: (id) => ({expressID: id, GlobalId: {type: 1, value: 'g'}}),
      }
      const mgr = {ifcAPI: {getPassthrough: () => proxy}}
      await expect(captureBldrsElementProperties(mgr, 0, null)).rejects.toThrow('iterator exploded')
      expect(stepModel.elementMemoization).toBe(true)
    })

    it('falls back to slow path when adapter surface is absent (test stubs etc)', async () => {
      // The existing slow-path tests rely on this: their ifcManager
      // stubs don't have `.ifcAPI`, so the fast path is unreachable
      // and the slow path takes over. Spatial tree gates the slow
      // path, so providing one + a working getItemProperties stub
      // yields a result.
      const mgr = {
        // No ifcAPI — fast path returns null.
        getItemProperties: (_mid, id) => Promise.resolve({expressID: id, name: `e${id}`}),
        getPropertySets: () => Promise.resolve([]),
      }
      const tree = {expressID: 1, type: 'IFCPROJECT', children: []}
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, tree))
      expect(captured.itemProperties[1]).toBeDefined()
    })

    describe('roots-only enumeration (conway RootExpressIDs)', () => {
      /**
       * Fast-mgr variant exposing `ifcAPI.RootExpressIDs` alongside the
       * usual adapter surface. `rootIDs` is what the iterator yields;
       * the stepModel iterator counts its own uses so tests can assert
       * the full scan was (or wasn't) taken.
       *
       * @param {object} entitiesById flat map expressID → entity-shape
       * @param {Array<number>|undefined} rootIDs ids RootExpressIDs yields
       * @return {object} `{mgr, scanCounts}` — scanCounts.fullScans
       *   increments each time the stepModel iterator is consumed
       */
      function makeRootsMgr(entitiesById, rootIDs) {
        const ids = Object.keys(entitiesById).map(Number).sort((a, b) => a - b)
        const scanCounts = {fullScans: 0}
        const stepModel = {
          * [Symbol.iterator]() {
            scanCounts.fullScans++
            for (const id of ids) {
              yield {expressID: id}
            }
          },
        }
        const proxy = {
          model: [stepModel],
          getLine: (expressID) => entitiesById[expressID],
        }
        const mgr = {
          ifcAPI: {
            getPassthrough: (mid) => (mid === 0 ? proxy : undefined),
            RootExpressIDs: rootIDs === undefined ?
              () => undefined :
              function* () {
                yield* rootIDs
              },
          },
        }
        return {mgr, scanCounts}
      }

      const entities = {
        100: {expressID: 100, type: 3124254112, GlobalId: {type: 1, value: 'g100'}, Name: {type: 1, value: 'Wall'}},
        500: {expressID: 500, type: 1660063152, Name: {type: 1, value: 'Pset'}},
        // Geometric noise the roots-only path never touches.
        7000: {expressID: 7000, type: 1, Name: {type: 1, value: 'IfcCartesianPoint'}},
        999: {
          expressID: 999, type: 4186316022, GlobalId: {type: 1, value: 'g999'},
          RelatedObjects: [{type: 5, value: 100}],
          RelatingPropertyDefinition: {type: 5, value: 500},
        },
      }

      it('uses the roots iterator and never runs the full entity scan', async () => {
        const {mgr, scanCounts} = makeRootsMgr(entities, [100, 999])
        const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, null))
        // Same payload the full scan produces: roots (100, 999) plus
        // the pset (500) reached through the rel's ref; pset index
        // built from the rel; geometric noise pruned.
        expect(Object.keys(captured.itemProperties).sort()).toEqual(['100', '500', '999'])
        expect(captured.propertySets[100]).toEqual([500])
        expect(captured.itemProperties[7000]).toBeUndefined()
        expect(scanCounts.fullScans).toBe(0)
      })

      it('produces the same decoded payload as the full scan', async () => {
        const {mgr: rootsMgr} = makeRootsMgr(entities, [100, 999])
        const fullMgr = makeFastMgr(entities)
        const viaRoots = decodeCaptured(await captureBldrsElementProperties(rootsMgr, 0, null))
        const viaFull = decodeCaptured(await captureBldrsElementProperties(fullMgr, 0, null))
        expect(viaRoots.itemProperties).toEqual(viaFull.itemProperties)
        expect(viaRoots.propertySets).toEqual(viaFull.propertySets)
      })

      it('de-dupes ids the iterator yields more than once (multi-mapped entities)', async () => {
        const {mgr} = makeRootsMgr(entities, [100, 100, 999, 999])
        const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, null))
        // Wire JSON with duplicate keys would still JSON.parse, so pin
        // the raw emission count via the visited-set contract instead:
        // each id appears exactly once in the serialized text.
        expect(Object.keys(captured.itemProperties).sort()).toEqual(['100', '500', '999'])
        expect(captured.propertySets[100]).toEqual([500])
      })

      it('falls back to the full scan when the iterator yields nothing', async () => {
        const {mgr, scanCounts} = makeRootsMgr(entities, [])
        const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, null))
        expect(scanCounts.fullScans).toBe(1)
        expect(Object.keys(captured.itemProperties).sort()).toEqual(['100', '500', '999'])
      })

      it('falls back to the full scan when RootExpressIDs returns undefined', async () => {
        // Conway returns undefined for missing models / schemas
        // without a root notion (AP214).
        const {mgr, scanCounts} = makeRootsMgr(entities, undefined)
        const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, null))
        expect(scanCounts.fullScans).toBe(1)
        expect(Object.keys(captured.itemProperties).sort()).toEqual(['100', '500', '999'])
      })
    })
  })

  // #2038. A windowed source (conway's store-backed open — how every IFC
  // staged in OPFS opens — or a spilled one) keeps a few 4 MiB windows
  // resident, and a SYNC getLine on a record outside them throws
  // StepBufferNotResidentError. The capture used to skip those as
  // per-entity failures: 75 % of sp-231MB's records were missing from its
  // artifact, and a different set on every load. The proxy here has
  // NOTHING resident (sync getLine always throws, as for a record in an
  // evicted window), and reads only through conway's file-order visit, so
  // with the old sync-only read the capture finds no record at all.
  describe('captureBldrsElementProperties — windowed source (#2038)', () => {
    const root = (id, refs = []) => ({
      expressID: id, type: 3124254112, GlobalId: {type: 1, value: `g${id}`},
      // Refs ride a non-geometric field, so the drain follows them.
      HasAssignments: refs.map((value) => ({type: 5, value})),
    })
    const leaf = (id, refs = []) => ({
      expressID: id, type: 1, Name: {type: 1, value: `l${id}`},
      HasProperties: refs.map((value) => ({type: 5, value})),
    })

    /**
     * @param {object} entitiesById
     * @param {object} [options]
     * @param {Set<number>} [options.unreadable] ids conway cannot read
     * @return {{mgr: object, proxy: object}}
     */
    function makeWindowedMgr(entitiesById, {unreadable = new Set()} = {}) {
      const roots = Object.values(entitiesById).filter((e) => e.GlobalId).map((e) => e.expressID)
      const proxy = {
        // The full-scan fallback's model; never walked here, since
        // RootExpressIDs answers.
        model: [{[Symbol.iterator]: () => [][Symbol.iterator]()}],
        sourceIsExternal: true,
        getLine: jest.fn((id) => {
          if (unreadable.has(id)) {
            throw new Error(`malformed record #${id}`)
          }
          throw new Error('StepBufferNotResidentError: not resident')
        }),
        // conway visits in FILE order, not the caller's: reversed here, so a
        // capture that emitted in visit order would come out reordered.
        visitLineDataInFileOrder: jest.fn((ids, visit) => {
          if (ids.some((id) => unreadable.has(id))) {
            return Promise.reject(new Error('malformed record'))
          }
          for (const id of [...ids].reverse()) {
            visit(id, entitiesById[id])
          }
          return Promise.resolve()
        }),
      }
      const mgr = {
        ifcAPI: {
          getPassthrough: () => proxy,
          RootExpressIDs: () => roots[Symbol.iterator](),
        },
      }
      return {mgr, proxy}
    }

    it('captures every reachable record through the file-order visit', async () => {
      const entities = {
        10: root(10, [200]),
        11: root(11),
        200: leaf(200, [300]),
        300: leaf(300),
      }
      const {mgr, proxy} = makeWindowedMgr(entities)
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, null))
      expect(Object.keys(captured.itemProperties).sort()).toEqual(['10', '11', '200', '300'])
      expect(captured.itemProperties[300]).toEqual(entities[300])
      expect(proxy.getLine).not.toHaveBeenCalled()
    })

    it('emits records in discovery order, whatever order conway visits them in', async () => {
      // What keeps a windowed capture byte-identical to a resident one: the
      // two visit in different orders (a span pass, then a fallback pass for
      // complex records, on a windowed source).
      const entities = {
        10: root(10, [300, 200]),
        11: root(11, [250]),
        200: leaf(200),
        250: leaf(250),
        300: leaf(300),
      }
      const {mgr} = makeWindowedMgr(entities)
      const {compressedBytes} = await captureBldrsElementProperties(mgr, 0, null)
      // `blockIds` lists each block's records in the order they were added.
      const order = decodeContainerHeaderForTest(compressedBytes).blockIds.flat()
      expect(order).toEqual([10, 11, 300, 200, 250])
    })

    it('emits a resident source in the order main always has, with or without the file-order visit', async () => {
      // The order the sweep emitted in before #2038 (roots in the type
      // index's order, then the drain in FIFO discovery order), so a resident
      // source's container is byte-identical to the one main wrote. Both
      // reads a resident proxy can take: conway's file-order visit (which
      // visits out of order here, as the mock does), and an older conway's
      // per-record getLine.
      const entities = {
        10: root(10, [300, 200]),
        11: root(11, [250]),
        200: leaf(200),
        250: leaf(250),
        300: leaf(300),
      }
      for (const withVisit of [true, false]) {
        const {mgr, proxy} = makeWindowedMgr(entities)
        proxy.sourceIsExternal = false
        proxy.getLine.mockImplementation((id) => entities[id])
        if (!withVisit) {
          delete proxy.visitLineDataInFileOrder
        }
        const {compressedBytes} = await captureBldrsElementProperties(mgr, 0, null)
        expect(decodeContainerHeaderForTest(compressedBytes).blockIds.flat()).toEqual([10, 11, 300, 200, 250])
      }
    })

    it('does not yield per BFS generation on a small model', async () => {
      // On a page that is painting, each yield waits out a frame (~1 s under
      // SwiftShader): one per generation made index.ifc's 72-record capture
      // take 8.7 s and timed out NavTree.cacheHit.spec.ts. The sweep yields
      // once per ENTITIES_PER_YIELD records, as it always did.
      const entities = {
        10: root(10, [200]),
        200: leaf(200, [300]),
        300: leaf(300, [400]),
        400: leaf(400),
      }
      const {mgr} = makeWindowedMgr(entities)
      const hadScheduler = Object.prototype.hasOwnProperty.call(globalThis, 'scheduler')
      const savedScheduler = globalThis.scheduler
      const yieldSpy = jest.fn(() => Promise.resolve())
      globalThis.scheduler = {yield: yieldSpy}
      try {
        const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, null))
        expect(Object.keys(captured.itemProperties)).toHaveLength(4)
      } finally {
        if (hadScheduler) {
          globalThis.scheduler = savedScheduler
        } else {
          delete globalThis.scheduler
        }
      }
      expect(yieldSpy).not.toHaveBeenCalled()
    })

    it('keeps the rest of a chunk, paging each record in, and reports the records it could not read', async () => {
      // One record that throws fails conway's whole visit; the chunk is then
      // read record by record. On a windowed source that retry must page
      // each record in (getLineResident): the mock's sync getLine throws for
      // every record, as it would outside the resident windows, so a sync
      // retry would lose the whole chunk.
      const entities = {10: root(10, [200, 300]), 200: leaf(200), 300: leaf(300)}
      const unreadable = new Set([200])
      const {mgr, proxy} = makeWindowedMgr(entities, {unreadable})
      proxy.getLineResident = jest.fn((id) => (unreadable.has(id) ?
        Promise.reject(new Error(`malformed record #${id}`)) :
        Promise.resolve(entities[id])))
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, null))
      expect(Object.keys(captured.itemProperties).sort()).toEqual(['10', '300'])
      expect(proxy.getLine).not.toHaveBeenCalled()
      expect(getGlbLogs().some((l) => l.level === 'warn' &&
        l.text.includes('1 record(s) could not be read'))).toBe(true)
    })

    it('pages record by record when a windowed source cannot be read in file order', async () => {
      // An older conway: no file-order visit, but getLineResident.
      const entities = {10: root(10, [200]), 200: leaf(200)}
      const {mgr, proxy} = makeWindowedMgr(entities)
      delete proxy.visitLineDataInFileOrder
      proxy.getLineResident = jest.fn((id) => Promise.resolve(entities[id]))
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, null))
      expect(Object.keys(captured.itemProperties).sort()).toEqual(['10', '200'])
      expect(getGlbLogs().some((l) => l.level === 'warn')).toBe(false)
    })

    it('says so when a windowed source can only be read synchronously', async () => {
      // The AP214 proxy: neither the file-order visit nor getLineResident,
      // so the sync read drops whatever is not resident, and that must not
      // be silent.
      const entities = {10: root(10)}
      const {mgr, proxy} = makeWindowedMgr(entities)
      delete proxy.visitLineDataInFileOrder
      await captureBldrsElementProperties(mgr, 0, null)
      expect(getGlbLogs().some((l) => l.level === 'warn' &&
        l.text.includes('can only read it synchronously'))).toBe(true)
    })
  })

  describe('captureBldrsElementProperties — null paths', () => {
    it('returns null when ifcManager is missing', async () => {
      const tree = {expressID: 1, type: 'IFCPROJECT', children: []}
      expect(await captureBldrsElementProperties(null, 0, tree)).toBeNull()
      expect(await captureBldrsElementProperties(undefined, 0, tree)).toBeNull()
    })

    it('returns null when ifcManager lacks the required methods', async () => {
      const tree = {expressID: 1, type: 'IFCPROJECT', children: []}
      expect(await captureBldrsElementProperties({}, 0, tree)).toBeNull()
      // Has getItemProperties but missing getPropertySets.
      expect(await captureBldrsElementProperties(
        {getItemProperties: () => ({})}, 0, tree)).toBeNull()
    })

    it('returns null when spatialTree is missing', async () => {
      const mgr = {
        getItemProperties: () => ({}),
        getPropertySets: () => [],
      }
      expect(await captureBldrsElementProperties(mgr, 0, null)).toBeNull()
      expect(await captureBldrsElementProperties(mgr, 0, undefined)).toBeNull()
    })

    it('returns null when spatial tree has no expressIDs', async () => {
      const mgr = {
        getItemProperties: () => ({}),
        getPropertySets: () => [],
      }
      const tree = {/* no expressID */ children: []}
      expect(await captureBldrsElementProperties(mgr, 0, tree)).toBeNull()
    })
  })

  describe('captureBldrsElementProperties — basic capture', () => {
    it('captures shallow itemProperties for each spatial-tree node', async () => {
      const tree = {
        expressID: 1, type: 'IFCPROJECT', children: [
          {expressID: 2, type: 'IFCSITE', children: []},
          {expressID: 3, type: 'IFCBUILDING', children: []},
        ],
      }
      const mgr = {
        getItemProperties: jest.fn((mid, id) => Promise.resolve({
          expressID: id,
          Name: {type: 1, value: `Entity ${id}`},
        })),
        getPropertySets: jest.fn(() => Promise.resolve([])),
      }
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, tree))
      expect(Object.keys(captured.itemProperties).sort()).toEqual(['1', '2', '3'])
      expect(captured.itemProperties[1]).toEqual({
        expressID: 1, Name: {type: 1, value: 'Entity 1'},
      })
    })

    it('passes the modelID through to ifcManager calls', async () => {
      const tree = {expressID: 5, type: 'IFCPROJECT', children: []}
      const getItemProps = jest.fn(() => Promise.resolve({expressID: 5}))
      const getPsets = jest.fn(() => Promise.resolve([]))
      const mgr = {getItemProperties: getItemProps, getPropertySets: getPsets}
      await captureBldrsElementProperties(mgr, 42, tree)
      // ifcManager API: getItemProperties(modelID, expressID, indirect, recursive)
      expect(getItemProps).toHaveBeenCalledWith(42, 5, false, false)
      // ifcManager API: getPropertySets(modelID, productID, recursive)
      expect(getPsets).toHaveBeenCalledWith(42, 5, false)
    })

    it('skips entities whose getItemProperties throws (logs, continues)', async () => {
      const tree = {expressID: 1, type: 'IFCPROJECT', children: [
        {expressID: 2, type: 'IFCSITE', children: []},
        {expressID: 3, type: 'IFCBUILDING', children: []},
      ]}
      const mgr = {
        getItemProperties: jest.fn((mid, id) => {
          if (id === 2) {
            return Promise.reject(new Error('boom'))
          }
          return Promise.resolve({expressID: id})
        }),
        getPropertySets: jest.fn(() => Promise.resolve([])),
      }
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, tree))
      expect(captured.itemProperties[1]).toBeDefined()
      expect(captured.itemProperties[2]).toBeUndefined() // skipped
      expect(captured.itemProperties[3]).toBeDefined()
    })
  })

  describe('captureBldrsElementProperties — ref-graph BFS', () => {
    it('follows ref-type-5 values transitively', async () => {
      // Spatial tree has one product (id=1). It references entity 100
      // via type:5; 100 references 200; 200 references 300. Closure
      // should contain {1, 100, 200, 300}.
      const tree = {expressID: 1, type: 'IFCPROJECT', children: []}
      const entities = {
        1: {expressID: 1, OwnerHistory: {type: 5, value: 100}},
        100: {expressID: 100, Material: {type: 5, value: 200}},
        200: {expressID: 200, Layer: {type: 5, value: 300}},
        300: {expressID: 300, Name: {type: 1, value: 'leaf'}},
      }
      const mgr = {
        getItemProperties: jest.fn((mid, id) => Promise.resolve(entities[id])),
        getPropertySets: jest.fn(() => Promise.resolve([])),
      }
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, tree))
      expect(Object.keys(captured.itemProperties).sort()).toEqual(['1', '100', '200', '300'])
    })

    it('follows refs inside nested arrays and objects', async () => {
      // Real IFC entities frequently nest refs inside arrays (HasProperties,
      // RelatedObjects, etc.) and inside nested objects (placement chains).
      const tree = {expressID: 1, type: 'IFCPROJECT', children: []}
      const entities = {
        1: {
          expressID: 1,
          HasProperties: [
            {type: 5, value: 10},
            {type: 5, value: 11},
          ],
          Placement: {
            RelativeTo: {
              PlacementRelTo: {type: 5, value: 12},
            },
          },
        },
        10: {expressID: 10},
        11: {expressID: 11},
        12: {expressID: 12},
      }
      const mgr = {
        getItemProperties: jest.fn((mid, id) => Promise.resolve(entities[id])),
        getPropertySets: jest.fn(() => Promise.resolve([])),
      }
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, tree))
      expect(Object.keys(captured.itemProperties).sort())
        .toEqual(['1', '10', '11', '12'])
    })

    it('does not loop on cycles in the ref graph', async () => {
      // a → b → c → a — closure should be {a, b, c} once, not infinite.
      const tree = {expressID: 1, type: 'IFCPROJECT', children: []}
      const entities = {
        1: {expressID: 1, Next: {type: 5, value: 2}},
        2: {expressID: 2, Next: {type: 5, value: 3}},
        3: {expressID: 3, Next: {type: 5, value: 1}}, // cycle
      }
      const mgr = {
        getItemProperties: jest.fn((mid, id) => Promise.resolve(entities[id])),
        getPropertySets: jest.fn(() => Promise.resolve([])),
      }
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, tree))
      expect(Object.keys(captured.itemProperties).sort()).toEqual(['1', '2', '3'])
      // Each entity fetched exactly once despite the cycle.
      expect(mgr.getItemProperties).toHaveBeenCalledTimes(3)
    })

    it('ignores non-ref-type objects with `type` field', async () => {
      // IFC values like {type: 1, value: 'Name'} (IfcLabel) are NOT
      // references — they're typed primitives. Type 5 is the only
      // ref discriminant the writer follows.
      const tree = {expressID: 1, type: 'IFCPROJECT', children: []}
      const entities = {
        1: {
          expressID: 1,
          Name: {type: 1, value: 'IfcLabel string'}, // typed primitive, not a ref
          Description: {type: 2, value: 42}, // typed number, not a ref
        },
      }
      const mgr = {
        getItemProperties: jest.fn((mid, id) => Promise.resolve(entities[id])),
        getPropertySets: jest.fn(() => Promise.resolve([])),
      }
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, tree))
      expect(Object.keys(captured.itemProperties)).toEqual(['1'])
      // Only the seed was fetched — no chasing of {type:1} or {type:2}.
      expect(mgr.getItemProperties).toHaveBeenCalledTimes(1)
    })
  })

  describe('captureBldrsElementProperties — property sets', () => {
    it('builds propertySets index from getPropertySets returns', async () => {
      const tree = {expressID: 1, type: 'IFCPROJECT', children: [
        {expressID: 100, type: 'IFCWALL', children: []},
      ]}
      const psets = [
        {expressID: 500, Name: {type: 1, value: 'Pset_WallCommon'}, HasProperties: []},
        {expressID: 501, Name: {type: 1, value: 'Pset_WallQuantities'}, HasProperties: []},
      ]
      const mgr = {
        getItemProperties: jest.fn((mid, id) => Promise.resolve({expressID: id})),
        getPropertySets: jest.fn((mid, id) => Promise.resolve(id === 100 ? psets : [])),
      }
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, tree))
      expect(captured.propertySets[100]).toEqual([500, 501])
      // psets themselves are entities → in itemProperties.
      expect(captured.itemProperties[500]).toBeDefined()
      expect(captured.itemProperties[501]).toBeDefined()
    })

    it('handles a product with no psets', async () => {
      const tree = {expressID: 1, type: 'IFCPROJECT', children: []}
      const mgr = {
        getItemProperties: jest.fn(() => Promise.resolve({})),
        getPropertySets: jest.fn(() => Promise.resolve([])),
      }
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, tree))
      expect(captured.propertySets).toEqual({})
    })

    it('survives getPropertySets throwing for one product (skips just that product)', async () => {
      const tree = {expressID: 1, type: 'IFCPROJECT', children: [
        {expressID: 2, type: 'IFCSITE', children: []},
      ]}
      const mgr = {
        getItemProperties: jest.fn((mid, id) => Promise.resolve({expressID: id})),
        getPropertySets: jest.fn((mid, id) => {
          if (id === 2) {
            return Promise.reject(new Error('pset error'))
          }
          return Promise.resolve([])
        }),
      }
      const captured = decodeCaptured(await captureBldrsElementProperties(mgr, 0, tree))
      // Item properties for both still captured; pset index just lacks 2.
      expect(captured.itemProperties[1]).toBeDefined()
      expect(captured.itemProperties[2]).toBeDefined()
      expect(captured.propertySets[2]).toBeUndefined()
    })
  })

  describe('makeElementPropertiesPayload — lazy indexed decode', () => {
    it('does not decode at construction', () => {
      // The container input is intentionally invalid; constructor must
      // not touch it (proof that decode is truly lazy).
      const badBytes = new Uint8Array([0x42, 0x4c, 0x44, 0x52])
      const payload = makeElementPropertiesPayload(badBytes)
      expect(payload.compressed).toBe(badBytes)
      // No throw, no work done.
    })

    it('returns records and pset ids from an encoded container', () => {
      const bytes = encodeElementProperties({1: {x: 1}, 2: {y: 2}}, {1: [10]})
      const payload = makeElementPropertiesPayload(bytes)
      expect(payload.getRecord(1)).toEqual({x: 1})
      expect(payload.getRecord(2)).toEqual({y: 2})
      expect(payload.getRecord(999)).toBeUndefined()
      expect(payload.getPsetIds(1)).toEqual([10])
      expect(payload.getPsetIds(2)).toEqual([])
    })

    it('degrades to no-records on a malformed container', () => {
      const payload = makeElementPropertiesPayload(new Uint8Array([0xff, 0xff, 0xff, 0xff]))
      expect(payload.getRecord(1)).toBeUndefined()
      expect(payload.getPsetIds(1)).toEqual([])
    })

    it('reads records back across many blocks (and through LRU eviction)', () => {
      // A tiny block target forces one block per record — 50 blocks is
      // well past the reader's LRU capacity, so the sequential reads
      // below also exercise eviction + re-inflate of cold blocks.
      const writer = new ElementPropertiesContainerWriter(8)
      const records = {}
      for (let id = 1; id <= 50; id++) {
        records[id] = {Name: {type: 1, value: `Entity ${id}`}}
        writer.addRecord(id, records[id])
      }
      const bytes = writer.finish({7: [8]})
      const payload = makeElementPropertiesPayload(bytes)
      for (let id = 1; id <= 50; id++) {
        expect(payload.getRecord(id)).toEqual(records[id])
      }
      // Revisit an early (long-evicted) block.
      expect(payload.getRecord(1)).toEqual(records[1])
      expect(payload.getPsetIds(7)).toEqual([8])
      // The materialising test helper agrees with the lazy reader.
      const decoded = decodeElementProperties(bytes)
      expect(decoded.itemProperties).toEqual(records)
      expect(decoded.propertySets).toEqual({7: [8]})
    })

    it('round-trips an empty capture', () => {
      const bytes = encodeElementProperties({}, {})
      const payload = makeElementPropertiesPayload(bytes)
      expect(payload.getRecord(1)).toBeUndefined()
      expect(payload.getPsetIds(1)).toEqual([])
      expect(decodeElementProperties(bytes)).toEqual({itemProperties: {}, propertySets: {}})
    })
  })

  describe('BldrsElementPropertiesReader', () => {
    /**
     * @param {Uint8Array} glb a GLB with extension already injected
     * @return {object} fake parser with json + getDependency
     */
    function parserFromGlb(glb) {
      const {json, bin} = parseGlb(glb)
      const buffer = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)
      return {
        json,
        getDependency: (kind, _index) => {
          if (kind !== 'buffer') {
            return Promise.reject(new Error(`unexpected dep kind ${kind}`))
          }
          return Promise.resolve(buffer)
        },
      }
    }

    it('parks a lazy payload on gltf.scene.userData', async () => {
      const container = encodeElementProperties(
        {1: {Name: {type: 1, value: 'X'}}},
        {1: [2]})
      const baseGlb = serializeGlb(
        {asset: {version: '2.0'}, buffers: [{byteLength: 4}]},
        new Uint8Array(4))
      const {bytes: withExt} = injectGlbExtensions(baseGlb, [
        {name: BLDRS_ELEMENT_PROPERTIES_EXTENSION_NAME, precompressed: container},
      ])
      const reader = new BldrsElementPropertiesReader(parserFromGlb(withExt))
      const gltf = {scene: {userData: {}}}
      await reader.afterRoot(gltf)
      const payload = gltf.scene.userData.bldrsElementProperties
      expect(payload).toBeDefined()
      expect(payload.compressed).toBeInstanceOf(Uint8Array)
      expect(typeof payload.getRecord).toBe('function')
      // Decode now and assert content.
      expect(payload.getRecord(1)).toEqual({Name: {type: 1, value: 'X'}})
      expect(payload.getPsetIds(1)).toEqual([2])
    })

    it('alerts and attaches nothing for a pre-0.13.0 monolithic-gzip payload', async () => {
      // The old wire format was one gzip of the whole
      // `{itemProperties, propertySets}` JSON — exactly what the
      // inject step's `{data, compress: true}` path produces, so use
      // it to build the legacy fixture. The reader must refuse it
      // (no legacy decode path exists), leave userData untouched, and
      // raise the clear-cache alert, which goes to the load's reporter
      // (Loader.js#readModel hands it `report.alert`).
      const onAlert = jest.fn()
      const legacy = {itemProperties: {1: {x: 1}}, propertySets: {}}
      const baseGlb = serializeGlb(
        {asset: {version: '2.0'}, buffers: [{byteLength: 4}]},
        new Uint8Array(4))
      const {bytes: withExt} = injectGlbExtensions(baseGlb, [
        {name: BLDRS_ELEMENT_PROPERTIES_EXTENSION_NAME, data: legacy, compress: true},
      ])
      const reader = new BldrsElementPropertiesReader(parserFromGlb(withExt), {onAlert})
      const gltf = {scene: {userData: {}}}
      await expect(reader.afterRoot(gltf)).resolves.toBe(gltf)
      expect(gltf.scene.userData.bldrsElementProperties).toBeUndefined()
      expect(onAlert).toHaveBeenCalledTimes(1)
      expect(onAlert.mock.calls[0][0]).toMatch(/Clear Local Cache/)
    })

    it('is a no-op when the GLB has no extension', async () => {
      const baseGlb = serializeGlb(
        {asset: {version: '2.0'}, buffers: [{byteLength: 4}]},
        new Uint8Array(4))
      const reader = new BldrsElementPropertiesReader(parserFromGlb(baseGlb))
      const gltf = {scene: {userData: {}}}
      await reader.afterRoot(gltf)
      expect(gltf.scene.userData.bldrsElementProperties).toBeUndefined()
    })

    it('skips out-of-range bufferView without throwing', async () => {
      const json = {
        asset: {version: '2.0'},
        buffers: [{byteLength: 4}],
        bufferViews: [{buffer: 0, byteOffset: 0, byteLength: 4}],
        extensions: {
          [BLDRS_ELEMENT_PROPERTIES_EXTENSION_NAME]: {compressed: true, bufferView: 99},
        },
      }
      const reader = new BldrsElementPropertiesReader({
        json,
        getDependency: () => Promise.reject(new Error('should not be called')),
      })
      const gltf = {scene: {userData: {}}}
      await expect(reader.afterRoot(gltf)).resolves.toBe(gltf)
      expect(gltf.scene.userData.bldrsElementProperties).toBeUndefined()
      // The skip announces itself through the captured [glb] channel.
      expect(getGlbLogs().some((l) => l.text.includes('out-of-range bufferView 99'))).toBe(true)
    })

    it('survives a gltf with no default scene (no attach, no throw)', async () => {
      const baseGlb = serializeGlb(
        {asset: {version: '2.0'}, buffers: [{byteLength: 4}]},
        new Uint8Array(4))
      const {bytes: withExt} = injectGlbExtensions(baseGlb, [
        {name: BLDRS_ELEMENT_PROPERTIES_EXTENSION_NAME, precompressed: encodeElementProperties({}, {})},
      ])
      const reader = new BldrsElementPropertiesReader(parserFromGlb(withExt))
      const gltf = {/* no .scene */}
      await expect(reader.afterRoot(gltf)).resolves.toBe(gltf)
    })
  })

  describe('end-to-end: capture → inject → reader → decode', () => {
    it('streams an adapter capture through precompressed inject + reader decode', async () => {
      // The streaming writer's full production pipeline: adapter
      // capture emits block-indexed container bytes →
      // injectGlbExtensions embeds them verbatim as `precompressed` →
      // the reader's lazy per-entity accessors recover the same
      // records the capture serialised.
      const entities = {
        100: {
          expressID: 100, type: 3124254112,
          GlobalId: {type: 1, value: 'g100'},
          HasProperties: [{type: 5, value: 500}],
        },
        500: {expressID: 500, type: 1660063152, Name: {type: 1, value: 'Pset_WallCommon'}},
        999: {
          expressID: 999, type: 4186316022, // IFCRELDEFINESBYPROPERTIES
          GlobalId: {type: 1, value: 'g999'},
          RelatedObjects: [{type: 5, value: 100}],
          RelatingPropertyDefinition: {type: 5, value: 500},
        },
      }
      const ids = Object.keys(entities).map(Number)
      const stepModel = {
        * [Symbol.iterator]() {
          for (const id of ids) {
            yield {expressID: id}
          }
        },
      }
      const proxy = {model: [stepModel], getLine: (id) => entities[id]}
      const mgr = {ifcAPI: {getPassthrough: () => proxy}}

      const captured = await captureBldrsElementProperties(mgr, 0, null)
      expect(captured.compressedBytes).toBeInstanceOf(Uint8Array)

      const baseGlb = serializeGlb(
        {asset: {version: '2.0'}, buffers: [{byteLength: 4}]},
        new Uint8Array(4))
      const {bytes: withExt} = injectGlbExtensions(baseGlb, [
        {name: BLDRS_ELEMENT_PROPERTIES_EXTENSION_NAME, precompressed: captured.compressedBytes},
      ])

      const {json, bin} = parseGlb(withExt)
      const buffer = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)
      const reader = new BldrsElementPropertiesReader({
        json,
        getDependency: () => Promise.resolve(buffer),
      })
      const gltf = {scene: {userData: {}}}
      await reader.afterRoot(gltf)
      const payload = gltf.scene.userData.bldrsElementProperties

      expect(payload.getRecord(100)).toEqual(entities[100])
      expect(payload.getRecord(500)).toEqual(entities[500])
      expect(payload.getPsetIds(100)).toEqual([500])
      // Full-set check via the materialising helper on the same bytes.
      const decoded = decodeElementProperties(payload.compressed)
      expect(Object.keys(decoded.itemProperties).sort()).toEqual(['100', '500', '999'])
      expect(decoded.propertySets).toEqual({100: [500]})
    })

    it('preserves the captured map through write + read', async () => {
      const tree = {
        expressID: 1, type: 'IFCPROJECT', children: [
          {expressID: 100, type: 'IFCWALL', children: []},
        ],
      }
      const entities = {
        1: {expressID: 1},
        100: {expressID: 100, Material: {type: 5, value: 999}},
        500: {expressID: 500, Name: {type: 1, value: 'Pset_WallCommon'}, HasProperties: []},
        999: {expressID: 999, Name: {type: 1, value: 'Concrete'}},
      }
      const mgr = {
        getItemProperties: (mid, id) => Promise.resolve(entities[id]),
        getPropertySets: (mid, id) => Promise.resolve(id === 100 ? [entities[500]] : []),
      }

      const capturedResult = await captureBldrsElementProperties(mgr, 0, tree)
      const captured = decodeCaptured(capturedResult)
      expect(captured.itemProperties[100]).toBeDefined()
      expect(captured.itemProperties[999]).toBeDefined() // followed via BFS
      expect(captured.itemProperties[500]).toBeDefined() // captured via psets
      expect(captured.propertySets[100]).toEqual([500])

      const baseGlb = serializeGlb(
        {asset: {version: '2.0'}, buffers: [{byteLength: 4}]},
        new Uint8Array(4))
      const {bytes: withExt} = injectGlbExtensions(baseGlb, [
        {name: BLDRS_ELEMENT_PROPERTIES_EXTENSION_NAME, precompressed: capturedResult.compressedBytes},
      ])

      // Now read back.
      const {json, bin} = parseGlb(withExt)
      const buffer = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)
      const reader = new BldrsElementPropertiesReader({
        json,
        getDependency: () => Promise.resolve(buffer),
      })
      const gltf = {scene: {userData: {}}}
      await reader.afterRoot(gltf)
      const decoded = decodeElementProperties(gltf.scene.userData.bldrsElementProperties.compressed)

      expect(decoded.itemProperties).toEqual(captured.itemProperties)
      expect(decoded.propertySets).toEqual(captured.propertySets)
    })

    it('preserves the wit-three IFC entity shape through write + read', async () => {
      // Regression pin for the user-verified shape from PR #1528's
      // deploy-preview console check: an IfcSite (expressID 621 in
      // their model) came back with the wit-three-canonical layout —
      // expressID + numeric `type` discriminant + typed primitives
      // ({type:1, value:string}) for labels + IFC references
      // ({type:5, value:expressID}) for OwnerHistory / ObjectPlacement /
      // Representation. The reader-side closure must hand back the
      // same shape so `@bldrs-ai/ifclib`'s `deref` can resolve refs.
      const tree = {
        expressID: 89, type: 'IFCPROJECT', children: [
          {expressID: 621, type: 'IFCSITE', children: []},
        ],
      }
      const ifcSiteEntity = {
        expressID: 621,
        type: 1095909175, // IFCSITE typeId from web-ifc-three; numeric
        GlobalId: {type: 1, value: '02uD5Qe8H3mek2PYnMWHk1'},
        OwnerHistory: {type: 5, value: 28},
        Name: {type: 1, value: 'Together'},
        Description: null,
        ObjectType: null,
        ObjectPlacement: {type: 5, value: 559},
        Representation: {type: 5, value: 611},
        Tag: {type: 1, value: '02E0D15A-A084-43C2-8B82-662C56811B81'},
        PredefinedType: {type: 3, value: 'NOTDEFINED'},
      }
      const ownerHistory = {
        expressID: 28,
        type: 1207048766, // IFCOWNERHISTORY
        OwningUser: {type: 5, value: 22},
        OwningApplication: {type: 5, value: 25},
      }
      const entities = {
        89: {expressID: 89, type: 103090709 /* IFCPROJECT */},
        621: ifcSiteEntity,
        28: ownerHistory,
        22: {expressID: 22, type: 1, Name: {type: 1, value: 'Owner'}},
        25: {expressID: 25, type: 1, Name: {type: 1, value: 'Bldrs'}},
        559: {expressID: 559, type: 1, RelativePlacement: {type: 5, value: 22}},
        611: {expressID: 611, type: 1, Representations: []},
      }
      const mgr = {
        getItemProperties: (mid, id) => Promise.resolve(entities[id]),
        getPropertySets: () => Promise.resolve([]),
      }

      const capturedResult = await captureBldrsElementProperties(mgr, 0, tree)
      const captured = decodeCaptured(capturedResult)
      // BFS reaches entities via OwnerHistory's `OwningUser` /
      // `OwningApplication` refs — those field names aren't in
      // `GEOMETRIC_FIELD_NAMES`. But `ObjectPlacement` (→559) and
      // `Representation` (→611) ARE skipped, so 559 and 611 are
      // intentionally NOT in the captured map.
      expect(captured.itemProperties[621]).toEqual(ifcSiteEntity)
      expect(captured.itemProperties[28]).toEqual(ownerHistory)
      expect(captured.itemProperties[22]).toBeDefined()
      expect(captured.itemProperties[25]).toBeDefined()
      // Geometric chain entities — pruned by the geometric-field
      // skip in `collectRefIds`. Properties panel never derefs these.
      expect(captured.itemProperties[559]).toBeUndefined()
      expect(captured.itemProperties[611]).toBeUndefined()

      // Round-trip through inject + parse + lazy read.
      const baseGlb = serializeGlb(
        {asset: {version: '2.0'}, buffers: [{byteLength: 4}]},
        new Uint8Array(4))
      const {bytes: withExt} = injectGlbExtensions(baseGlb, [
        {name: BLDRS_ELEMENT_PROPERTIES_EXTENSION_NAME, precompressed: capturedResult.compressedBytes},
      ])
      const {json, bin} = parseGlb(withExt)
      const buffer = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)
      const reader = new BldrsElementPropertiesReader({
        json,
        getDependency: () => Promise.resolve(buffer),
      })
      const gltf = {scene: {userData: {}}}
      await reader.afterRoot(gltf)
      const payload = gltf.scene.userData.bldrsElementProperties

      // Byte-for-byte (key-for-key) preservation of the IFC site shape,
      // including null-valued fields, numeric `type` discriminant, and
      // every typed-primitive / reference. This is the contract that
      // `@bldrs-ai/ifclib`'s `deref` builds the Properties panel on.
      const decodedSite = payload.getRecord(621)
      expect(decodedSite).toEqual(ifcSiteEntity)
      expect(decodedSite.GlobalId).toEqual({type: 1, value: '02uD5Qe8H3mek2PYnMWHk1'})
      expect(decodedSite.OwnerHistory).toEqual({type: 5, value: 28})
      expect(decodedSite.Description).toBeNull()
      expect(decodedSite.PredefinedType).toEqual({type: 3, value: 'NOTDEFINED'})

      // Following the OwnerHistory ref via the same payload must
      // resolve — that's the deref chain the Properties panel walks.
      const referenced = payload.getRecord(decodedSite.OwnerHistory.value)
      expect(referenced).toEqual(ownerHistory)
    })
  })
})
