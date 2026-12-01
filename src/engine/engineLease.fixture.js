// Leases over test engines, for the suites that drive an engine load
// (engineModelLoad.js#createEngineModelLoad takes an `acquire`, slice 1b of
// design/tracks/open-t200/layering.md). A stand-in for the engine host's
// EngineLease with just what the load reads: `engine`, `kind`, `release()`.


/**
 * @param {object} engine an Engine (or a test double of one)
 * @return {{engine: object, kind: string, release: Function}} a lease whose
 *   release closes the engine once
 */
export function leaseOf(engine) {
  let closing = null
  const lease = {
    engine,
    kind: engine?.kind,
    release: jest.fn(() => {
      if (closing === null) {
        lease.engine = null
        closing = Promise.resolve(engine?.close?.())
      }
      return closing
    }),
  }
  return lease
}


/**
 * @param {function(): Promise<object>} spawn resolves to an initialised engine
 * @return {Function} an `acquire(meta)` handing out a lease over each engine
 *   `spawn` resolves to, with the calls' meta on `acquire.mock.calls`
 */
export function acquireFrom(spawn) {
  return jest.fn(async () => leaseOf(await spawn()))
}
