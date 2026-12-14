import {jsonSchema, stepCountIs, streamText, tool, wrapLanguageModel} from 'ai'
import type {JSONSchema7, LanguageModel, ModelMessage, ToolSet} from 'ai'
import {AssistError, classifyError} from './assistError'
import type {ConversationStore} from './conversation'
import type {Registry} from './registry'
import {wireToolName} from './session'
import type {
  ApprovalPolicy,
  AssistEvent,
  AssistSession,
  ContextProvider,
  UndoReport,
} from './session'
import type {Transport} from './transport'
import {APPROVAL_EXPIRY_MS, DEFAULT_TOOL_LIMIT_MS, createTurnClock} from './turnClock'
import type {TurnClock, TurnClockLimits} from './turnClock'
import type {ContextBlock, Ref, ToolDescriptor} from './types'


/**
 * The agent loop (#1675; ai-workspace.md D1 §4, D7 §9): the user's turn
 * goes to the model with the registry's tools; the model's tool calls run
 * in the page through `registry.call`, their results go back to the model,
 * and that repeats until the model answers in text or the step cap is hit.
 * Only the model call leaves the browser (D1): the model, OPFS and geometry
 * never do, because tools return JSON summaries and the registry refuses
 * anything else (`json.ts`, D9).
 *
 * Built on the AI SDK's `streamText` with a `stopWhen` step cap rather than a
 * loop of our own: spike #1927 found it the one client whose stream, tool
 * round trip, multi-step loop, multi-turn history and abort all passed with
 * library code alone. This module imports `ai`, so it is only in the lazy
 * bundle (`runtime.ts`, built as its own entry: ai-workspace.md §9
 * Amendment 1). Nothing in the main bundle may import it.
 *
 * ai@7 specifics this relies on (spike #1927):
 * - the system prompt goes in `instructions`, since a system message inside
 *   `messages` throws without `allowSystemInMessages`;
 * - history is `result.responseMessages` (every step), not
 *   `(await result.response).messages` (the last step only).
 */


export interface AssistOptions {
  transport: Transport
  /** The host's tool registry; calls go through it so validation, the result guard and policy apply. */
  registry: Pick<Registry, 'list' | 'call' | 'context' | 'policyOf'>
  store: ConversationStore
  /** The system prompt. The context blocks are appended to it at every step. */
  instructions: string
  /** Per-step ambient state; defaults to the registry's context sources. */
  context?: ContextProvider
  policy?: ApprovalPolicy
  /** Most model calls in one turn. */
  maxSteps?: number
  /** The AI SDK's retries of a failed request (429, 5xx, network) before the error surfaces. */
  maxRetries?: number
  /** How long `undo` waits for running calls; {@link UNDO_SETTLE_MS} by default. */
  undoSettleMs?: number
  /** The turn clock's marks (`turnClock.ts`); its defaults otherwise. For tests. */
  clockLimits?: Partial<TurnClockLimits>
  /** How long an approval waits; `turnClock.ts` APPROVAL_EXPIRY_MS by default. For tests. */
  approvalExpiryMs?: number
  /** A call's limit for a tool that names none; `turnClock.ts` DEFAULT_TOOL_LIMIT_MS by default. For tests. */
  toolLimitMs?: number
}


export interface Assist {
  open(conversationId: string): AssistSession
}


/**
 * Model calls a turn may make. The cap stops a model looping on a tool that
 * keeps failing; spend is bounded separately, per request, by the relay's
 * credits (each step is its own relay request). It was 8 until owner testing
 * on SEESTRASSE ("show a plan view of the 3rd floor and identify an interior
 * wall"): query, properties, a failed spatial call, two more queries, then
 * isolate, select and frame used all 8 and the turn ended with no answer. A
 * real multi-part request needs room to recover from a failed call.
 */
export const DEFAULT_MAX_STEPS = 24


/**
 * Appended to the instructions for the turn's last step, which also runs
 * with `toolChoice: 'none'`: rather than end on a tool call and a "stopped
 * after N steps" notice, the model answers from what the tools returned.
 */
export const FINAL_STEP_NOTE =
  'This is your last step in this turn and tools are now off. Answer from what the tools have returned ' +
  'so far, and say in one short sentence what is left undone, if anything, so the user can ask you to continue.'


/**
 * @param opts
 * @return the assistant: `open(conversationId)` gives a session
 */
export function createAssist(opts: AssistOptions): Assist {
  return {open: (conversationId) => openSession(conversationId, opts)}
}


/**
 * Messages from turns older than this many are sent with their tool results
 * cut to a stub (`wireHistory`). The store keeps them whole (D10); only what
 * goes over the wire is bounded, because a result can be up to the
 * registry's 32k-character cap and a turn can make eight of them.
 */
export const FULL_RESULT_TURNS = 3
/** Turns of history sent at all; older ones stay in the store, unsent. */
export const MAX_WIRE_TURNS = 30
/**
 * Characters of history sent, as JSON: about 40k tokens at ~4 characters a
 * token. Chosen to leave a 128k-token context room for what is NOT history:
 * the current turn's own tool results (up to 8 steps of the registry's
 * 32k-character cap, ~64k tokens at worst), the instructions and context
 * blocks, and the tool schemas (a few thousand tokens).
 */
