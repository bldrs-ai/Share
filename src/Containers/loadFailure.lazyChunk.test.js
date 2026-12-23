import {captureException} from '@sentry/react'
import {LAZY_CHUNK_ALERT} from '../utils/lazyChunk'
import {reportLoadFailure} from './loadFailure'


jest.mock('../app/modelOpenCount', () => ({reportModelOpenFailure: jest.fn()}))
jest.mock('@sentry/react', () => ({captureException: jest.fn()}))


describe('Containers/loadFailure, code that did not arrive', () => {
  let errorSpy

  beforeEach(() => {
    captureException.mockClear()
    // reportLoadFailure logs every failure it handles.
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    errorSpy.mockRestore()
  })

  /**
   * @param {Error} error
   * @return {Function} the setAlert mock
   */
  function report(error) {
    const setAlert = jest.fn()
    reportLoadFailure(error, {
      modelPath: {kind: 'file', filepath: '/a.splat'},
      installPrefix: '',
      report: null,
      reported: {loadFailure: {current: null}, refusal: {current: null}},
      setAlert,
      isLegacyUploadRoute: false,
      getIsAuthenticated: () => false,
    })
    return setAlert
  }

  it('asks for a refresh, and sends one Sentry warning under one fingerprint', () => {
    const error = new TypeError('Failed to fetch dynamically imported module: https://bldrs.ai/spark.module-ABC.js')
    expect(report(error)).toHaveBeenCalledWith(expect.objectContaining({type: LAZY_CHUNK_ALERT}))
    expect(captureException).toHaveBeenCalledTimes(1)
    expect(captureException).toHaveBeenCalledWith(error, {
      level: 'warning',
      fingerprint: ['lazy-chunk-load'],
      tags: {lazy_chunk: 'load_failed'},
    })
  })

  it('leaves any other failure as it was', () => {
    const error = new Error('bad splat')
    expect(report(error)).toHaveBeenCalledWith(error)
    expect(captureException).toHaveBeenCalledWith(error)
  })
})
