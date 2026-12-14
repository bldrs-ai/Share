import {captureMessage} from '@sentry/react'
import {reportAssistCondition, reportAssistTimeout, resetAssistConditionReports} from './reportAssistCondition'


jest.mock('@sentry/react', () => ({captureMessage: jest.fn()}))


describe('Bot/reportAssistCondition', () => {
  beforeEach(() => {
    captureMessage.mockClear()
    resetAssistConditionReports()
  })

  it('sends one warning per condition per page, with structured tags only', () => {
    reportAssistCondition('model_unavailable', {status: 404, transport: 'openrouter'})
    reportAssistCondition('model_unavailable', {status: 404, transport: 'openrouter'})
    expect(captureMessage).toHaveBeenCalledTimes(1)
    expect(captureMessage).toHaveBeenCalledWith('Assist model unavailable', {
      level: 'warning',
      fingerprint: ['assist', 'model_unavailable'],
      tags: {component: 'assist', assist_condition: 'model_unavailable', assist_status: '404',
        assist_transport: 'openrouter'},
    })
  })

  it('dedupes per condition and transport', () => {
    reportAssistCondition('model_unavailable', {status: 404, transport: 'openrouter'})
    reportAssistCondition('model_unavailable', {status: 404, transport: 'anthropic'})
    reportAssistCondition('turn_failed', {transport: 'openrouter'})
    expect(captureMessage.mock.calls.map(([message, {tags}]) => [message, tags.assist_transport])).toEqual([
      ['Assist model unavailable', 'openrouter'],
      ['Assist model unavailable', 'anthropic'],
      ['Assist failed while showing a reply', 'openrouter'],
    ])
  })

  it('ignores a condition it doesn\'t know, and never throws', () => {
    reportAssistCondition('something_else')
    expect(captureMessage).not.toHaveBeenCalled()
    captureMessage.mockImplementationOnce(() => {
      throw new Error('sentry down')
    })
    expect(() => reportAssistCondition('runtime_load_failed')).not.toThrow()
  })

  it('reports each timed-out turn as a warning grouped by reason and what it waited on, by our names only', () => {
    reportAssistTimeout('timed_out', {on: {kind: 'tool', name: 'cad.buildPart'}, transport: 'hosted'})
    reportAssistTimeout('timed_out', {on: {kind: 'tool', name: 'cad.buildPart'}, transport: 'hosted'})
    reportAssistTimeout('stream_stalled', {on: {kind: 'model'}, transport: 'openrouter'})
    expect(captureMessage).toHaveBeenCalledTimes(3)
    expect(captureMessage.mock.calls[0]).toEqual(['Assist turn timed out', {
      level: 'warning',
      fingerprint: ['assist', 'timed_out', 'cad.buildPart'],
      tags: {component: 'assist', assist_condition: 'timed_out', assist_waiting_on: 'cad.buildPart',
        assist_transport: 'hosted'},
    }])
    expect(captureMessage.mock.calls[2][0]).toBe('Assist stream stalled')
    expect(captureMessage.mock.calls[2][1].fingerprint).toEqual(['assist', 'stream_stalled', 'model'])
    captureMessage.mockImplementationOnce(() => {
      throw new Error('sentry down')
    })
    expect(() => reportAssistTimeout('timed_out')).not.toThrow()
  })
})