export const MAX_WIRE_CHARS = 160_000
/**
 * Bytes one step's messages may take, as JSON, when the transport has no
 * cap of its own (BYOK, Pro): about 100k tokens, leaving a 128k-token
 * context room for the instructions, context blocks and tool schemas.
 * {@link MAX_WIRE_CHARS} bounds earlier turns; this bounds the whole request,
 * the current turn included, whose tool results pile up step by step (up to
 * {@link DEFAULT_MAX_STEPS} − 1 of the registry's 32k-character cap, Codex on
 * #2305). A transport with a cap (the hosted relay's 64 KiB for signed-out
 * and free callers, `Transport.maxRequestBytes`) sets a tighter one.
 */
export const MAX_STEP_BYTES = 400_000
/**
 * Room left under a transport's cap for what the request carries besides
 * the messages and the tools and instructions measured here: the provider's
 * own fields (model, stream options, routing) and its message framing.
 */
export const REQUEST_SLACK_BYTES = 4096
/**
 * Messages one request may carry besides the system message. The hosted relay
 * refuses more than 200 in all (ai-chat.js `MAX_MESSAGES`), and a few long
 * turns get there under any byte budget (Codex on #2305).
 */
export const MAX_REQUEST_MESSAGES = 199
const STUB_RESULT = 'Result of an earlier turn, omitted to save space. Call the tool again if you need it.'
const STUB_STEP_RESULT = 'Result of an earlier step, omitted to save space. Call the tool again if you need it.'


/** What the loop keeps of a finished tool call, keyed by its call id until the stream reports it. */
interface CallOutcome {
  name: string
  stepId: string
  ok: boolean
  echo?: string
  refs?: Ref[]
  /** Whether the call's undo was kept: false when it was rolled back as it landed. */
  undoable: boolean
  error?: {code: string, message: string}
}


/** A step's undo handles, in call order, and whether the step has been undone. */
interface StepRecord {
  id: string
  calls: Array<{name: string, undo: () => Promise<void>}>
  undone: boolean
  /** Calls of this step still running, each settling once its undo is kept or rolled back. */
  inflight: Set<Promise<void>>
}


/**
 * How long `undo` waits for the running calls of the steps it undoes. A
 * view tool settles in milliseconds; this only bounds a tool that hangs,
 * after which undo goes ahead and such a call is rolled back when (if) it
 * lands, possibly out of order.
 */
export const UNDO_SETTLE_MS = 2000


/**
 * @param conversationId
 * @param opts
 * @return the session
 */
