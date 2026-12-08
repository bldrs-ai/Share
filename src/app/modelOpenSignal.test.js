import {captureException} from '@sentry/react'
import {sentrySafeMessageOf} from '../privacy/sentryRedaction'
import {navigateToModel} from './navigate'
import {onInAppModelOpen, resetModelOpenSignalReporting} from './modelOpenSignal'


jest.mock('@sentry/react', () => ({captureException: jest.fn()}))


/**
 * The in-app open signal's guard (design/new/interface-shell.md
 * "Follow-up Z", review of #2567): a listener that throws never stops the
 * user's open, nor the listeners after it, and is reported to Sentry once
 * per page with nothing of the path or the error's text.
 */
describe('app/modelOpenSignal', () => {
  const PATH = '/share/v/gh/o/r/main/secret-tower.ifc'
  let removers

  beforeEach(() => {
    removers = []
    resetModelOpenSignalReporting()
    captureException.mockClear()
  })

  afterEach(() => {
    removers.forEach((remove) => remove())
  })

  /** @param {Function} listener */
  function listen(listener) {
    removers.push(onInAppModelOpen(listener))
  }

  it('a listener that throws stops neither the open nor the listeners after it', () => {
    const seen = []
    listen(() => {
      throw new Error(`could not store ${PATH}`)
    })
    listen((path) => seen.push(path))
    const navigate = jest.fn()
    navigateToModel(PATH, navigate)
    expect(navigate).toHaveBeenCalledWith(PATH)
    expect(seen).toEqual([PATH])
  })

  it('reports once per page, at error, under a fixed fingerprint, with the error\'s text withheld', () => {
    const error = new TypeError(`could not store ${PATH}`)
    listen(() => {
      throw error
    })
    navigateToModel(PATH, jest.fn())
    navigateToModel(PATH, jest.fn())
    expect(captureException).toHaveBeenCalledTimes(1)
    const [reported, context] = captureException.mock.calls[0]
    expect(reported).toBe(error)
    expect(context).toEqual({
      level: 'error',
      fingerprint: ['model-open-listener-failed'],
      tags: {model_open_listener: 'failed', error_name: 'TypeError'},
    })
    // beforeSend swaps the message for this (privacy/sentryRedaction.js).
    expect(sentrySafeMessageOf(reported)).toBe('model open listener failed (details withheld)')
    expect(JSON.stringify(context)).not.toContain('secret-tower')
  })

  it('a thrown non-error is replaced by a fixed one', () => {
    listen(() => {
      throw PATH
    })
    navigateToModel(PATH, jest.fn())
    const [reported, context] = captureException.mock.calls[0]
    expect(reported).toBeInstanceOf(Error)
    expect(reported.message).toBe('model open listener failed (a non-error was thrown)')
    expect(context.tags.error_name).toBe('string')
  })
})
