/**
 * How long a turn may take, and what the user is told while it does
 * (ai-workspace.md §9 "Timeouts"). Until this, nothing in a turn had a
 * clock: a relay stream whose connection died quietly (a laptop asleep
 * overnight, a network change) kept its turn open, with Stop the only way
 * out, and one owner test came back to a turn 25 hours old.
 *
 * The clock counts the time a turn spends waiting on the machine (the model,
 * a tool), not on the user: while an approval card is asking, it is paused,
 * so reading the question is never what times a turn out. The approval has
 * its own expiry instead (`APPROVAL_EXPIRY_MS`, `loop.ts` runTool).
 * Wall-clock time otherwise, so a page that slept past the cap finds its
 * turn over as soon as its timers run again.
 *
 * Pure and timer-injected, so it is tested without the AI SDK; `loop.ts`
 * feeds it what the turn is doing and ends the turn when it says so.
 */


/** Machine time after which the panel says the turn is still working, and on what. */
export const NOTICE_AFTER_MS = 30_000
/** Machine time after which it says the turn is taking longer than usual. */
export const SLOW_AFTER_MS = 60_000
/**
 * Machine time after which the turn is stopped. Within the owner's 3–5 min
 * range: the parts a user builds today are small, and until the loop can
 * tell a turn making progress from one that is stuck, a few minutes is
 * longer than any honest turn has taken.
 */
export const TURN_LIMIT_MS = 240_000
/**
 * How long the model's stream may send nothing (no byte, not even a
 * keep-alive comment) while nothing else is running before the turn is
 * stopped: a dead connection is caught well inside the cap. OpenRouter sends
 * `: OPENROUTER PROCESSING` comments every few seconds while a model thinks
 * before its first token, and the transports count those bytes
 * (`streamActivity.ts`), so a slow model is not taken for a dead one.
 */
export const STREAM_STALL_MS = 45_000
/** How long an approval card waits for an answer before it declines itself. */
export const APPROVAL_EXPIRY_MS = 600_000
/** A tool call's limit, unless the tool names its own (`Tool.timeoutMs`). */
export const DEFAULT_TOOL_LIMIT_MS = 60_000
/** How often the clock checks itself. A background tab runs it less often; it catches up on the next tick. */
export const TICK_MS = 1000


/** What a turn is waiting on: the model, or a tool call (the latest one started, by registry name). */
export type WaitingOn = {kind: 'model'} | {kind: 'tool', name: string}

/** `notice` past {@link NOTICE_AFTER_MS}, `slow` past {@link SLOW_AFTER_MS}. */
export type WaitingLevel = 'notice' | 'slow'

/** `turn_limit` past {@link TURN_LIMIT_MS}; `stream_stalled` past {@link STREAM_STALL_MS} of a silent stream. */
export type TimeoutReason = 'turn_limit' | 'stream_stalled'


export interface TurnClockLimits {
  noticeAfterMs: number
  slowAfterMs: number
  turnLimitMs: number
  streamStallMs: number
  /** How often it checks itself ({@link TICK_MS}); smaller in tests. */
  tickMs: number
}


export interface TurnClockOptions {
  /** Called when the level, or what is waited on at that level, changes; never while an approval asks. */
  onWaiting: (level: WaitingLevel, on: WaitingOn, machineMs: number) => void
  /** Called once, when the turn should end. The clock has stopped itself by then. */
  onTimeout: (reason: TimeoutReason, on: WaitingOn, machineMs: number) => void
  limits?: Partial<TurnClockLimits>
  now?: () => number
  setInterval?: (fn: () => void, ms: number) => unknown
  clearInterval?: (handle: unknown) => void
}


export interface TurnClock {
  /** The model's stream sent something (a byte, a part), or a model request began. */
  activity(): void
  /** A tool call began; returns its end, idempotent. */
  toolStarted(name: string): () => void
  /** An approval card began asking; returns its end, idempotent. The clock is paused while any asks. */
  approvalStarted(): () => void
  /** Machine time so far. */
  machineMs(): number
  /** Stop checking; the turn ended. Idempotent. */
  stop(): void
  /** Run one check now (also what each tick does). */
  check(): void
}


/**
 * @param opts
 * @return a running clock; call `stop` when the turn ends
 */
export function createTurnClock(opts: TurnClockOptions): TurnClock {
  const limits: TurnClockLimits = {
    noticeAfterMs: NOTICE_AFTER_MS,
    slowAfterMs: SLOW_AFTER_MS,
    turnLimitMs: TURN_LIMIT_MS,
    streamStallMs: STREAM_STALL_MS,
    tickMs: TICK_MS,
    ...opts.limits,
  }
  const now = opts.now ?? (() => Date.now())
  const startedAt = now()
  let pausedTotal = 0
  let pausedSince: number | null = null
  let approvals = 0
  let lastActivity = startedAt
  // Running tool calls, oldest first; the newest is what the turn waits on.
  const tools: Array<{name: string}> = []
  let shown: string | null = null
  let stopped = false

  const machineMs = () => {
    const pausing = pausedSince === null ? 0 : now() - pausedSince
    return now() - startedAt - pausedTotal - pausing
  }
  const waitingOn = (): WaitingOn => {
    const last = tools[tools.length - 1]
    return last ? {kind: 'tool', name: last.name} : {kind: 'model'}
  }

  const stop = () => {
    if (!stopped) {
      stopped = true
      clear(handle)
    }
  }

  const check = () => {
    if (stopped) {
      return
    }
    const elapsed = machineMs()
    const on = waitingOn()
    if (elapsed >= limits.turnLimitMs) {
      stop()
      opts.onTimeout('turn_limit', on, elapsed)
      return
    }
    // The stream is only expected to speak when nothing else is running: a
    // tool call or a question holds the next model request back.
    if (approvals === 0 && tools.length === 0 && now() - lastActivity >= limits.streamStallMs) {
      stop()
      opts.onTimeout('stream_stalled', on, elapsed)
      return
    }
    if (approvals > 0) {
      return
    }
    const level: WaitingLevel | null =
      elapsed >= limits.slowAfterMs ? 'slow' : (elapsed >= limits.noticeAfterMs ? 'notice' : null)
    if (level === null) {
      return
    }
    const key = `${level}|${on.kind === 'tool' ? on.name : ''}`
    if (key !== shown) {
      shown = key
      opts.onWaiting(level, on, elapsed)
    }
  }

  const set = opts.setInterval ?? ((fn: () => void, ms: number) => setInterval(fn, ms))
  const clear = opts.clearInterval ?? ((h: unknown) => clearInterval(h as ReturnType<typeof setInterval>))
  const handle = set(check, limits.tickMs)

  return {
    activity: () => {
      lastActivity = now()
    },
    toolStarted: (name) => {
      const entry = {name}
      tools.push(entry)
      let ended = false
      return () => {
        if (ended) {
          return
        }
        ended = true
        const index = tools.indexOf(entry)
        if (index >= 0) {
          tools.splice(index, 1)
        }
        // The next model request starts now: its silence is counted from here.
        lastActivity = now()
      }
    },
    approvalStarted: () => {
      if (approvals === 0) {
        pausedSince = now()
      }
      approvals++
      let ended = false
      return () => {
        if (ended) {
          return
        }
        ended = true
        approvals--
        if (approvals === 0 && pausedSince !== null) {
          pausedTotal += now() - pausedSince
          pausedSince = null
        }
        lastActivity = now()
      }
    },
    machineMs,
    stop,
    check,
  }
}