function openSession(conversationId: string, opts: AssistOptions): AssistSession {
  const maxSteps = opts.maxSteps ?? DEFAULT_MAX_STEPS
  const contextOf: ContextProvider = opts.context ?? (() => opts.registry.context())
  // Undo handles by step, oldest step first, across every turn: undo is a
  // stack (session.ts). Kept here, never in the store: they are closures
  // over live view state, meaningless after a reload.
  const steps: StepRecord[] = []
  const stepRecord = (id: string): StepRecord => {
    let record = steps.find((step) => step.id === id)
    if (!record) {
      record = {id, calls: [], undone: false, inflight: new Set()}
      steps.push(record)
    }
    return record
  }
  const undoable = (record: StepRecord) => !record.undone && record.calls.length > 0
  let turn = 0
  let current: AbortController | null = null
  // Undos queue behind each other (`undo` below), and `send` is refused
  // while any is pending.
  let undoChain: Promise<void> = Promise.resolve()
  let pendingUndos = 0

  const send = (text: string): AsyncIterable<AssistEvent> => {
    // Refused, not queued, during an undo too: a turn that ran while an undo
    // waited for running calls would have its changes overwritten when the
    // undo's snapshots land. The panel disables Send meanwhile.
    if (current || pendingUndos > 0) {
      return once({type: 'error', code: 'busy'}, {type: 'done', finishReason: 'error'})
    }
    const controller = new AbortController()
    current = controller
    turn++
    const events = channel<AssistEvent>(() => controller.abort())
    runTurn(turn, text, controller, events)
      .catch((e) => {
        // runTurn reports its own failures as events; reaching here is a bug
        // in it, and the session must still end the turn rather than hang.
        // Only the classification is logged: an SDK error carries the request
        // body, which is the conversation, and a console line becomes a
        // Sentry breadcrumb.
        const classified = classifyError(e, controller.signal.aborted)
        console.error('assist: turn failed outside the stream:', classified)
        events.push({type: 'error', ...classified})
        events.push({type: 'done', finishReason: 'error'})
      })
      .finally(() => {
        if (current === controller) {
          current = null
        }
        events.close()
      })
    return events
  }

  /**
   * @param turnNumber
   * @param text the user's message
   * @param controller this turn's abort
   * @param events where the turn's events go
   */
  async function runTurn(turnNumber: number, text: string, controller: AbortController, events: Channel<AssistEvent>) {
    const userMessage: ModelMessage = {role: 'user', content: text}
    const history = await opts.store.load(conversationId)
    let model: LanguageModel
    try {
      model = opts.transport.model()
    } catch (e) {
      // No key: nothing was sent, so nothing is kept either; the user's
      // retry after adding one is the turn.
      events.push({type: 'error', ...classifyError(e)})
      events.push({type: 'done', finishReason: 'error'})
      return
    }
    // One error event per turn: an abort, say, can surface both as the
    // stream's 'abort' part and as a rejection of what follows it.
    let failed = false
    let resumable = false
    const fail = (event: AssistEvent & {type: 'error'}) => {
      if (!failed) {
        failed = true
        resumable = event.resumeAt !== undefined
        events.push(event)
      }
    }

    // The turn's clock (turnClock.ts): it tells the host when the turn is
    // slow, and ends it past its limit or when the model's stream goes
    // silent. Its error is the turn's one error (`fail` keeps the first),
    // so the abort that follows is not reported as the user's stop.
    let timedOut = false
    const clock = createTurnClock({
      ...(opts.clockLimits ? {limits: opts.clockLimits} : {}),
      onWaiting: (level, on, elapsedMs) => events.push({type: 'waiting', level, on, elapsedMs}),
      onTimeout: (reason, on) => {
        timedOut = true
        fail({type: 'error', code: reason === 'turn_limit' ? 'timed_out' : 'stream_stalled', on})
        controller.abort()
      },
    })
    const unwatch = opts.transport.watchActivity?.(clock.activity) ?? (() => undefined)
    try {
      await streamTurn()
    } finally {
      clock.stop()
      unwatch()
    }

    /** The turn's model calls and their tools, on the clock above. */
    async function streamTurn() {
      const outcomes = new Map<string, CallOutcome>()
      // Two step counters, each exact for what it labels:
      // - `streamStep` counts the stream's 'start-step' parts, for the parts the
      //   reader reads (text, tool calls), which are in stream order;
      // - `execStep` is set by prepareStep just before each model call, for
      //   what tool execution does (approval requests, undo handles), which
      //   can run ahead of the reader.
      let streamStep = 0
      let execStep = 0
      let started = false
      const streamStepId = () => `${turnNumber}.${streamStep}`
      const execStepId = () => `${turnNumber}.${execStep}`
      const {tools, nameOf} = toolSet(opts.registry.list(), {
        stepId: execStepId,
        push: (event) => events.push(event),
        registry: opts.registry,
        policy: opts.policy,
        outcomes,
        stepRecord,
        clock,
        approvalExpiryMs: opts.approvalExpiryMs ?? APPROVAL_EXPIRY_MS,
        toolLimitMs: opts.toolLimitMs ?? DEFAULT_TOOL_LIMIT_MS,
      })
      const instructionsNow = () => withContext(opts.instructions, contextOf())
      const toolsBytes = jsonBytes(opts.registry.list().map(({name, description, inputSchema}) =>
        ({name, description, inputSchema})))
      // A transport's cap can be above what a model's context takes (Pro's is
      // the relay's technical one), so the smaller of the two holds.
      const stepBudget = (instructions: string, requestCap: number | undefined) => (requestCap === undefined ? MAX_STEP_BYTES :
        Math.min(MAX_STEP_BYTES, Math.max(0, requestCap - toolsBytes - jsonBytes(instructions) - REQUEST_SLACK_BYTES)))

      if (typeof model !== 'string' && opts.transport.maxRequestBytes) {
        model = retryTooLarge(model, {
          transport: opts.transport,
          signal: controller.signal,
          budgetFor: stepBudget,
          onResized: (fromBytes, toBytes, tier) => events.push({
            type: 'recovered', condition: 'body_resized', fromBytes, toBytes, ...(tier === undefined ? {} : {tier}),
          }),
        })
      }

      let stepsRun = 0
      const result = streamText({
        model,
        instructions: instructionsNow(),
        messages: [...wireHistory(history), userMessage],
        tools,
        stopWhen: stepCountIs(maxSteps),
        abortSignal: controller.signal,
        ...(opts.maxRetries === undefined ? {} : {maxRetries: opts.maxRetries}),
        // The view changes as tools run, so each step gets the context as it
        // is now ("Selection: 7" after a select), not as it was at send.
        prepareStep: async ({stepNumber, messages}) => {
          execStep = stepNumber
          // A model request begins: the stream's silence is counted from here.
          clock.activity()
          // Asked at every step: the relay names its cap on each response, and
          // the credential (so the tier) can change mid-turn (Codex on #2305).
          const requestCap = await opts.transport.maxRequestBytes?.()
          // The last step answers instead of calling another tool
          // (FINAL_STEP_NOTE), a one-step cap's only step included: a turn
          // never ends on a tool call while the provider honours this.
          const last = stepNumber === maxSteps - 1
          const instructions = last ? `${instructionsNow()}\n\n${FINAL_STEP_NOTE}` : instructionsNow()
          // Only present when over budget; the SDK carries an override forward,
          // so a result stubbed here stays stubbed for the steps after.
          const bounded = boundStepMessages(messages, stepBudget(instructions, requestCap))
          return {
            ...(bounded ? {messages: bounded} : {}),
            instructions,
            ...(last ? {toolChoice: 'none' as const} : {}),
          }
        },
        // Errors are read from the stream below; without this the SDK also
        // logs each one to the console.
        onError: () => undefined,
      })

      try {
        for await (const part of result.fullStream) {
          clock.activity()
          switch (part.type) {
            case 'start-step':
              if (started) {
                streamStep++
              }
              started = true
              stepsRun++
              break
            case 'text-delta':
              if (part.text) {
                events.push({type: 'text-delta', stepId: streamStepId(), text: part.text})
              }
              break
            case 'tool-call':
              events.push({type: 'tool-call', stepId: streamStepId(), callId: part.toolCallId,
                name: nameOf(part.toolName), input: part.input})
              break
            case 'tool-result':
            case 'tool-error': {
              const outcome = outcomes.get(part.toolCallId) ?? refusedCall(part, nameOf, streamStepId())
              outcomes.delete(part.toolCallId)
              events.push({
                type: 'tool-result', stepId: outcome.stepId, callId: part.toolCallId, name: outcome.name,
                ok: outcome.ok, undoable: outcome.undoable,
                ...(outcome.echo === undefined ? {} : {echo: outcome.echo}),
                ...(outcome.refs === undefined ? {} : {refs: outcome.refs}),
                ...(outcome.error === undefined ? {} : {error: outcome.error}),
              })
              break
            }
            case 'finish': {
              const usage = part.totalUsage ?? {}
              events.push({type: 'usage', inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
                totalTokens: usage.totalTokens})
              break
            }
            case 'abort':
              fail({type: 'error', code: 'aborted'})
              break
            case 'error':
              fail({type: 'error', ...classifyError(part.error, controller.signal.aborted)})
              break
            default:
              break
          }
        }
      } catch (e) {
        fail({type: 'error', ...classifyError(e, controller.signal.aborted)})
      }

      // History. A finished turn keeps the user's message and every step's
      // response messages whole (D10: providerOptions included). A failed or
      // stopped one keeps only the user's message: its steps can end in a
      // tool call whose result never came, and providers reject a history
      // holding one. The view state those calls left is in the next turn's
      // context block anyway.
      let response: ModelMessage[] = []
      if (!failed) {
        try {
          response = await result.responseMessages as ModelMessage[]
        } catch (e) {
          fail({type: 'error', ...classifyError(e, controller.signal.aborted)})
        }
      }
      // A refusal that says when to try again (`resumeAt`, the hosted relay's
      // out-of-credits) keeps nothing, like a missing key: the host holds the
      // message and sends it again as the turn (Share's paused turn), and a
      // copy kept here would reach the model twice.
      if (!resumable) {
        await opts.store.append(conversationId, failed ? [userMessage] : [userMessage, ...response])
      }
      if (failed) {
        events.push({type: 'done', finishReason: controller.signal.aborted && !timedOut ? 'aborted' : 'error'})
        return
      }
      const finishReason = String(await result.finishReason)
      // Only the step cap ends a turn whose last step still called tools, and
      // with the last step's tools off that is a provider that ignored
      // `tool_choice: 'none'`.
      if (finishReason === 'tool-calls' && stepsRun >= maxSteps) {
        events.push({type: 'step-limit', steps: stepsRun})
      }
      events.push({type: 'done', finishReason})
    }
  }

  return {
    conversationId,
    send,
    abort: () => current?.abort(),
    canUndo: (stepId) => {
      const record = steps.find((step) => step.id === stepId)
      return Boolean(record && undoable(record))
    },
    lastUndoable: () => [...steps].reverse().find(undoable)?.id ?? null,
    isUndoing: () => pendingUndos > 0,
    // Undos run one at a time, in the order asked: each waits, bounded, for
    // running calls, and a second undo that read the stack meanwhile (a
    // double click, an older step's Undo) would otherwise reverse an older
    // step first and then have the newer snapshot land on top of it.
    undo: (stepId) => {
      pendingUndos++
      const run = undoChain.then(() => undoNow(stepId))
      undoChain = run.then(() => undefined, () => undefined)
      return run.finally(() => {
        pendingUndos--
      })
    },
  }

  /**
   * @param stepId
   * @return what was undone
   */
  async function undoNow(stepId: string): Promise<UndoReport> {
    const report: UndoReport = {undone: 0, failed: [], steps: []}
    const index = steps.findIndex((step) => step.id === stepId)
    if (index < 0 || !undoable(steps[index])) {
      return report
    }
    // The step asked for and every newer one: undoing an older step's
    // snapshot alone would bring back state a newer step's undo had
    // already taken away. Already-undone steps were reversed once already.
    const affected = steps.slice(index).filter((record) => !record.undone)
    // 1. Mark them undone first, so their running calls see shouldCommit()
    //    false and apply nothing (types.ts ToolContext).
    affected.forEach((record) => {
      record.undone = true
    })
    // 2. Wait, bounded, for those calls to settle: a call that ignored the
    //    check rolls itself back as it lands, and it is the newest change,
    //    so it must go before the older calls are reversed.
    const running = affected.flatMap((record) => [...record.inflight])
    if (running.length > 0) {
      await Promise.race([Promise.all(running),
        new Promise((resolve) => setTimeout(resolve, opts.undoSettleMs ?? UNDO_SETTLE_MS))])
    }
    // 3. Reverse strictly newest first.
    for (const record of [...affected].reverse()) {
      if (record.calls.length === 0) {
        continue
      }
      report.steps.push(record.id)
      for (const {name, undo} of [...record.calls].reverse()) {
        try {
          await undo()
          report.undone++
        } catch (e) {
          report.failed.push({name, message: errorMessage(e)})
        }
      }
    }
    return report
  }
}


