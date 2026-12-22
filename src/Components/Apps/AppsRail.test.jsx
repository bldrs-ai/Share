import React from 'react'
import {act, fireEvent, render, renderHook} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import AppsRail from './AppsRail'
import AppsRegistry from './AppsRegistry.json'


const exampleApp = AppsRegistry.find((app) => app.appName === 'ExampleApp')
// The bar is part of the workspace shell; without the flag it never shows.
const WORKSPACE = ['/?feature=workspace']


describe('AppsRail', () => {
  let store
  beforeEach(() => {
    store = renderHook(() => useStore((state) => state)).result
    act(() => {
      useStore.setState({isAppsEnabled: true})
      store.current.setIsAppsVisible(false)
      store.current.setSelectedApp(null)
      store.current.runningApps.forEach((app) => store.current.closeRunningApp(app.appName))
      store.current.pinnedAppNames.forEach((name) => store.current.togglePinnedApp(name))
    })
  })


  it('renders nothing when no app is running or pinned', () => {
    const {queryByTestId} = render(<ShareMock initialEntries={WORKSPACE}><AppsRail/></ShareMock>)
    expect(queryByTestId('AppsRail')).toBeNull()
  })


  it('docks a running app, which opens the drawer on it and closes from the bar', () => {
    act(() => {
      store.current.setSelectedApp(exampleApp)
    })
    const {getByTestId, queryByTestId} = render(<ShareMock initialEntries={WORKSPACE}><AppsRail/></ShareMock>)
    expect(getByTestId(`apps-rail-${exampleApp.appName}`)).toBeInTheDocument()

    act(() => {
      store.current.setSelectedApp(null)
    })
    fireEvent.click(getByTestId(`apps-rail-open-${exampleApp.appName}`))
    expect(store.current.isAppsVisible).toBe(true)
    expect(store.current.selectedApp?.appName).toBe(exampleApp.appName)
    // The drawer is open, so the bar steps aside.
    expect(queryByTestId('AppsRail')).toBeNull()

    act(() => {
      store.current.setIsAppsVisible(false)
    })
    fireEvent.click(getByTestId(`apps-rail-close-${exampleApp.appName}`))
    expect(store.current.runningApps).toHaveLength(0)
    expect(store.current.selectedApp).toBeNull()
    expect(queryByTestId('AppsRail')).toBeNull()
  })


  it('docks a pinned app without a close badge', () => {
    act(() => {
      store.current.togglePinnedApp(exampleApp.appName)
    })
    const {getByTestId, queryByTestId} = render(<ShareMock initialEntries={WORKSPACE}><AppsRail/></ShareMock>)
    expect(getByTestId(`apps-rail-${exampleApp.appName}`)).toBeInTheDocument()
    expect(queryByTestId(`apps-rail-close-${exampleApp.appName}`)).toBeNull()
  })


  it('renders nothing while Apps is disabled, even with a pinned app', () => {
    act(() => {
      store.current.togglePinnedApp(exampleApp.appName)
      useStore.setState({isAppsEnabled: false})
    })
    const {queryByTestId} = render(<ShareMock initialEntries={WORKSPACE}><AppsRail/></ShareMock>)
    expect(queryByTestId('AppsRail')).toBeNull()
  })


  it('shows in the plain shell too, for a pinned app only', () => {
    // A running app alone doesn't change the plain shell's layout.
    act(() => {
      store.current.setSelectedApp(exampleApp)
      store.current.setIsAppsVisible(false)
    })
    const {queryByTestId} = render(<ShareMock><AppsRail/></ShareMock>)
    expect(queryByTestId('AppsRail')).toBeNull()
    act(() => {
      store.current.togglePinnedApp(exampleApp.appName)
    })
    expect(queryByTestId(`apps-rail-open-${exampleApp.appName}`)).not.toBeNull()
    act(() => {
      store.current.togglePinnedApp(exampleApp.appName)
    })
    expect(queryByTestId('AppsRail')).toBeNull()
  })
})
