import {captureMessage} from '@sentry/react'


/**
 * The assistant's Reported Conditions that someone at Bldrs should go fix
 * (CLAUDE.md "Reported Conditions"): each is a Sentry warning with a fixed
 * message and an `['assist', condition]` fingerprint, so one cause groups
 * into one issue. `beforeSend` shadows each into GA as one coarse
 * `reported_condition` (src/index/sentry.js), so nothing here sends GA.
 *
 * - `model_unavailable`: the provider answered 404 for the model Share picks
 *   (assistModels.js ASSIST_MODEL), or found no endpoint for it that honours
 *   `data_collection: 'deny'`. The user can't fix that; we change the model.
 *   Not sent when the relay refuses a model the user picked themselves
 *   (#1934): they pick another, and the panel says so (BotChat.jsx).
 * - `runtime_load_failed`: `docs/assist/runtime.js` didn't load while the
 *   browser says it is online: a broken deploy or a bad path.
 * - `start_failed`: building the assistant threw, which is a bug.
 * - `turn_failed`: the panel threw while showing a turn's events, also a bug.
 * - `timed_out` / `stream_stalled` ({@link reportAssistTimeout}): the turn's
 *   clock ended it; a tool or the relay hung.
 *
 * What the user's own key or account causes (401/402/429), a stop and a
 * conversation grown too long (400) are shown to the user only.
 *
 * Privacy: tags are the condition, the HTTP status and the transport id
 * ('openrouter'). Never the conversation, a model name, a key, or an
 * error's text, which for an SDK error carries the request body.
 */


const MESSAGES = {
  model_unavailable: 'Assist model unavailable',
  runtime_load_failed: 'Assist runtime failed to load',
  start_failed: 'Assist failed to start',
  turn_failed: 'Assist failed while showing a reply',
}

// Once per page per condition and transport: a user who retries a broken
// model five times is one occurrence of the problem, not five, while the
// same condition on another transport (#1930's providers) is another.
const reported = new Set()


/**
 * @param {string} condition a key of MESSAGES
 * @param {object} [fields]
 * @param {number} [fields.status] HTTP status
 * @param {string} [fields.transport] transport id
 */
export function reportAssistCondition(condition, {status, transport} = {}) {
  const key = `${condition}|${transport ?? ''}`
  if (!(condition in MESSAGES) || reported.has(key)) {
    return
  }
  reported.add(key)
  try {
    captureMessage(MESSAGES[condition], {
      level: 'warning',
      fingerprint: ['assist', condition],
      tags: {
        component: 'assist',
        assist_condition: condition,
        ...(status === undefined ? {} : {assist_status: String(status)}),
        ...(transport === undefined ? {} : {assist_transport: transport}),
      },
    })
  } catch {
    // Reporting is best-effort; the user has already been told.
  }
}


/**
 * A turn the clock ended (assist/turnClock.ts): `timed_out` past the turn's
 * limit, `stream_stalled` when the model's stream went silent. Actionable,
 * so Sentry at `warning`: a turn the clock ends is a stuck tool or relay,
 * not the user's doing. Grouped by the reason and what it waited on, so a
 * tool that hangs is one issue of its own. Not once per page: each one is
 * a turn the user lost. The tool's registry name is ours, never the user's;
 * no text, model name or input.
 *
 * @param {string} reason 'timed_out' or 'stream_stalled'
 * @param {object} [fields]
 * @param {object} [fields.on] what the turn waited on, `{kind, name?}`
 * @param {string} [fields.transport] transport id
 */
export function reportAssistTimeout(reason, {on, transport} = {}) {
  const waitingOn = on?.kind === 'tool' ? on.name : 'model'
  try {
    captureMessage(reason === 'stream_stalled' ? 'Assist stream stalled' : 'Assist turn timed out', {
      level: 'warning',
      fingerprint: ['assist', reason, waitingOn],
      tags: {
        component: 'assist',
        assist_condition: reason,
        assist_waiting_on: waitingOn,
        ...(transport === undefined ? {} : {assist_transport: transport}),
      },
    })
  } catch {
    // Reporting is best-effort; the user has already been told.
  }
}


/** For tests: forget what was reported. */
export function resetAssistConditionReports() {
  reported.clear()
}