/**
 * The outcome of a call the SDK refused before running it: a tool name the
 * set doesn't have (an invented one, or a registry name with its dots), or
 * arguments that aren't JSON. The registry is never called for these.
 *
 * @param part the stream's tool-error part
 * @param nameOf wire name → registry name
 * @param stepId
 * @return the outcome
 */
function refusedCall(part: {toolName: string, error?: unknown}, nameOf: (wire: string) => string,
  stepId: string): CallOutcome {
  // The stream reports this error as its string form ("AI_NoSuchToolError:
  // Model tried to call unavailable tool …"), not the error object.
  const unknown = (part.error as {name?: string} | undefined)?.name === 'AI_NoSuchToolError' ||
    String(part.error).startsWith('AI_NoSuchToolError')
  return {
    name: nameOf(part.toolName), stepId, ok: false, undoable: false,
    error: {code: unknown ? 'unknown_tool' : 'invalid_input', message: errorMessage(part.error)},
  }
}


/**
 * What of the stored history goes over the wire. The store keeps every
 * message whole (D10); this bounds the request so a long conversation
 * doesn't grow past the model's context window and fail every turn after.
 *
 * 1. Only the last {@link MAX_WIRE_TURNS} turns are sent.
 * 2. Tool results of all but the last {@link FULL_RESULT_TURNS} turns are
 *    cut to a stub.
 * 3. While it is still over {@link MAX_WIRE_CHARS}, the newest full turns'
 *    results are stubbed too, oldest first, and then the oldest turns are
 *    dropped, down to the last one.
 *
 * Whole turns only: a turn starts at a user message and holds its own tool
 * calls and their results, so the result is never headed by anything but a
 * user message and never holds a result without its call (providers reject
 * both). Tool calls themselves are never cut, so every call keeps a result.
 *
 * @param history the stored messages
 * @return the messages to send
 */
