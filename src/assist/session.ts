import type {AssistErrorCode} from './assistError'
import type {WaitingLevel, WaitingOn} from './turnClock'
import type {ContextBlock, Ref, ToolAnnotations} from './types'


/**
 * The agent loop's public shapes (ai-workspace.md §9, "Entry point" and
 * "Event stream"). They live apart from `loop.ts` so the host can type its
 * side from the main bundle; the loop itself is only in the lazy bundle
 * (`runtime.ts`).
 *
 * A turn is one `send`. A step is one model call within it plus the tool
 * calls that call made; the loop runs up to `maxSteps` of them, stopping
 * early when the model answers without calling a tool. `stepId` names a step
 * across the session (`<turn>.<step>`), and is what `undo` takes.
 *
 * Undo is a stack across the session's turns: undoing a step first undoes
 * every newer step, newest first, so the view never goes back to a state
 * the user had already undone past. `lastUndoable()` is the one step a UI
 * should offer Undo on.
 */
export type AssistEvent =
  | {type: 'text-delta', stepId: string, text: string}
  | {type: 'tool-call', stepId: string, callId: string, name: string, input: unknown}
  /**
   * A call the policy says needs the user's approval (ai-workspace.md §9,
   * "Approval policy"). The loop asks `policy.confirm`, which denies by
   * default; a denial is reported to the model, which tells the user.
   */
  | {type: 'approval-request', stepId: string, callId: string, name: string, input: unknown}
  /**
   * `ok` false carries the error the model was sent: the registry's
   * `ToolError` JSON, or `code: 'denied'` when approval was not given.
   * `echo` is what the UI shows ("Selected 7 elements"), from the tool's own
   * result, never from the model's account of it (eval #1929, §9).
   */
  | {type: 'tool-result', stepId: string, callId: string, name: string, ok: boolean,
      echo?: string, refs?: Ref[], undoable: boolean, error?: {code: string, message: string}}
  | {type: 'usage', inputTokens?: number, outputTokens?: number, totalTokens?: number}
  /**
   * The turn used all `maxSteps` model calls and the last one still called
   * tools, so the model never answered. The turn is kept; asking again
   * carries on from it.
   */
  | {type: 'step-limit', steps: number}
  /**
   * A step the relay refused as over its body cap was re-sized and re-sent,
   * and the retry was accepted (loop.ts `retryTooLarge`). The turn went on as
   * if nothing happened; this is for the host to count, never to show. Only
   * after the retry succeeded: a failed one is the `error` event instead.
   * `fromBytes` and `toBytes` are the step's messages as JSON before and after
   * re-bounding; `tier` is the relay's, from its refusal.
   */
  | {type: 'recovered', condition: 'body_resized', fromBytes: number, toBytes: number, tier?: string}
  /**
   * `resumeAt` (epoch ms), on a hosted `credits_exhausted`: when the relay's
   * budget admits again. A turn refused with one keeps nothing in the
   * conversation (loop.ts): the host holds the message and sends it again
   * as the turn, or gives it back to the user.
   */
  /**
   * The turn has been waiting on the machine past `turnClock.ts`'s notice
   * (`notice`, 30 s) or slow (`slow`, 60 s) mark. Sent again when what it
   * waits on changes at that level; never while an approval card asks, whose
   * time is the user's and does not count.
   */
  | {type: 'waiting', level: WaitingLevel, on: WaitingOn, elapsedMs: number}
  /**
   * `on`, for `timed_out` and `stream_stalled`: what the turn was waiting on
   * when its clock ended it.
   */
  | {type: 'error', code: AssistErrorCode, status?: number, tier?: string, resumeAt?: number, on?: WaitingOn}
  | {type: 'done', finishReason: string}


/** What `session.undo(stepId)` did. */
export interface UndoReport {
  /** Tool calls reversed, latest first. */
  undone: number
  /** Calls whose undo threw (their state was replaced, e.g. another model loaded). */
  failed: Array<{name: string, message: string}>
  /** Every step now undone: the one asked for and any newer ones undone before it. */
  steps: string[]
}


export interface AssistSession {
  readonly conversationId: string
  /**
   * Run one turn. The iterator ends after `done`; breaking out of it early
   * aborts the turn.
   */
  send(text: string): AsyncIterable<AssistEvent>
  /** Stop the turn in flight, if any. Its events end with `error` 'aborted' and `done`. */
  abort(): void
  /**
   * Reverse the view changes of a step and of every newer step, newest step
   * and latest call first. A step undoes once. A call of an undone step that
   * finishes afterwards is rolled back as it lands. Runs after any undo
   * already asked for.
   */
  undo(stepId: string): Promise<UndoReport>
  /** Whether a step still has something to undo. */
  canUndo(stepId: string): boolean
  /** The newest step that can still be undone, or null. */
  lastUndoable(): string | null
  /**
   * Whether an undo is still running (it can wait up to the loop's
   * `undoSettleMs` for calls in flight). Undos queue, one at a time, in the
   * order asked; `send` is refused with `busy` until they finish.
   */
  isUndoing(): boolean
}


/** What `policy.confirm` is asked. */
export interface ApprovalRequest {
  name: string
  input: unknown
  annotations: ToolAnnotations
  /** The call being asked about: the `approval-request` event's `callId`, so a host can match its card to the task. */
  callId: string
  stepId: string
  /** The turn's abort. When it fires the loop stops waiting and the call does not run; a host drops its question. */
  signal?: AbortSignal
  /**
   * Fires when the question has waited `turnClock.ts` APPROVAL_EXPIRY_MS unanswered:
   * the loop stops waiting and the call does not run (`expired`), so a host
   * drops its question as it does on `signal`. Separate from `signal`, which
   * names the turn (a host may key per-turn state by it).
   */
  expired?: AbortSignal
}


export interface ApprovalPolicy {
  /**
   * Whether a tool whose policy is 'confirm' may run. Optional: without it
   * every such call is denied (#1675). Share's chat answers with a card
   * (Components/Bot/assistApprovals.js, #2570). Only a
   * resolved `true` approves; any other value, a throw or a rejection denies.
   */
  confirm?: (request: ApprovalRequest) => Promise<boolean>
}


/** A per-turn context provider: the registry's sources by default. */
export type ContextProvider = () => ContextBlock[]


/**
 * The tool name the model sees. Registry names are `<provider>.<verb>`, but
 * the function-calling APIs behind every transport (OpenAI-shape and
 * Anthropic alike) allow only `[a-zA-Z0-9_-]` in a tool name, so the dots
 * become underscores. Registry names never contain an underscore
 * (registry.ts `PROVIDER_ID`, `VERB`), so the mapping is reversible.
 *
 * @param name a registry tool name, e.g. 'view.select'
 * @return the wire name, e.g. 'view_select'
 */
export function wireToolName(name: string): string {
  return name.replace(/\./g, '_')
}
