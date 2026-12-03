import {reportModelOpenCount} from '../app/modelOpenCount'
import {reportAccountLoad} from '../app/accountUsage'
import {resetModelOpenReportForTest} from '../utils/reportModelOpen'
import {reportModelOpened, trackModelInteraction} from './modelOpenEvents'


// The count's own module is tested in app/modelOpenCount.test.js; here,
// only that reportModelOpened calls it for exactly the opens real_model_open
// counts. Its siblings in sendOpenEvents are stubbed, being tested elsewhere.
jest.mock('../app/modelOpenCount', () => ({reportModelOpenCount: jest.fn(() => true), reportModelOpenFailure: jest.fn()}))
jest.mock('../app/accountUsage', () => ({reportAccountLoad: jest.fn(() => Promise.resolve(true))}))
jest.mock('../app/modelActionTracking', () => ({trackModelActionWhenAuthSettled: jest.fn()}))
jest.mock('../privacy/engagementTracking', () => ({trackEngagementOnOpen: jest.fn()}))
jest.mock('../connections/uploadLedger', () => ({recordLocalUpload: jest.fn()}))
jest.mock('../privacy/analytics', () => ({
  ...jest.requireActual('../privacy/analytics'),
  gtagEvent: jest.fn(),
  startModelEngagement: jest.fn(() => () => {}),
}))


/** @return {object} reportModelOpened's context, with fresh refs */
function context() {
  return {
    installPrefix: '',
    // The load's ended reporter, of which only these three are read.
    report: {
      captureDiagnostics: jest.fn(),
      completedOutcome: jest.fn(() => 'displayed'),
      completedStats: jest.fn(() => ({fileSize: 3 * 1024 * 1024, loadTime: 10})), // eslint-disable-line no-magic-numbers
    },
    refs: {engagementStop: {current: null}, refusal: {current: null}, open: {current: null}},
    setAlert: jest.fn(),
    getIsAuthenticated: () => false,
  }
}

const FILE_SIZE = 3 * 1024 * 1024 // eslint-disable-line no-magic-numbers
const githubRoute = () => ({kind: 'provider', provider: 'github', getRepoPath: () => '/o/r/main/a.ifc', downloadUrl: 'https://x/a.ifc'})


describe('Containers/modelOpenEvents model_open_count', () => {
  const {gtagEvent} = jest.requireMock('../privacy/analytics')

  beforeEach(() => {
    resetModelOpenReportForTest()
    reportModelOpenCount.mockClear()
    reportAccountLoad.mockClear()
    gtagEvent.mockClear()
  })

  // The signed-in user's record of the same open (design/new/account-usage.md):
  // same gate and once per open, with real_model_open's params, so its timings
  // are the ones GA's event carries. Signed-in-ness and the opt-out are its
  // own checks (app/accountUsage.test.js).
  it('reports the same open against the account, with real_model_open\'s params', () => {
    const route = githubRoute()
    const model = {type: 'ifc'}
    const ctx = context()
    reportModelOpened(route, model, ctx)
    reportModelOpened(route, model, ctx)
    expect(reportAccountLoad).toHaveBeenCalledTimes(1)
    const [calledRoute, calledModel, params, {openKind, getIsAuthenticated}] = reportAccountLoad.mock.calls[0]
    expect([calledRoute, calledModel, openKind, getIsAuthenticated]).toEqual([route, model, 'page', ctx.getIsAuthenticated])
    expect(params).toMatchObject({stats_fileSize: FILE_SIZE, load_outcome: 'displayed'})
  })

  it('counts a new real open once, beside real_model_open, with its size and kind', () => {
    const route = githubRoute()
    const model = {type: 'ifc'}
    reportModelOpened(route, model, context())
    expect(reportModelOpenCount).toHaveBeenCalledTimes(1)
    expect(reportModelOpenCount).toHaveBeenCalledWith(route, model, {
      outcomeParams: expect.objectContaining({load_outcome: 'displayed', stats_fileSize: FILE_SIZE, stats_loadTime: 10}),
      openKind: 'page',
    })
    expect(gtagEvent).toHaveBeenCalledWith('real_model_open', expect.anything())
  })

  // A theme toggle or view-settings change reloads the same open.
  it('does not count a reload of the same open', () => {
    const route = githubRoute()
    const ctx = context()
    reportModelOpened(route, {type: 'ifc'}, ctx)
    reportModelOpened(route, {type: 'ifc'}, ctx)
    expect(reportModelOpenCount).toHaveBeenCalledTimes(1)
  })

  it('counts an in-app switch to another model as a new open', () => {
    const ctx = context()
    reportModelOpened(githubRoute(), {type: 'ifc'}, ctx)
    reportModelOpened(githubRoute(), {type: 'ifc'}, ctx)
    expect(reportModelOpenCount).toHaveBeenCalledTimes(2)
    expect(reportModelOpenCount.mock.calls[1][2].openKind).toBe('in_app')
  })

  it('does not count the bundled demo', () => {
    reportModelOpened({kind: 'file', isUploadedFile: false, filepath: 'index.ifc'}, {type: 'ifc'}, context())
    expect(reportModelOpenCount).not.toHaveBeenCalled()
    expect(gtagEvent).not.toHaveBeenCalledWith('real_model_open', expect.anything())
  })
})


describe('Containers/modelOpenEvents trackModelInteraction', () => {
  const REST_GAP_MS = 20_000
  const {gtagEvent} = jest.requireMock('../privacy/analytics')

  beforeEach(() => {
    gtagEvent.mockClear()
  })

  /** @return {object} a viewer double whose camera controls keep listeners */
  function viewerDouble() {
    const listeners = new Set()
    const controls = {
      addEventListener: (type, fn) => listeners.add(fn),
      removeEventListener: (type, fn) => listeners.delete(fn),
      rest: () => listeners.forEach((fn) => fn()),
    }
    return {controls, context: {getCameraControls: () => controls}}
  }

  it('counts an orbit once with a kept model\'s listener bound beside the shown one\'s', () => {
    const viewer = viewerDouble()
    let shown = 'A'
    trackModelInteraction(viewer, {isShown: () => shown === 'A'})
    shown = 'B'
    trackModelInteraction(viewer, {isShown: () => shown === 'B'})
    const now = jest.spyOn(Date, 'now').mockReturnValue(REST_GAP_MS)
    viewer.controls.rest()
    expect(gtagEvent).toHaveBeenCalledTimes(1)
    // Back to A: its listener counts again, B's not.
    shown = 'A'
    now.mockReturnValue(3 * REST_GAP_MS)
    viewer.controls.rest()
    expect(gtagEvent).toHaveBeenCalledTimes(2)
    now.mockRestore()
  })
})