export function wireHistory(history: ModelMessage[]): ModelMessage[] {
  const turns: ModelMessage[][] = []
  for (const message of history) {
    if (message.role === 'user') {
      turns.push([message])
    } else if (turns.length > 0) {
      turns[turns.length - 1].push(message)
    }
    // A message before the first user message has no turn, and is not sent.
  }
  let sent = turns.slice(-MAX_WIRE_TURNS)
  const stubbed = (turn: ModelMessage[]) => turn.map((message) => stubToolResults(message))
  sent = sent.map((turn, index) => (index < sent.length - FULL_RESULT_TURNS ? stubbed(turn) : turn))
  const size = () => sent.reduce((sum, turn) => sum + JSON.stringify(turn).length, 0)
  for (let index = Math.max(0, sent.length - FULL_RESULT_TURNS); index < sent.length && size() > MAX_WIRE_CHARS; index++) {
    sent[index] = stubbed(sent[index])
  }
  while (sent.length > 1 && size() > MAX_WIRE_CHARS) {
    sent = sent.slice(1)
  }
  return sent.flat()
}


/**
 * @param value
 * @return its JSON's size in UTF-8 bytes, as a request body counts it
 */
function jsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length
}


/**
 * Re-run a step the relay refused as over its body cap, once, at the smaller
 * cap the refusal named (Share#2307). The sizing in `prepareStep` goes by the
 * cap the transport last heard, which a tier drop between two requests
 * (Pro → Free, or the relay briefly serving Free) leaves stale; the refusal
 * itself carries the new cap, and the relay refuses before any ledger write,
 * so a retry costs nothing.
 *
 * Why a model wrapper (`wrapStream`) rather than the SDK's own retries: the
 * SDK retries only an `APICallError` marked retryable, and re-sends the same
 * messages (its retry closes over the step's messages; `prepareStep` is not
 * asked again), so it can't re-size. `streamText` called afresh for the rest
 * of the turn could, but would restart step numbering, usage totals, the
 * stored response messages and the undo records. Inside one `doStream` call
 * the SDK sees a single call that succeeded: no second step, no second
 * `start-step`, nothing for undo, ids or history to double-count. The prompt
 * is the provider-level one here (a leading system message, then the same
 * user/assistant/tool shapes), and {@link boundStepMessages} runs on it
 * unchanged once the system messages are set aside.
 *
 * Only a `body_too_large` refusal, and only when re-bounding to the cap the
 * transport now names actually changes the request: a malformed body
 * (`bad_request`) is final, and a request that already fits the cap by our
 * count (a refusal naming no smaller cap than the step was sized to) would be
 * refused again. One retry per `doStream` call, so one per step; the SDK
 * doesn't retry an `AssistError` itself.
 *
 * @param model the transport's model
 * @param hooks the transport (for its cap now), the turn's signal, the
 *   budget for a cap and system text, and what to tell the host on success
 * @return the model, retrying a too-large refusal once
 */
function retryTooLarge(model: Exclude<LanguageModel, string>, hooks: {
  transport: Transport
  signal: AbortSignal
  budgetFor: (instructions: string, requestCap: number | undefined) => number
  /** Called once the retry was accepted, never when it failed (a failed one is the turn's error). */
  onResized: (fromBytes: number, toBytes: number, tier: string | undefined) => void
}): LanguageModel {
  return wrapLanguageModel({
    model,
    middleware: {
      wrapStream: async ({doStream, params, model: inner}) => {
        try {
          return await doStream()
        } catch (refusal) {
          if (hooks.signal.aborted || classifyError(refusal).code !== 'body_too_large') {
            throw refusal
          }
          const cap = await hooks.transport.maxRequestBytes?.()
          if (cap === undefined) {
            throw refusal
          }
          const system = params.prompt.filter((message) => message.role === 'system')
          const rest = params.prompt.filter((message) => message.role !== 'system')
          const budget = hooks.budgetFor(system.map((message) => message.content).join('\n'), cap)
          const bounded = boundStepMessages(rest as unknown as ModelMessage[], budget)
          // undefined: it already fits by our count. Same size: over budget but
          // nothing left to cut (one huge message, the newest result), which
          // `boundStepMessages` returns as a copy. Either way the same request
          // would be refused again.
          if (!bounded || jsonBytes(bounded) >= jsonBytes(rest)) {
            throw refusal
          }
          const retried = await inner.doStream({...params, prompt: [...system, ...bounded] as unknown as typeof params.prompt})
          // Reported only now that the retry was accepted: one failure, one event.
          hooks.onResized(jsonBytes(rest), jsonBytes(bounded), classifyError(refusal).tier)
          return retried
        }
      },
    },
  })
}


