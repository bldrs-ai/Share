import React from 'react'
import {act, cleanup, render} from '@testing-library/react'
import {MemoryRouter} from 'react-router-dom'
import useStore from '../store/useStore'
import PageConnectors, {isEngineDevHookAsked} from './PageConnectors'


const RESIZED = 321
const mockPage = {features: {}}
jest.mock('../hooks/useExistInFeature', () => ({
  __esModule: true, default: (name) => Boolean(mockPage.features[name]),
}))
const mockUninstallAssist = jest.fn()
const mockInstallAssist = jest.fn(() => mockUninstallAssist)
jest.mock('../tools/assistHost', () => ({installAssistDevHook: () => mockInstallAssist()}))
const mockUninstallEngine = jest.fn()
const mockInstallEngine = jest.fn(() => mockUninstallEngine)
jest.mock('./engineDevHook', () => ({installEngineDevHook: () => mockInstallEngine()}))
const mockUninstallShortcut = jest.fn()
const mockInstallShortcut = jest.fn(() => mockUninstallShortcut)
jest.mock('../viewer/debugPanels', () => ({installDebugPanelsShortcut: () => mockInstallShortcut()}))
const mockUnregisterNavigator = jest.fn()
const mockRegisterNavigator = jest.fn(() => mockUnregisterNavigator)
jest.mock('./openGeneratedModel', () => ({
  registerModelNavigator: (...args) => mockRegisterNavigator(...args),
}))


/**
 * @param {string} [url]
 * @return {object} the render result
 */
function mount(url = '/') {
  return render(<MemoryRouter initialEntries={[url]}><PageConnectors appPrefix='/share'/></MemoryRouter>)
}


describe('app/PageConnectors', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockPage.features = {}
    useStore.setState({appPrefix: '', vh: 0})
  })
  afterEach(cleanup)

  it('draws nothing and puts the app prefix in the store', () => {
    const {container} = mount()
    expect(container.innerHTML).toBe('')
    expect(useStore.getState().appPrefix).toBe('/share')
  })

  it('installs the page hooks once and uninstalls them on unmount', () => {
    const {rerender, unmount} = mount()
    expect(mockInstallShortcut).toHaveBeenCalledTimes(1)
    expect(mockRegisterNavigator).toHaveBeenCalledWith(expect.any(Function), '/share')
    rerender(<MemoryRouter><PageConnectors appPrefix='/share'/></MemoryRouter>)
    expect(mockInstallShortcut).toHaveBeenCalledTimes(1)
    unmount()
    expect(mockUninstallShortcut).toHaveBeenCalledTimes(1)
    expect(mockUnregisterNavigator).toHaveBeenCalledTimes(1)
  })

  it('follows window resize into the store and stops after unmount', () => {
    const {unmount} = mount()
    act(() => {
      window.innerHeight = RESIZED
      window.dispatchEvent(new Event('resize'))
    })
    expect(useStore.getState().vh).toBe(RESIZED)
    unmount()
    act(() => {
      window.innerHeight = RESIZED + 1
      window.dispatchEvent(new Event('resize'))
    })
    expect(useStore.getState().vh).toBe(RESIZED)
  })

  it('installs the assist hook only under the assist feature', () => {
    mount()
    expect(mockInstallAssist).not.toHaveBeenCalled()
    cleanup()
    mockPage.features = {assist: true}
    const {unmount} = mount()
    expect(mockInstallAssist).toHaveBeenCalledTimes(1)
    unmount()
    expect(mockUninstallAssist).toHaveBeenCalledTimes(1)
  })

  it('installs the engine hook only when the URL names engineWorker', () => {
    mount('/?feature=assist')
    expect(mockInstallEngine).not.toHaveBeenCalled()
    cleanup()
    const {unmount} = mount('/?feature=assist, EngineWorker')
    expect(mockInstallEngine).toHaveBeenCalledTimes(1)
    unmount()
    expect(mockUninstallEngine).toHaveBeenCalledTimes(1)
  })

  it('isEngineDevHookAsked matches the whole token, not a prefix', () => {
    expect(isEngineDevHookAsked(new URLSearchParams('feature=engineWorkerX'))).toBe(false)
    expect(isEngineDevHookAsked(new URLSearchParams(''))).toBe(false)
    expect(isEngineDevHookAsked(new URLSearchParams('feature=engineworker'))).toBe(true)
  })
})
