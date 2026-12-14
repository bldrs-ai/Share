/* eslint-disable no-magic-numbers */
import {
  NOTICE_AFTER_MS,
  SLOW_AFTER_MS,
  STREAM_STALL_MS,
  TURN_LIMIT_MS,
  createTurnClock,
} from './turnClock'


/**
 * The clock on a hand-driven time: `advance(ms)` moves `now` and runs one
 * check, as a tick would. No real timer is ever set.
 *
 * @param {object} [limits]
 * @return {object} the clock, its callbacks' records, and `advance`
 */
function driven(limits) {
  let now = 1_000_000
  const waiting = []
  const timeouts = []
  const cleared = []
  const clock = createTurnClock({
    ...(limits ? {limits} : {}),
    now: () => now,
    setInterval: () => 'tick',
    clearInterval: (handle) => cleared.push(handle),
    onWaiting: (level, on, machineMs) => waiting.push({level, on, machineMs}),
    onTimeout: (reason, on, machineMs) => timeouts.push({reason, on, machineMs}),
  })
  const advance = (ms) => {
    now += ms
    clock.check()
  }
  return {clock, waiting, timeouts, cleared, advance}
}


describe('assist/turnClock', () => {
  it('keeps the owner\'s marks: a notice at 30 s, slow at 60 s, stopped within 3–5 min', () => {
    expect(NOTICE_AFTER_MS).toBe(30_000)
    expect(SLOW_AFTER_MS).toBe(60_000)
    expect(TURN_LIMIT_MS).toBeGreaterThanOrEqual(180_000)
    expect(TURN_LIMIT_MS).toBeLessThanOrEqual(300_000)
    expect(STREAM_STALL_MS).toBeLessThan(TURN_LIMIT_MS)
  })

  it('says it is still working, then slow, naming what it waits on, once per change', () => {
    const {clock, waiting, timeouts, advance} = driven()
    const endTool = clock.toolStarted('cad.buildPart')
    advance(29_000)
    expect(waiting).toEqual([])
    advance(1_000)
    expect(waiting).toEqual([{level: 'notice', on: {kind: 'tool', name: 'cad.buildPart'}, machineMs: 30_000}])
    advance(5_000)
    expect(waiting).toHaveLength(1)
    endTool()
    clock.activity()
    advance(1_000)
    expect(waiting[1]).toEqual({level: 'notice', on: {kind: 'model'}, machineMs: 36_000})
    advance(24_000)
    expect(waiting[2]).toEqual({level: 'slow', on: {kind: 'model'}, machineMs: 60_000})
    expect(timeouts).toEqual([])
  })

  it('ends a turn past its limit, with what it was waiting on, and then stops itself', () => {
    const {clock, timeouts, cleared, advance} = driven()
    clock.toolStarted('model.properties')
    advance(TURN_LIMIT_MS - 1)
    expect(timeouts).toEqual([])
    advance(1)
    expect(timeouts).toEqual([{reason: 'turn_limit', on: {kind: 'tool', name: 'model.properties'},
      machineMs: TURN_LIMIT_MS}])
    expect(cleared).toEqual(['tick'])
    advance(60_000)
    expect(timeouts).toHaveLength(1)
  })

  it('does not count time an approval asks, and says nothing while it does', () => {
    const {clock, waiting, timeouts, advance} = driven()
    advance(20_000)
    const endApproval = clock.approvalStarted()
    // A user reading the card for an hour: no notice, no timeout, not even a stall.
    advance(3_600_000)
    expect(waiting).toEqual([])
    expect(timeouts).toEqual([])
    expect(clock.machineMs()).toBe(20_000)
    endApproval()
    endApproval()
    advance(10_000)
    expect(waiting).toEqual([{level: 'notice', on: {kind: 'model'}, machineMs: 30_000}])
    advance(TURN_LIMIT_MS - 30_000)
    expect(timeouts.map((t) => t.reason)).toEqual(['turn_limit'])
  })

  it('takes a silent stream for a dead one only while nothing else runs', () => {
    const {clock, timeouts, advance} = driven()
    advance(STREAM_STALL_MS - 1)
    clock.activity()
    advance(STREAM_STALL_MS - 1)
    expect(timeouts).toEqual([])
    // A tool running: the next model request waits on it, silence is expected.
    const endTool = clock.toolStarted('view.frame')
    advance(STREAM_STALL_MS * 2)
    expect(timeouts).toEqual([])
    // Its end starts the next request: the silence counts from there.
    endTool()
    advance(STREAM_STALL_MS - 1)
    expect(timeouts).toEqual([])
    advance(1)
    expect(timeouts).toEqual([expect.objectContaining({reason: 'stream_stalled', on: {kind: 'model'}})])
  })

  it('counts a page that slept: the first tick after it finds the turn over', () => {
    const {timeouts, advance} = driven()
    advance(25 * 60 * 60 * 1000)
    expect(timeouts).toHaveLength(1)
  })

  it('stops quietly when the turn ends first', () => {
    const {clock, timeouts, cleared, advance} = driven()
    clock.stop()
    clock.stop()
    expect(cleared).toEqual(['tick'])
    advance(TURN_LIMIT_MS * 2)
    expect(timeouts).toEqual([])
  })
})