/**
 * Bound one step's request (Codex on #2305): when the messages are over
 * `budget` bytes or {@link MAX_REQUEST_MESSAGES} messages, cut what goes over
 * the wire in this order, stopping as soon as they fit (stubbing only helps
 * bytes, so a request over on count alone goes straight to step 3):
 *
 * 1. this turn's tool results, oldest step first; the newest step's are what
 *    the model is about to act on, so they stay;
 * 2. earlier turns' tool results ({@link wireHistory} already stubbed all but
 *    the last few, and sizes them against a far larger budget);
 * 3. earlier turns themselves, oldest first, whole turns only.
 *
 * Only the wire changes: the stored turn keeps every result whole (D10), since
 * the store takes the SDK's response messages, not the request. What still
 * doesn't fit (one result over a small cap) goes as it is, and the transport's
 * refusal surfaces as it did before.
 *
 * @param messages what the SDK is about to send for this step
 * @param budget bytes, as JSON
 * @return the bounded messages, or undefined when they already fit
 */
export function boundStepMessages(messages: ModelMessage[], budget = MAX_STEP_BYTES,
  maxMessages = MAX_REQUEST_MESSAGES): ModelMessage[] | undefined {
  let out = [...messages]
  const bytesFit = () => jsonBytes(out) <= budget
  const fits = () => out.length <= maxMessages && bytesFit()
  if (fits()) {
    return undefined
  }
  const turnStart = () => out.map((m) => m.role).lastIndexOf('user')
  const toolIndexes = (from: number, to: number) =>
    out.map((m, index) => (index >= from && index < to && m.role === 'tool' ? index : -1)).filter((i) => i >= 0)
  const stubbing = [
    ...toolIndexes(turnStart() + 1, out.length).slice(0, -1).map((index) => ({index, stub: STUB_STEP_RESULT})),
    ...toolIndexes(0, turnStart()).map((index) => ({index, stub: STUB_RESULT})),
  ]
  for (const {index, stub} of stubbing) {
    if (bytesFit()) {
      break
    }
    out[index] = stubToolResults(out[index], stub)
    if (fits()) {
      return out
    }
  }
  while (turnStart() > 0 && !fits()) {
    // Drop through the next user message after the first, so the request
    // still starts at a user message and keeps every call with its result.
    const next = out.findIndex((m, index) => index > 0 && m.role === 'user')
    out = out.slice(next)
  }
  return out
}


/**
 * @param message
 * @param stub the text that replaces each result
 * @return the message with each tool result's output cut to a stub
 */
function stubToolResults(message: ModelMessage, stub = STUB_RESULT): ModelMessage {
  if (message.role !== 'tool' || !Array.isArray(message.content)) {
    return message
  }
  return {
    ...message,
    content: message.content.map((part) => (part.type === 'tool-result' ?
      {...part, output: {type: 'text' as const, value: stub}} : part)),
  } as ModelMessage
}


interface ToolHooks {
  stepId: () => string
  push: (event: AssistEvent) => void
  registry: Pick<Registry, 'call' | 'policyOf' | 'list'>
  policy?: ApprovalPolicy
  outcomes: Map<string, CallOutcome>
  stepRecord: (id: string) => StepRecord
  /** The turn's clock: paused while a question asks, told what each call waits on. */
  clock: TurnClock
  approvalExpiryMs: number
  /** A call's limit when its tool names none. */
  toolLimitMs: number
}


/**
 * The registry's tools as AI SDK tools. Each schema is passed through as the
 * JSON Schema it already is (`jsonSchema()`, no zod), with no SDK-side
 * validation: `registry.call` validates and its error lists every violation,
 * which is the error a model can act on (eval #1929). Every outcome, failures
 * included, goes back to the model as the tool's result.
 *
 * @param descriptors the registry's list
 * @param hooks
 * @return the tool set, and wire name → registry name
 */
function toolSet(descriptors: ToolDescriptor[], hooks: ToolHooks): {tools: ToolSet, nameOf: (wire: string) => string} {
  const names = new Map<string, string>()
  const tools: ToolSet = {}
  for (const descriptor of descriptors) {
    const wire = wireToolName(descriptor.name)
    names.set(wire, descriptor.name)
    tools[wire] = tool({
      description: descriptor.description,
      inputSchema: jsonSchema(descriptor.inputSchema as JSONSchema7),
      execute: (input: unknown, {toolCallId, abortSignal}) =>
        runTool(descriptor.name, input, toolCallId, abortSignal, hooks),
    })
  }
  return {tools, nameOf: (wire) => names.get(wire) ?? wire}
}


/** The only policies that run without asking; anything else, or nothing, asks. */
const RUNS_WITHOUT_ASKING = new Set(['run', 'runWithUndo'])


