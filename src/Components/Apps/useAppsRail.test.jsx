import React from 'react'
import {act, cleanup, renderHook} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import AppsRegistry from './AppsRegistry.json'
import useAppsRail from './useAppsRail'


const APP = AppsRegistry.find((app) => app.appName === 'ExampleApp')


/**
 * @param {string} entry The route, with its flags
 * @return {object} renderHook's result
 */
function renderRail(entry) {
  return renderHook(() => useAppsRail(), {
    wrapper: ({children}) => <ShareMock initialEntries={[entry]}>{children}</ShareMock>,
  }).result
}


// Under the new shell the bar is the pinned Apps drawer collapsed
// (Containers/Shell/AppsDrawer.jsx#AppBar), and the ViewCube insets itself
// by the same predicate. The workspace's own bar is AppsRail.test.jsx's.
describe('useAppsRail under ?feature=shell2', () => {
  let initial


  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    window.innerWidth = 1280
    useStore.setState({
      isAppsEnabled: true, isAppsVisible: false, isAppsPinned: false, runningApps: [], pinnedAppNames: [],
    })
  })

  afterEach(() => {
    // Unmount first, so restoring the store re-renders nothing.
    cleanup()
    useStore.setState(initial, true)
  })


  it('is the collapsed app bar: pinned and closed, with nothing docked too', () => {
    const result = renderRail('/?feature=shell2')
    expect(result.current.isVisible).toBe(false)
    act(() => useStore.setState({isAppsPinned: true}))
    expect(result.current.isVisible).toBe(true)
    expect(result.current.docked).toEqual([])
    act(() => useStore.setState({isAppsVisible: true}))
    expect(result.current.isVisible).toBe(false)
  })

  it('is not shown for a floating drawer\'s docked apps, as the workspace\'s bar would be', () => {
    useStore.setState({runningApps: [APP]})
    expect(renderRail('/?feature=shell2').current.isVisible).toBe(false)
    expect(renderRail('/?feature=workspace').current.isVisible).toBe(true)
  })

  it('is not shown while Apps is disabled', () => {
    useStore.setState({isAppsEnabled: false, isAppsPinned: true})
    expect(renderRail('/?feature=shell2').current.isVisible).toBe(false)
  })
})
