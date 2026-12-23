import {captureException} from '@sentry/react'
import {reportModelOpenFailure} from '../app/modelOpenCount'
import {GITHUB_RATE_LIMIT_ALERT, GitHubRateLimitError} from '../net/github/rateLimit'
import {resetModelOpenReportForTest} from '../utils/reportModelOpen'
import {LAZY_CHUNK_ALERT} from '../utils/lazyChunk'
import {reportLoadFailure} from './loadFailure'


// The failed-load report (app/modelOpenCount.js, tested there): here, only
// that reportLoadFailure sends it beside load_failed, for exactly the
// failures load_failed counts. The rest of the failure path (alerts, Sentry)
// is stubbed.
jest.mock('../app/modelOpenCount', () => ({reportModelOpenFailure: jest.fn()}))
jest.mock('@sentry/react', () => ({captureException: jest.fn()}))
jest.mock('../privacy/analytics', () => ({
  ...jest.requireActual('../privacy/analytics'),
  gtagFunnelEvent: jest.fn(),
  gtagEventWithCid: jest.fn(),
}))


/**
 * @param {object} modelPath the route that failed
 * @return {object} reportLoadFailure's context, with fresh refs
 */
function context(modelPath) {
  return {
    modelPath,
    installPrefix: '',
    // The failed attempt's reporter (LoadJob#report), of which only these
    // three are read.
    report: {
      attachFailureContext: jest.fn(),
      failureInfo: jest.fn(() => ({phase: 'dataParse', fileSize: 1234, format: 'ifc'})),
      stallCaptureTags: jest.fn(() => ({})),
    },
    reported: {loadFailure: {current: null}, refusal: {current: null}},
    setAlert: jest.fn(),
    isLegacyUploadRoute: false,
    getIsAuthenticated: () => false,
  }
}

const githubRoute = () => ({kind: 'provider', provider: 'github', getRepoPath: () => '/o/r/main/a.ifc', filepath: '/a.ifc'})


describe('Containers/loadFailure model_open_count', () => {
  const {gtagFunnelEvent} = jest.requireMock('../privacy/analytics')
  let errorSpy

  // reportLoadFailure logs every failure it handles; that line is expected
  // here, so it is diverted and checked rather than left in the test output.
  beforeEach(() => {
    resetModelOpenReportForTest()
    reportModelOpenFailure.mockClear()
    gtagFunnelEvent.mockClear()
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    errorSpy.mockRestore()
  })

  it('reports a failed real open once, beside load_failed, with what load_failed reads', () => {
    const route = githubRoute()
    const error = new Error('OpenModel returned -1')
    const ctx = context(route)
    reportLoadFailure(error, ctx)
    expect(reportModelOpenFailure).toHaveBeenCalledTimes(1)
    expect(reportModelOpenFailure).toHaveBeenCalledWith(route, {error, format: 'ifc', fileSize: 1234, phase: 'dataParse'})
    expect(gtagFunnelEvent).toHaveBeenCalledWith('load_failed', expect.anything())
    // An auth or view-settings re-run of the same failure is not a second one.
    reportLoadFailure(error, ctx)
    expect(reportModelOpenFailure).toHaveBeenCalledTimes(1)
    expect(errorSpy).toHaveBeenCalledWith(error)
  })

  it('does not report the bundled demo failing', () => {
    reportLoadFailure(new Error('x'), context({kind: 'file', isUploadedFile: false, filepath: 'index.ifc'}))
    expect(reportModelOpenFailure).not.toHaveBeenCalled()
  })

  // GitHub's hourly limit: expected and self-healing, so the first-party
  // report counts it (reason_class github_rate_limit) and Sentry gets nothing.
  it('says what GitHub\'s rate limit is, counts it, and keeps it out of Sentry', () => {
    const route = githubRoute()
    const tenMinutesMs = 10 * 60 * 1000 // eslint-disable-line no-magic-numbers
    const error = new GitHubRateLimitError({resetAtMs: Date.now() + tenMinutesMs, limit: 60, isSignedIn: false})
    const ctx = context(route)
    captureException.mockClear()
    reportLoadFailure(error, ctx)
    expect(ctx.setAlert).toHaveBeenCalledWith({
      type: GITHUB_RATE_LIMIT_ALERT,
      message: expect.stringMatching(/^GitHub's hourly limit for signed-out requests .* resets at .* Sign in with GitHub/),
    })
    expect(captureException).not.toHaveBeenCalled()
    expect(reportModelOpenFailure).toHaveBeenCalledWith(route, expect.objectContaining({error}))
    expect(gtagFunnelEvent).toHaveBeenCalledWith('load_failed', expect.objectContaining({reason_class: 'github_rate_limit'}))
  })

  // An old tab after a deploy: expected, and a refresh fixes it.
  it('asks for a refresh when code did not download, counts it, and keeps it out of Sentry', () => {
    const route = githubRoute()
    const error = new TypeError('Failed to fetch dynamically imported module: https://bldrs.ai/spark.module-ABC.js')
    const ctx = context(route)
    captureException.mockClear()
    reportLoadFailure(error, ctx)
    expect(ctx.setAlert).toHaveBeenCalledWith(expect.objectContaining({type: LAZY_CHUNK_ALERT}))
    expect(captureException).not.toHaveBeenCalled()
    expect(reportModelOpenFailure).toHaveBeenCalledWith(route, expect.objectContaining({error}))
    expect(gtagFunnelEvent).toHaveBeenCalledWith('load_failed', expect.objectContaining({reason_class: 'lazy_chunk'}))
  })
})
