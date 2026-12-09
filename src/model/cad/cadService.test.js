/* eslint-disable no-magic-numbers */
import {BUILD_TIMEOUT_MS, CadBuildError, LOAD_TIMEOUT_MS, createCadService} from './cadService'


/**
 * A fake Cad.worker.js: `ready()` announces the kernel, `reply(...)` answers
 * the last request.
 *
 * @return {object}
 */
function fakeWorker() {
  const listeners = {message: [], error: []}
  const worker = {
    posted: [],
    terminated: false,
    addEventListener: (type, fn) => listeners[type].push(fn),
    postMessage: (msg) => worker.posted.push(msg),
    terminate: () => {
      worker.terminated = true
    },
    emit: (type, event) => listeners[type].forEach((fn) => fn(event)),
    ready: () => worker.emit('message', {data: {ready: true}}),
    reply: (data) => worker.emit('message', {data: {id: worker.posted.at(-1).id, ...data}}),
  }
  return worker
}

const tree = {op: 'box', size: [1, 1, 1]}


describe('model/cad/cadService', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('makes one worker, waits for its kernel, and reports the load on the first build only', async () => {
    const workers = []
    let clock = 0
    const service = createCadService({makeWorker: () => workers[workers.push(fakeWorker()) - 1], now: () => clock})
    const first = service.build(tree, 'A')
    clock = 700
    workers[0].ready()
    await Promise.resolve()
    expect(workers[0].posted).toEqual([{id: 1, tree, name: 'A'}])
    clock = 750
    workers[0].reply({ok: true, result: {step: 's', volume: 1}})
    await expect(first).resolves.toEqual({step: 's', volume: 1, buildMs: 50, loadMs: 700})

    const second = service.build(tree, 'B')
    await Promise.resolve()
    workers[0].reply({ok: true, result: {step: 't'}})
    await expect(second).resolves.toMatchObject({step: 't', loadMs: null})
    expect(workers).toHaveLength(1)
  })

  it('passes the kernel\'s refusal on with its own message and kind', async () => {
    const worker = fakeWorker()
    const service = createCadService({makeWorker: () => worker})
    const build = service.build(tree, 'A')
    worker.ready()
    await Promise.resolve()
    worker.reply({ok: false, error: {name: 'ModelingError', message: 'fillet: the radius is too large'}})
    await expect(build).rejects.toEqual(expect.objectContaining({
      name: 'CadBuildError', kind: 'ModelingError', message: 'fillet: the radius is too large'}))
  })

  it('stops a build that runs too long by ending the worker, and makes a new one next time', async () => {
    const workers = []
    const service = createCadService({makeWorker: () => workers[workers.push(fakeWorker()) - 1]})
    const build = service.build(tree, 'A')
    workers[0].ready()
    await Promise.resolve()
    jest.advanceTimersByTime(BUILD_TIMEOUT_MS)
    await expect(build).rejects.toMatchObject({kind: 'timeout'})
    expect(workers[0].terminated).toBe(true)

    const next = service.build(tree, 'B')
    expect(workers).toHaveLength(2)
    workers[1].ready()
    await Promise.resolve()
    workers[1].reply({ok: true, result: {step: 'u'}})
    await expect(next).resolves.toMatchObject({step: 'u'})
  })

  it('settles a build still waiting for the kernel when disposed, and its old timer spares the next worker', async () => {
    const workers = []
    const service = createCadService({makeWorker: () => workers[workers.push(fakeWorker()) - 1]})
    const loading = service.build(tree, 'A')
    jest.advanceTimersByTime(LOAD_TIMEOUT_MS - 1000)
    service.dispose()
    await expect(loading).rejects.toMatchObject({kind: 'disposed'})
    expect(workers[0].terminated).toBe(true)

    const next = service.build(tree, 'B')
    workers[1].ready()
    await Promise.resolve()
    // The first worker's load timer would fire here; it was cleared. (The
    // new build's own timeout is a minute away.)
    jest.advanceTimersByTime(1000)
    expect(workers[1].terminated).toBe(false)
    // And a late event from the ended worker changes nothing.
    workers[0].emit('error', {message: 'late'})
    expect(workers[1].terminated).toBe(false)
    workers[1].reply({ok: true, result: {step: 'v'}})
    await expect(next).resolves.toMatchObject({step: 'v'})
  })

  it('fails a build whose kernel cannot load, at once on an error and after a while on silence', async () => {
    const broken = fakeWorker()
    const service = createCadService({makeWorker: () => broken})
    const build = service.build(tree, 'A')
    broken.emit('error', {message: 'wasm fetch failed'})
    await expect(build).rejects.toEqual(new CadBuildError('The CAD kernel failed: wasm fetch failed', 'load'))

    const silent = createCadService({makeWorker: () => fakeWorker()})
    const waiting = silent.build(tree, 'A')
    jest.advanceTimersByTime(LOAD_TIMEOUT_MS)
    await expect(waiting).rejects.toMatchObject({kind: 'load'})
  })
})
