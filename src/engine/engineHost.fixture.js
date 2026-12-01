// A page engine host for tests whose loads must not reach a real Conway
// (engine/EngineHost.js, slice 1b of design/tracks/open-t200/layering.md):
// every engine is the host's to make, so a test that used to hand a loader its
// engine now installs a host that makes that engine.
import {ConwayEngine} from './ConwayEngine'
import {EngineHost, setEngineHostForTests} from './EngineHost'


/**
 * Install a host as the page's (getEngineHost) for the rest of the test.
 *
 * @param {object} [options]
 * @param {object} [options.ifcAPI] a Conway stub every main-thread engine is made over
 * @param {Function} [options.makeConwayEngine] or how to make one outright
 * @param {Function} [options.spawnWorker] how to make a worker engine; refuses by default
 * @return {EngineHost}
 */
export function installTestEngineHost({ifcAPI = null, makeConwayEngine = null, spawnWorker = null} = {}) {
  const host = new EngineHost({
    makeConwayEngine: makeConwayEngine ?? (() => new ConwayEngine({ifcAPI: ifcAPI ?? {}})),
    spawnWorker: spawnWorker ?? (() => Promise.reject(new Error('installTestEngineHost: no worker in this test'))),
    installGate: false,
  })
  setEngineHostForTests(host)
  return host
}


/** Forget the test host: the next getEngineHost() makes a default one. */
export function uninstallTestEngineHost() {
  setEngineHostForTests(null)
}