/**
 * Run one call. The policy is read from the registry now, not from the
 * turn's tool list, so a provider re-registering a tool mid-turn can't carry
 * an old, laxer policy past the approval check.
 *
 * Stop wins over a slow tool: the call is raced against the turn's signal,
 * and an abort answers the model at once (`aborted`) so the turn ends
 * promptly even when the tool never settles.
 *
 * A call must not change the view once the user has stopped the turn or
 * undone its step (they would see a change they cancelled, or lose one they
 * made since). The primary mechanism is the tool's own check: the call gets
 * `ctx.shouldCommit()`, false from then on, and a state-changing tool
 * checks it right before it mutates (types.ts `ToolContext`). The backstop,
 * for a tool that doesn't check, is to run the call's own undo as it lands.
 * Either way the call is reported `rolled_back`, with no echo, and the model
 * is told it didn't take effect. The backstop restores the snapshot the
 * call took when it started, which can be older than a change the user
 * made meanwhile; only the check avoids that.
 *
 * @param name the registry name
 * @param input
 * @param callId
 * @param signal the turn's abort
 * @param hooks
 * @return what the model is sent: the result's `content`, or `{error}`
 */
async function runTool(name: string, input: unknown, callId: string,
  signal: AbortSignal | undefined, hooks: ToolHooks): Promise<unknown> {
  // The step is fixed, and its record made, when the call starts: a call
  // finishing late still belongs to the step that made it, and an undo of
  // that step (or an older one) while it runs marks the record undone.
  const stepId = hooks.stepId()
  const record = hooks.stepRecord(stepId)
  const fail = (error: {code: string, message: string}) => {
    hooks.outcomes.set(callId, {name, stepId, ok: false, undoable: false, error})
    return {error}
  }
  let policy: string | undefined
  try {
    policy = hooks.registry.policyOf(name)
  } catch (e) {
    return fail(toolErrorJson(e))
  }
  const descriptor = hooks.registry.list().find((known) => known.name === name)
  if (!RUNS_WITHOUT_ASKING.has(String(policy))) {
    hooks.push({type: 'approval-request', stepId, callId, name, input})
    const annotations = descriptor?.annotations ?? {}
    let approved = false
    // The question's own expiry (turnClock.ts APPROVAL_EXPIRY_MS): the turn's
    // clock is paused while it asks, so without one a card nobody answers
    // would hold the turn open for good.
    const expiry = new AbortController()
    const expiryTimer = setTimeout(() => expiry.abort(), hooks.approvalExpiryMs)
    const endApproval = hooks.clock.approvalStarted()
    try {
      // Exactly `true`: 'no', {approved: false} and 1 are not approvals.
      // Raced with the turn's abort and the expiry: nothing else ends a
      // host's pending question, and a stopped turn must not hang on it.
      // The host gets both signals, to take its question down.
      const answer = hooks.policy?.confirm?.({name, input, annotations, callId, stepId,
        ...(signal ? {signal} : {}), expired: expiry.signal})
      const settled = await untilAborted(Promise.resolve(answer), anySignal(signal, expiry.signal))
      approved = settled?.result === true
    } catch {
      approved = false
    } finally {
      clearTimeout(expiryTimer)
      endApproval()
    }
    if (signal?.aborted) {
      // An approval that lands with the stop does not run the tool.
      return fail({code: 'aborted', message: `'${name}' was stopped before it ran.`})
    }
    if (expiry.signal.aborted && !approved) {
      const minutes = Math.round(hooks.approvalExpiryMs / MS_PER_MINUTE)
      return fail({
        code: 'expired',
        message: `'${name}' waited ${minutes} min for the user's approval with no answer, so it was not run. ` +
          'Tell the user it was not done; they can ask again.',
      })
    }
    if (!approved) {
      return fail({
        code: 'denied',
        message: `'${name}' needs the user's approval, which they did not give, so it was not run. ` +
          'Tell the user it was not done and why; do not retry it.',
      })
    }
  }
  // Past its limit a call is given up on as a stopped one is: it must not
  // change the view when (if) it lands.
  let callTimedOut = false
  const shouldCommit = () => !signal?.aborted && !record.undone && !callTimedOut
  const endTool = hooks.clock.toolStarted(name)
  const call = hooks.registry.call(name, input, {...(signal ? {signal} : {}), shouldCommit})
  // What happens when the call lands: its undo is kept, or (stopped or
  // undone meanwhile) run at once. Tracked on the step so `undo` can wait
  // for it, and it runs even after the race below has given up on the call.
  const landing = call.then(async (result) => {
    if (!result.undo) {
      return {result, kept: false, rolledBack: false}
    }
    if (!shouldCommit()) {
      // Through a promise: an undo that throws synchronously, or returns
      // nothing, must not turn the rollback into a failure of its own.
      await Promise.resolve().then(() => result.undo?.()).catch(() => undefined)
      return {result, kept: false, rolledBack: true}
    }
    record.calls.push({name, undo: result.undo})
    return {result, kept: true, rolledBack: false}
  })
  // The race below can give up on the call (a stop, a timeout, or a turn
  // already aborted when the SDK ran it, which the registry refuses with a
  // rejection), so the call's own failure must never go unhandled: an
  // unhandled rejection is a page error in the browser and a crash in Node.
  landing.catch(() => undefined)
  // Only a call that can change the view is waited for by undo: a
  // read-only one ('run'), however slow (model.properties on a busy engine),
  // has nothing to land.
  if (policy !== 'run') {
    const settledLanding = landing.then(() => undefined, () => undefined)
    record.inflight.add(settledLanding)
    settledLanding.then(() => record.inflight.delete(settledLanding))
  }
  const limitMs = descriptor?.timeoutMs ?? hooks.toolLimitMs
  const limit = new AbortController()
  const limitTimer = setTimeout(() => {
    callTimedOut = true
    limit.abort()
  }, limitMs)
  let settled
  try {
    settled = await untilAborted(landing, anySignal(signal, limit.signal))
  } catch (e) {
    return fail(toolErrorJson(e))
  } finally {
    clearTimeout(limitTimer)
    endTool()
  }
  if (!settled && !signal?.aborted && callTimedOut) {
    return fail({
      code: 'timed_out',
      message: `'${name}' did not finish within ${Math.round(limitMs / MS_PER_S)} s, so it was stopped and ` +
        'nothing it did will take effect. Tell the user; do not retry it unchanged.',
    })
  }
  if (!settled) {
    return fail({code: 'aborted', message: `'${name}' was stopped before it finished.`})
  }
  const {result, kept, rolledBack} = settled.result
  if (rolledBack) {
    return fail({
      code: 'rolled_back',
      message: `'${name}' finished after the user undid its step, so its change was reversed and did not take ` +
        'effect. Do not report it as done.',
    })
  }
  hooks.outcomes.set(callId, {name, stepId, ok: true, echo: result.echo, refs: result.refs, undoable: kept})
  return result.content
}


