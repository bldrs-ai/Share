import {act, cleanup, renderHook} from '@testing-library/react'
import useStore from '../../store/useStore'
import useApps, {mergeApps} from './appsList'
import AppsRegistry from './AppsRegistry.json'


describe('Apps/appsList', () => {
  afterEach(() => {
    cleanup()
    useStore.setState({toolbenchApps: []})
  })

  it('is the built-ins alone with no toolbench apps', () => {
    expect(mergeApps()).toBe(AppsRegistry)
  })

  it('lists the built-ins first, then the toolbench apps, once they arrive', () => {
    const {result} = renderHook(() => useApps())
    expect(result.current).toBe(AppsRegistry)
    act(() => useStore.getState().setToolbenchApps([{appName: 'Xenobot'}]))
    expect(result.current.map((a) => a.appName)).toEqual(['ExampleApp', 'Xenobot'])
  })
})
