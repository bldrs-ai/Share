/* eslint-disable require-await */
// The engine host (open-t200 slice 1b; design/tracks/open-t200/layering.md
// §4.2 and §4.7, the evidence its §7 "1b" lists): the one owner of every
// engine, handing out leases. Over fake engines: what the host does with an
// engine is close it, read its `kind`, `entryPath` and `lastWasmBytes`, and
// `init` a main-thread one.
import {setEntryGate, entryFree} from '../OPFS/entryGate'
import {EngineHost, EvictReason, IS_CAP_N_BUILT, LeaseState} from './EngineHost'
import {LoadAbortedError} from '../utils/loadAbort'


/**
 * An Engine double. Its close settles when the test says (`settleClose`),
 * or at once with `{closesAt: 'once'}`.
 *
 * @param {object} [options]
 * @param {string} [options.kind]
 * @param {string|null|undefined} [options.entryPath] undefined until its `open` replies
 * @param {string} [options.closesAt] 'once' to settle every close at once
 * @return {object}
 */
function makeEngine({kind = 'worker', entryPath = undefined, closesAt = 'when told'} = {}) {
  let settle
  const closing = new Promise((resolve) => {
    settle = resolve
  })
  const engine = {
    kind,
    entryPath,
    lastWasmBytes: 0,
    closed: false,
    init: jest.fn(() => Promise.resolve({conwayVersion: 'test'})),
    close: jest.fn(() => {
      engine.closed = true
      return closesAt === 'once' ? Promise.resolve() : closing
    }),
    settleClose: () => settle(),
  }
  return engine
}


/** @return {Promise<void>} after every queued microtask and one macrotask */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))


/**
 * @param {Promise} promise
 * @return {Promise<boolean>} whether it settled within a flush
 */
async function settlesSoon(promise) {
  let settled = false
  promise.then(() => {
    settled = true
  }, () => {
    settled = true
  })
  await flush()
  return settled
}


const CLOSE_TIMEOUT_MS = 40