const MS_PER_S = 1000
const MS_PER_MINUTE = 60_000


/**
 * @param signals
 * @return one that fires when any of them does (or already has); undefined for none
 */
function anySignal(...signals: Array<AbortSignal | undefined>): AbortSignal | undefined {
  const present = signals.filter((signal): signal is AbortSignal => signal !== undefined)
  if (present.length <= 1) {
    return present[0]
  }
  const combined = new AbortController()
  for (const signal of present) {
    if (signal.aborted) {
      combined.abort()
      break
    }
    signal.addEventListener('abort', () => combined.abort(), {once: true})
  }
  return combined.signal
}


/**
 * @param promise
 * @param signal
 * @return `{result}` when `promise` settles first, or null when `signal`
 *   fires first (or had already); rejects when `promise` does first
 */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<{result: T} | null> {
  if (!signal) {
    return promise.then((result) => ({result}))
  }
  if (signal.aborted) {
    return Promise.resolve(null)
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => resolve(null)
    signal.addEventListener('abort', onAbort, {once: true})
    promise.then(
      (result) => {
        signal.removeEventListener('abort', onAbort)
        resolve({result})
      },
      (e) => {
        signal.removeEventListener('abort', onAbort)
        reject(e)
      })
  })
}


/**
 * @param e what a tool call threw
 * @return the error as the model and the UI get it: a `ToolError`'s own
 *   JSON (code, message, details — matched by shape, since the registry's
 *   copy of the class is in the main bundle), else a generic one
 */
function toolErrorJson(e: unknown): {code: string, message: string, details?: unknown} {
  const candidate = e as {name?: string, toJSON?: () => {code: string, message: string, details?: unknown}}
  if (candidate?.name === 'ToolError' && typeof candidate.toJSON === 'function') {
    return candidate.toJSON()
  }
  if (e instanceof AssistError) {
    return {code: e.code, message: e.message}
  }
  return {code: 'error', message: errorMessage(e)}
}


/**
 * @param instructions
 * @param blocks
 * @return the system prompt with each context block appended under its own heading
 */
function withContext(instructions: string, blocks: ContextBlock[]): string {
  if (blocks.length === 0) {
    return instructions
  }
  return [instructions, ...blocks.map((block) => `## Current ${block.id}\n${block.text}`)].join('\n\n')
}


/**
 * @param e
 * @return its message, or its string form
 */
function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}


interface Channel<T> extends AsyncIterable<T> {
  push(item: T): void
  close(): void
}


/**
 * A push-to-pull queue: the turn pushes events as they happen (from the
 * stream reader and from tool execution, which can be waiting on an
 * approval), and the host pulls them with `for await`.
 *
 * @param onCancel called when the consumer stops iterating before the end
 * @return the channel
 */
function channel<T>(onCancel: () => void): Channel<T> {
  const items: T[] = []
  let wake: (() => void) | null = null
  let closed = false
  const arrival = () => new Promise<void>((resolve) => {
    wake = resolve
  })
  return {
    push: (item) => {
      if (!closed) {
        items.push(item)
        wake?.()
      }
    },
    close: () => {
      closed = true
      wake?.()
    },
    [Symbol.asyncIterator]: () => ({
      next: async (): Promise<IteratorResult<T>> => {
        while (items.length === 0 && !closed) {
          await arrival()
          wake = null
        }
        return items.length > 0 ? {value: items.shift() as T, done: false} : {value: undefined, done: true}
      },
      return: (): Promise<IteratorResult<T>> => {
        if (!closed) {
          onCancel()
        }
        return Promise.resolve({value: undefined, done: true})
      },
    }),
  }
}


/**
 * @param items
 * @return an iterable of exactly these
 */
function once<T>(...items: T[]): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator]: () => ({
      next: () => Promise.resolve(items.length > 0 ?
        {value: items.shift() as T, done: false} :
        {value: undefined, done: true}),
    }),
  }
}
