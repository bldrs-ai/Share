import {makeFakeEditModel, translation} from '../session/edit/editBackend.fixture'
import {seededRandomBytes} from '../session/edit/edit.fixture'
import {makeEditOp} from '../session/edit/editOps'
import {ModelSession, ModelSessionHost} from '../session/modelSession'
import {modelStateDefaults} from '../session/modelStateFields'
import {bindSession, boundSession, storeProjection, unbindSession} from './modelProjection'
import useStore from './useStore'


/**
 * The store as a projection of the bound model session's state (open-t200
 * slice 3a; design/tracks/open-t200/layering.md §4.5 and §7 "3a", Tests).
 */
describe('store/modelProjection', () => {
  let host

  /**
   * A session of `host`, not opened: the tests bind it themselves.
   *
   * @param {string} key
   * @return {ModelSession}
   */
  const session = (key) => new ModelSession(host, key)

  /**
   * A value for every per-model key that is not its default, and is told
   * apart by `tag`: so a key a slice adds later is covered by construction.
   *
   * @param {string} tag
   * @return {object}
   */
  function marked(tag) {
    return Object.fromEntries(Object.keys(modelStateDefaults()).map((key) => [key, {tag, key}]))
  }

  beforeEach(() => {
    host = new ModelSessionHost({projection: storeProjection})
    unbindSession()
  })

  afterEach(() => {
    unbindSession()
  })

  it('writes a per-model key to the bound session and the store, in one notification', () => {
    const a = session('A')
    bindSession(a)
    const listener = jest.fn()
    const unsubscribe = useStore.subscribe(listener)
    const model = {name: 'A'}

    useStore.getState().setModel(model)

    expect(listener).toHaveBeenCalledTimes(1)
    expect(useStore.getState().model).toBe(model)
    expect(a.state.get('model')).toBe(model)
    unsubscribe()
  })

  it('writes the same through useStore.setState, a functional partial included', () => {
    const a = session('A')
    bindSession(a)
    useStore.setState(() => ({elementTypesMap: ['IfcWall'], isNavTreeEnabled: true}))
    expect(a.state.get('elementTypesMap')).toEqual(['IfcWall'])
    // A field that is not per-model is the store's alone.
    expect(a.state.has('isNavTreeEnabled')).toBe(false)
  })

  it('is a plain set with no session bound', () => {
    const a = session('A')
    const before = a.state.all()
    const model = {name: 'nobody\'s'}
    useStore.setState({model})
    expect(useStore.getState().model).toBe(model)
    expect(boundSession()).toBeNull()
    expect(a.state.all()).toEqual(before)
  })

  it('shows B\'s fields after A, and none of A\'s, for every per-model key', () => {
    const a = session('A')
    const b = session('B')
    a.state.set(marked('A'))
    b.state.set(marked('B'))
    bindSession(a)
    bindSession(b)
    const store = useStore.getState()
    for (const key of Object.keys(modelStateDefaults())) {
      expect([key, store[key]]).toEqual([key, {tag: 'B', key}])
    }
  })

  // Codex on #2445, round 3: a return to a model kept in the background is no
  // load, and a load is what derived this from its model, so page-wide it
  // stayed off after a volume. Red with `isPropertiesEnabled` page-wide
  // (out of modelStateFields.js#propertiesModelState).
  it('shows each model whether it has properties: a return from a volume has its own again', () => {
    const a = session('A')
    const b = session('B')
    bindSession(a)
    expect(useStore.getState().isPropertiesEnabled).toBe(true)
    bindSession(b)
    useStore.getState().setIsPropertiesEnabled(false)
    bindSession(a)
    expect(useStore.getState().isPropertiesEnabled).toBe(true)
    bindSession(b)
    expect(useStore.getState().isPropertiesEnabled).toBe(false)
  })

  // Codex on #2445, round 3: a load clears the last model's transient rows,
  // and a return is no load. Red with `transientTreeNodes` page-wide (out of
  // modelStateFields.js#navTreeModelState).
  it('keeps each model\'s transient tree rows: B\'s never show in A\'s tree, and A\'s are A\'s again', () => {
    const a = session('A')
    const b = session('B')
    bindSession(a)
    useStore.getState().addTransientTreeNodes('1/2', [{expressID: 3, label: 'A piece'}])
    const inA = useStore.getState().transientTreeNodes
    bindSession(b)
    expect(useStore.getState().transientTreeNodes).toEqual({})
    useStore.getState().addTransientTreeNodes('1/2', [{expressID: 4, label: 'B piece'}])
    bindSession(a)
    expect(useStore.getState().transientTreeNodes).toEqual(inA)
  })

  // Follow-up T (#2533): the new shell's tree opens expanded, and what the
  // user closed in it is one model's ids. Red with `collapsedElements` out
  // of modelStateFields.js#navTreeModelState.
  it('keeps each model\'s collapsed tree nodes: a return shows A\'s again, B starts expanded', () => {
    const a = session('A')
    const b = session('B')
    bindSession(a)
    useStore.getState().setCollapsedElements(['154'])
    useStore.getState().setCollapsedTypes(['IFCWALL'])
    bindSession(b)
    expect(useStore.getState().collapsedElements).toEqual([])
    expect(useStore.getState().collapsedTypes).toEqual([])
    bindSession(a)
    expect(useStore.getState().collapsedElements).toEqual(['154'])
    expect(useStore.getState().collapsedTypes).toEqual(['IFCWALL'])
  })

  // #2531: a multi-selection's own occurrences are part of the model's
  // selection, so a return to a kept model shows the same copies selected,
  // and its hide, isolate and `#sel:` act on them. Red with
  // `selectedOccurrenceRows` out of modelStateFields.js#selectionModelState.
  it('keeps each model\'s multi-selection occurrences: a return shows A\'s again, B has none', () => {
    const a = session('A')
    const b = session('B')
    // eslint-disable-next-line no-magic-numbers
    const rows = [{nodeId: 30, occurrencePath: [21, 30], solidExpressId: null}]
    bindSession(a)
    useStore.getState().setSelectedOccurrenceRows(rows)
    bindSession(b)
    expect(useStore.getState().selectedOccurrenceRows).toBeNull()
    bindSession(a)
    expect(useStore.getState().selectedOccurrenceRows).toEqual(rows)
  })

  // §4.5, "the left session keeps its state": red with the reset or the bind
  // written through the wrapped setter while A is still `bound`.
  it('leaves the left session\'s state as it was, at an unbind and at the next bind', () => {
    const a = session('A')
    bindSession(a)
    useStore.setState(marked('A'))
    const snapshot = {...a.state.all()}
    expect(snapshot).toEqual(marked('A'))

    unbindSession()
    expect(a.state.all()).toEqual(snapshot)
    const defaults = modelStateDefaults()
    for (const key of Object.keys(defaults)) {
      expect([key, useStore.getState()[key]]).toEqual([key, defaults[key]])
    }

    bindSession(a)
    const b = session('B')
    b.state.set(marked('B'))
    bindSession(b)
    expect(a.state.all()).toEqual(snapshot)
    expect(useStore.getState().model).toEqual({tag: 'B', key: 'model'})
  })

  // Red with `bound` left set at the unbind.
  it('after an unbind, a store write changes the store and not the left session', () => {
    const a = session('A')
    bindSession(a)
    unbindSession()
    const model = {name: 'after'}
    useStore.setState({model})
    expect(useStore.getState().model).toBe(model)
    expect(a.state.get('model')).toBeNull()
  })

  it('shows what a load writes into the bound session, once', () => {
    const a = session('A')
    bindSession(a)
    const listener = jest.fn()
    const unsubscribe = useStore.subscribe(listener)
    const job = a.beginLoad({isAbortable: true})
    listener.mockClear()
    const model = {name: 'A'}
    a.state.set({model})
    expect(listener).toHaveBeenCalledTimes(1)
    expect(useStore.getState().model).toBe(model)
    expect(job.get('model')).toBe(model)
    unsubscribe()
  })

  // §4.5, "One op log per ModelSession": red with the log left in the store.
  it('keeps each session\'s edit log: A\'s op is A\'s again after B, and B\'s log is empty', () => {
    const wall = '3hm2qpxcLC2QR6PjoCX$Ma'
    const fake = makeFakeEditModel({elements: [{expressID: 771, globalId: wall, props: {Name: 'Wall'}}]})
    const a = session('A')
    const b = session('B')
    bindSession(a)
    useStore.getState().setEditContext({backend: fake.backend, resolver: fake.resolver})
    const op = makeEditOp({kind: 'transform', layer: 'document', targets: [`g${wall}`],
      payload: {matrix: translation([1, 0, 0])}}, {randomBytes: seededRandomBytes(1)})
    expect(useStore.getState().applyEdit(op)).toEqual({ok: true})
    expect(a.edits.appliedOps).toHaveLength(1)

    bindSession(b)
    expect(useStore.getState().editLog.entries).toHaveLength(0)
    expect(useStore.getState().editCursor).toBe(0)
    expect(b.edits.appliedOps).toEqual([])

    bindSession(a)
    expect(useStore.getState().editLog).toBe(a.edits.log)
    expect(useStore.getState().editCursor).toBe(1)
    expect(a.edits.appliedOps.map(({id}) => id)).toEqual([op.id])
    expect(a.edits.cursor).toBe(1)
  })
})
