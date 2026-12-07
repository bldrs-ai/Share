import {captureException} from '@sentry/react'
import {reportModelOpenFailure} from '../app/modelOpenCount'
import {markGenerated} from '../app/uploadOpener'
import {reportLoadFailure} from './loadFailure'


// A model the assistant wrote (`create.fromText`) that fails to load is the
// agent's own text, told to the agent as the tool's error: no alert, no GA
// count, no Sentry (CLAUDE.md §"Reported Conditions"). A dropped file that
// fails the same way still gets all three.
jest.mock('../app/modelOpenCount', () => ({reportModelOpenFailure: jest.fn()}))
jest.mock('@sentry/react', () => ({captureException: jest.fn()}))
jest.mock('../privacy/analytics', () => ({
  ...jest.requireActual('../privacy/analytics'),
  gtagFunnelEvent: jest.fn(),
  gtagEventWithCid: jest.fn(),
}))


/**
 * @param {string} storageId
 * @return {object} reportLoadFailure's context for a local-only upload
 */
function uploadContext(storageId) {
  return {
    modelPath: {kind: 'file', isUploadedFile: true, filepath: `/${storageId}`},
    installPrefix: '',
    report: {
      attachFailureContext: jest.fn(),
      failureInfo: jest.fn(() => ({phase: 'dataParse', fileSize: 10, format: 'step'})),
      stallCaptureTags: jest.fn(() => null),
    },
    reported: {loadFailure: {current: null}, refusal: {current: null}},
    setAlert: jest.fn(),
    isLegacyUploadRoute: false,
    getIsAuthenticated: () => false,
  }
}


describe('Containers/loadFailure for a generated model', () => {
  let errorSpy

  beforeEach(() => {
    captureException.mockClear()
    reportModelOpenFailure.mockClear()
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    errorSpy.mockRestore()
  })

  it('captures a dropped file\'s parse failure', () => {
    const error = new Error('parse error at #12')
    reportLoadFailure(error, uploadContext('dropped-uuid.step'))
    expect(captureException).toHaveBeenCalledWith(error)
    expect(errorSpy).toHaveBeenCalledWith(error)
  })

  it('shows, counts and captures nothing for a model the assistant wrote', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
    markGenerated('generated-uuid.step')
    const error = new Error('parse error at #12')
    const ctx = uploadContext('generated-uuid.step')
    expect(reportLoadFailure(error, ctx)).toEqual({isOOM: false})
    expect(captureException).not.toHaveBeenCalled()
    expect(ctx.setAlert).not.toHaveBeenCalled()
    expect(reportModelOpenFailure).not.toHaveBeenCalled()
    expect(warnSpy).toHaveBeenCalledWith('loadFailure: a model the assistant wrote did not load:', error)
    warnSpy.mockRestore()
  })
})