describe('engine/EngineHost', () => {
  let engines
  let host

  beforeEach(() => {
    engines = []
    host = new EngineHost({
      spawnWorker: jest.fn(async () => {
        const engine = makeEngine({closesAt: 'once'})
        engines.push(engine)
        return engine
      }),
      makeConwayEngine: jest.fn(() => makeEngine({kind: 'mainThread', entryPath: null, closesAt: 'once'})),
      closeTimeoutMs: CLOSE_TIMEOUT_MS,
      installGate: false,
    })
  })

  /**
   * Acquire a worker lease whose engine is `engine`.
   *
   * @param {object} engine
   * @param {object} [meta]
   * @return {Promise<object>} the lease
   */
  function acquireOn(engine, meta = {}) {
    host.spawnWorker.mockImplementationOnce(async () => engine)
    return host.acquire({owner: 1, modelKey: 'A', format: 'ifc', ...meta})
  }

  describe('leases', () => {
    it('a lease released twice closes its engine once; a released lease has no engine and is not in snapshot()', async () => {
      const lease = await host.acquire({owner: 1, modelKey: 'A', format: 'ifc'})
      const engine = lease.engine
      expect(host.snapshot()).toEqual([expect.objectContaining({leaseId: lease.id, owner: 1, kind: 'worker'})])

      const first = lease.release()
      const second = lease.release()

      expect(second).toBe(first)
      await first
      expect(engine.close).toHaveBeenCalledTimes(1)
      expect(lease.engine).toBeNull()
      expect(lease.state).toBe(LeaseState.RELEASED)
      expect(host.snapshot()).toEqual([])
    })

    it('the route decides the engine: a streamed load a worker, anything else a ConwayEngine of its own, inited', async () => {
      const worker = await host.acquire({owner: 1, modelKey: 'A', format: 'ifc', isStreamed: true})
      const page = await host.acquire({owner: 1, modelKey: 'B', format: 'ifc', isStreamed: false})
      expect(worker.kind).toBe('worker')
      expect(page.kind).toBe('mainThread')
      expect(host.makeConwayEngine).toHaveBeenCalledTimes(1)
      expect(page.engine.init).toHaveBeenCalledTimes(1)
      expect(page.engine).not.toBe(worker.engine)
    })

    it('gives every ConwayEngine it makes the page\'s wasm path', async () => {
      const setWasmPath = jest.fn()
      host.makeConwayEngine.mockImplementation(() => ({...makeEngine({kind: 'mainThread'}), setWasmPath}))
      host.setWasmPath('./static/js/')
      host.acquireMainThread('viewer')
      await host.acquire({owner: 1, modelKey: 'A', isStreamed: false})
      expect(setWasmPath.mock.calls).toEqual([['./static/js/'], ['./static/js/']])
    })

    it('acquire for an owner and model key that hold a lease releases it, without awaiting its close, ' +
      'and leaves another owner\'s alone', async () => {
      // Neither close ever settles: an acquire that awaited one would hang.
      const earlier = makeEngine()
      const otherOwners = makeEngine()
      const lease = await acquireOn(earlier)
      const other = await acquireOn(otherOwners, {owner: 2})

      const next = host.acquire({owner: 1, modelKey: 'A', format: 'ifc'})

      expect(await settlesSoon(next)).toBe(true)
      expect(earlier.close).toHaveBeenCalledTimes(1)
      expect(lease.engine).toBeNull()
      expect(otherOwners.close).not.toHaveBeenCalled()
      expect(other.engine).toBe(otherOwners)
      expect(host.snapshot().map((row) => row.owner).sort()).toEqual([1, 2])
    })

    it('a port whose holder released the lease as it landed rejects as aborted, never with a null engine', async () => {
      const port = host.portFor({owner: 1, modelKey: 'A', onLease: (lease) => lease.release()})
      await expect(port.acquire({format: 'ifc'})).rejects.toBeInstanceOf(LoadAbortedError)
      expect(host.snapshot()).toEqual([])
    })

    it('a .bld object\'s own model key does not supersede its sibling\'s', async () => {
      const port = host.portFor({owner: 1, modelKey: 'scene.bld'})
      const a = await port.child('a.ifc').acquire({format: 'ifc'})
      const b = await port.child('b.ifc').acquire({format: 'ifc'})
      expect(a.engine).not.toBeNull()
      expect(b.engine).not.toBeNull()
      expect(host.snapshot()).toHaveLength(2)
    })

    it('a spawn given up by its signal rejects as aborted, and the late engine is closed, never handed out', async () => {
      let land
      host.spawnWorker.mockImplementationOnce(() => new Promise((resolve) => {
        land = resolve
      }))
      const controller = new AbortController()
      const acquiring = host.acquire({owner: 1, modelKey: 'A', signal: controller.signal})
      controller.abort()
      await expect(acquiring).rejects.toBeInstanceOf(LoadAbortedError)
      const late = makeEngine({closesAt: 'once'})
      land(late)
      await flush()
      expect(late.close).toHaveBeenCalledTimes(1)
      expect(host.snapshot()).toEqual([])
    })

    it('a lease superseded while its engine is still being spawned closes that engine when it lands', async () => {
      let land
      host.spawnWorker.mockImplementationOnce(() => new Promise((resolve) => {
        land = resolve
      }))
      const first = host.acquire({owner: 1, modelKey: 'A'})
      await flush()
      await host.acquire({owner: 1, modelKey: 'A'})
      const late = makeEngine({closesAt: 'once'})
      land(late)
      await expect(first).rejects.toBeInstanceOf(LoadAbortedError)
      expect(late.close).toHaveBeenCalledTimes(1)
      expect(host.snapshot()).toHaveLength(1)
    })
  })

  describe('closeAll', () => {
    it('resolves after every polite close, with how many it closed, and leaves a main-thread engine alone', async () => {
      const a = makeEngine()
      const b = makeEngine()
      await acquireOn(a)
      await acquireOn(b, {owner: 2})
      const viewer = host.acquireMainThread('viewer')

      const closing = host.closeAll()

      expect(await settlesSoon(closing)).toBe(false)
      a.settleClose()
      expect(await settlesSoon(closing)).toBe(false)
      b.settleClose()
      await expect(closing).resolves.toBe(2)
      expect(viewer.engine.close).not.toHaveBeenCalled()
      expect(host.snapshot()).toEqual([expect.objectContaining({owner: 'viewer', kind: 'mainThread'})])
    })
  })

  describe('whenEntryFree (layering.md §4.7)', () => {
    it('waits for a closing engine on the entry, and for no other', async () => {
      const engine = makeEngine({entryPath: 'o/r/main/m.ifc.sha1'})
      const lease = await acquireOn(engine)
      lease.release()

      const sameEntry = host.whenEntryFree('o/r/main/m.ifc')
      const otherEntry = host.whenEntryFree('o/r/main/other.ifc')

      expect(await settlesSoon(otherEntry)).toBe(true)
      expect(await settlesSoon(sameEntry)).toBe(false)
      engine.settleClose()
      expect(await settlesSoon(sameEntry)).toBe(true)
    })

    it('gives up at the close timeout, and the write goes ahead', async () => {
      const engine = makeEngine({entryPath: 'o/r/main/m.ifc.sha1'})
      const lease = await acquireOn(engine)
      lease.release()
      const started = Date.now()
      await host.whenEntryFree('o/r/main/m.ifc')
      expect(Date.now() - started).toBeGreaterThanOrEqual(CLOSE_TIMEOUT_MS - 5)
    })

    it('matches a lease with no open reply yet on its entry hint, and on nothing else', async () => {
      // `entryPath` undefined: the engine has not answered `open` yet.
      const engine = makeEngine()
      const lease = await acquireOn(engine, {entryHint: 'o/r/main/m.ifc'})
      lease.release()

      expect(await settlesSoon(host.whenEntryFree('o/r/main/other.ifc'))).toBe(true)
      const sameEntry = host.whenEntryFree('o/r/main/m.ifc')
      expect(await settlesSoon(sameEntry)).toBe(false)
      engine.settleClose()
      expect(await settlesSoon(sameEntry)).toBe(true)
    })

    it('the open reply narrows the hint: an engine that opened another entry, or none, holds this one free', async () => {
      const elsewhere = makeEngine({entryPath: 'BldrsLocalStorage/V1/Projects/x.ifc.host'})
      const notFromOpfs = makeEngine({entryPath: null})
      ;(await acquireOn(elsewhere, {entryHint: 'o/r/main/m.ifc'})).release()
      ;(await acquireOn(notFromOpfs, {modelKey: 'B', entryHint: 'o/r/main/m.ifc'})).release()
      expect(await settlesSoon(host.whenEntryFree('o/r/main/m.ifc'))).toBe(true)
    })

    it('a lease with neither a hint nor a reply matches every key, and Clear cache\'s empty key matches every lease', async () => {
      const unknown = makeEngine()
      const known = makeEngine({entryPath: 'o/r/main/m.ifc.sha1'})
      ;(await acquireOn(unknown)).release()
      ;(await acquireOn(known, {modelKey: 'B'})).release()
      const anyKey = host.whenEntryFree('some/other/file.step')
      const everything = host.whenEntryFree('')
      expect(await settlesSoon(anyKey)).toBe(false)
      unknown.settleClose()
      expect(await settlesSoon(anyKey)).toBe(true)
      expect(await settlesSoon(everything)).toBe(false)
      known.settleClose()
      expect(await settlesSoon(everything)).toBe(true)
    })

    it('evicts a live lease of a holder not on screen whose entry is being replaced, and never the foreground one', async () => {
      const background = makeEngine({entryPath: 'o/r/main/m.ifc.sha1', closesAt: 'once'})
      const foreground = makeEngine({entryPath: 'o/r/main/m.ifc.sha1'})
      const left = await acquireOn(background, {owner: 2, isForeground: false})
      const shown = await acquireOn(foreground)
      const onEvict = jest.fn()
      left.onEvict(onEvict)

      await host.whenEntryFree('o/r/main/m.ifc')

      expect(left.state).toBe(LeaseState.EVICTED)
      expect(background.close).toHaveBeenCalledTimes(1)
      expect(onEvict).toHaveBeenCalledWith({reason: EvictReason.RESTAGE})
      expect(shown.engine).toBe(foreground)
      expect(foreground.close).not.toHaveBeenCalled()
    })

    it('matches one way: a key longer than the entry does not match it', async () => {
      // A hint is file-shaped, as every key is; `o/r/main/m` is not the
      // entry `o/r/main/m.ifc` names (review of #2417, N2).
      const engine = makeEngine()
      ;(await acquireOn(engine, {entryHint: 'o/r/main/m'})).release()
      expect(await settlesSoon(host.whenEntryFree('o/r/main/m.ifc'))).toBe(true)
      expect(await settlesSoon(host.whenEntryFree('o/r/main/m'))).toBe(false)
      engine.settleClose()
    })

    it('never waits for a main-thread engine, even one given a hint that has not said where it reads', async () => {
      // A ConwayEngine says `entryPath: null`; this double says nothing, so
      // only the host's own rule (a main-thread engine holds no sync handle)
      // keeps the hint from matching (review of #2417, N2).
      host.makeConwayEngine.mockImplementationOnce(() => makeEngine({kind: 'mainThread'}))
      const lease = await host.acquire({owner: 1, modelKey: 'A', isStreamed: false, entryHint: 'o/r/main/m.ifc'})
      lease.release()
      expect(await settlesSoon(host.whenEntryFree('o/r/main/m.ifc'))).toBe(true)
    })

    it('never waits for a main-thread engine, which holds no sync handle', async () => {
      const viewer = host.acquireMainThread('viewer')
      viewer.engine.close.mockImplementation(() => new Promise(() => null))
      viewer.release()
      expect(await settlesSoon(host.whenEntryFree(''))).toBe(true)
    })

    it('is the gate OPFS/utils.js\'s mutators wait on, once the host is made with it', async () => {
      const gated = new EngineHost({spawnWorker: async () => makeEngine({entryPath: 'o/r/main/m.ifc.sha1'}),
        closeTimeoutMs: CLOSE_TIMEOUT_MS})
      try {
        const lease = await gated.acquire({owner: 1, modelKey: 'A'})
        const engine = lease.engine
        lease.release()
        const write = entryFree('o/r/main/m.ifc')
        expect(await settlesSoon(write)).toBe(false)
        engine.settleClose()
        expect(await settlesSoon(write)).toBe(true)
      } finally {
        setEntryGate(null)
      }
    })
  })

  describe('the cap (cap 1 until slice 3b)', () => {
    it('keeps nothing in the background and says so in its limits, whatever the predicate reads', async () => {
      expect(IS_CAP_N_BUILT).toBe(false)
      await host.acquire({owner: 1, modelKey: 'A'})
      expect(host.mayKeepInBackground(1)).toBe(false)
      expect(host.limits()).toEqual(expect.objectContaining({maxLiveOwners: 1, maxScenes: 1, budgetBytes: null}))
      expect(host.limits().mode).toMatch(/^off:capNotBuilt\(/)
    })

    it('a main-thread lease is synchronous, outside the count, and has no estimate', () => {
      const lease = host.acquireMainThread('viewer')
      expect(lease.kind).toBe('mainThread')
      expect(host.snapshot()).toEqual([expect.objectContaining({owner: 'viewer', kind: 'mainThread', estimate: null})])
    })

    it('estimates a worker engine by engine-worker.md §5.2: the floor, or wasm + base + the format\'s allowance', async () => {
      /* eslint-disable no-magic-numbers */
      const MIB = 1024 * 1024
      const small = await host.acquire({owner: 1, modelKey: 'A', format: 'ifc', sourceBytes: MIB})
      const large = await host.acquire({owner: 1, modelKey: 'B', format: 'step', sourceBytes: 100 * MIB})
      large.engine.lastWasmBytes = 50 * MIB
      const rows = Object.fromEntries(host.snapshot().map((row) => [row.leaseId, row.estimate]))
      expect(rows[small.id]).toBe(45 * MIB)
      expect(rows[large.id]).toBe((50 + 30 + 300) * MIB)
      /* eslint-enable no-magic-numbers */
    })
  })
})
