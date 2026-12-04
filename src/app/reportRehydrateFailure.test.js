import {RehydrateUnavailableError} from '../session/modelSession'
import {LoadAbortedError} from '../utils/loadAbort'
import {isReportedRehydrateFailure, reportRehydrateFailure} from './reportRehydrateFailure'


describe('app/reportRehydrateFailure', () => {
  it('captures once at error, fingerprinted by the failure\'s kind, with structured tags only', () => {
    const capture = jest.fn()
    const error = new Error('engine open failed')
    reportRehydrateFailure(error, {via: 'sidecar', kind: 'OPEN_FAILED', source: 'windowed'}, {capture})
    expect(capture).toHaveBeenCalledTimes(1)
    expect(capture).toHaveBeenCalledWith(error, {
      level: 'error',
      fingerprint: ['engine-rehydrate-failed', 'OPEN_FAILED'],
      tags: {
        engine_rehydrate: 'sidecar',
        engine_failure: 'OPEN_FAILED',
        engine_source: 'windowed',
        background_sessions: expect.any(String),
      },
    })
  })

  it('remembers what it reported, so a reader of the same failure does not report it again', () => {
    const error = new Error('x')
    expect(isReportedRehydrateFailure(error)).toBe(false)
    reportRehydrateFailure(error, {via: 'unknown', kind: 'Error', source: 'unknown'}, {capture: () => undefined})
    expect(isReportedRehydrateFailure(error)).toBe(true)
    expect(isReportedRehydrateFailure(new Error('x'))).toBe(false)
    expect(isReportedRehydrateFailure(null)).toBe(false)
  })

  // Counted in GA, or nothing to fix: a reader's Sentry report of either
  // would break the routing (CLAUDE.md "Reported Conditions").
  it('counts a read with no source to reopen, and a read given up, as reported', () => {
    expect(isReportedRehydrateFailure(new RehydrateUnavailableError())).toBe(true)
    expect(isReportedRehydrateFailure(new LoadAbortedError())).toBe(true)
    expect(isReportedRehydrateFailure(new Error('Unknown reference type'))).toBe(false)
  })

  it('never throws: the reads already have their failure', () => {
    const capture = () => {
      throw new Error('sdk down')
    }
    expect(() => reportRehydrateFailure(new Error('x'), {via: 'reparse', kind: 'k', source: 's'}, {capture}))
      .not.toThrow()
  })
})
