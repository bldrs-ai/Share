import useStore from '../../store/useStore'
import {whenOpenedModelSettles} from './openedModelOutcome'


describe('Components/Apps/openedModelOutcome', () => {
  const ID = 'abc123.obj'
  const onModel = () => `/share/v/local-only/${ID}`
  const TIMEOUT_MS = 50
  let initial

  beforeEach(() => {
    initial = useStore.getState()
    useStore.setState({alert: null, isModelReady: false, model: null})
  })

  afterEach(() => {
    jest.useRealTimers()
    useStore.setState(initial, true)
  })

  it('is opened once the model is ready on its own route', async () => {
    const outcome = whenOpenedModelSettles(ID, {getPathname: onModel})
    useStore.setState({isModelReady: true, model: {}})
    expect(await outcome).toBe('opened')
  })

  it('does not take the model being left for the new one', async () => {
    jest.useFakeTimers()
    // The route changes at once; the store still shows the previous model
    // as ready until the new session is bound.
    useStore.setState({isModelReady: true, model: {}})
    const outcome = whenOpenedModelSettles(ID, {getPathname: onModel, timeoutMs: TIMEOUT_MS})
    jest.advanceTimersByTime(TIMEOUT_MS)
    expect(await outcome).toBe('timeout')
  })

  it('waits for the route to name the model', async () => {
    jest.useFakeTimers()
    const outcome = whenOpenedModelSettles(ID, {getPathname: () => '/share/v/p/index.ifc', timeoutMs: TIMEOUT_MS})
    useStore.setState({isModelReady: true, model: {}})
    jest.advanceTimersByTime(TIMEOUT_MS)
    expect(await outcome).toBe('timeout')
  })

  it('is failed when the load ends in an alert', async () => {
    const outcome = whenOpenedModelSettles(ID, {getPathname: onModel})
    useStore.setState({alert: 'Failed to parse model'})
    expect(await outcome).toBe('failed')
  })

  it('ignores an alert that was already up', async () => {
    useStore.setState({alert: 'earlier'})
    const outcome = whenOpenedModelSettles(ID, {getPathname: onModel})
    useStore.setState({isModelReady: true, model: {}})
    expect(await outcome).toBe('opened')
  })

  it('stops listening once settled', async () => {
    const realSubscribe = useStore.subscribe
    const heard = jest.fn()
    const spy = jest.spyOn(useStore, 'subscribe').mockImplementation((listener) => realSubscribe((...args) => {
      heard()
      listener(...args)
    }))
    const outcome = whenOpenedModelSettles(ID, {getPathname: onModel})
    useStore.setState({isModelReady: true, model: {}})
    expect(await outcome).toBe('opened')
    // It was listening, so the silence below means it stopped.
    expect(heard).toHaveBeenCalled()
    heard.mockClear()
    useStore.setState({alert: 'later'})
    expect(heard).not.toHaveBeenCalled()
    spy.mockRestore()
  })
})
