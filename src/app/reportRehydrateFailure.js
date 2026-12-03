import {captureException} from '@sentry/react'
import {backgroundSessionsMode} from '../utils/backgroundSessionsMode'
import {LoadAbortedError} from '../utils/loadAbort'


/**
 * The failures captured here. `ensureEngine` hands the same error to every
 * read after it, so a panel that reports its own failed read (the
 * Properties panel's table build) would report this one again, once per
 * read: one failure, one event (CLAUDE.md "Reported Conditions").
 */
const reported = new WeakSet()


/**
 * A failed rehydrate (open-t200 slice 4; engine-worker.md §5.5's Reported
 * Conditions, "Rehydrate failed"): a model that loaded once could not have
 * its engine opened again, from its index sidecar or by a parse, so its
 * engine reads have no answer. Actionable, so Sentry, at `error`, one event
 * per failure: session/modelSession.js#ensureEngine calls this once and
 * gives the reads after it the same failure. Injected into the session host
 * (Containers/useModelSessionHost.js), which imports no Sentry SDK
 * (session/sessionImports.test.js).
 *
 * Structured fields only, never the model's name or path: the error is the
 * engine's or the open's, whose message carries a code; the scope's
 * `model_open` and `model_nav` tags are the load's (utils/reportModelOpen.js).
 * `beforeSend` counts it once in GA as `reported_condition`
 * (index/sentry.js), so nothing here sends GA.
 *
 * @param {Error} error
 * @param {object} info
 * @param {string} info.via `sidecar` when the open was from the index
 *   sidecar, `reparse` when it parsed, `unknown` when it failed first
 * @param {string} info.kind the engine's failure code, or the error's name
 * @param {string} info.source the open's source mode (`buffered`,
 *   `windowed`), or `unknown`
 * @param {object} [deps] for tests
 * @param {Function} [deps.capture] Sentry's captureException
 */
export function reportRehydrateFailure(error, {via, kind, source}, {capture = captureException} = {}) {
  if (error !== null && typeof error === 'object') {
    reported.add(error)
  }
  try {
    capture(error, {
      level: 'error',
      fingerprint: ['engine-rehydrate-failed', String(kind)],
      tags: {
        engine_rehydrate: String(via),
        engine_failure: String(kind),
        engine_source: String(source),
        background_sessions: backgroundSessionsMode(),
      },
    })
  } catch {
    // Reporting is best-effort; the reads already have their failure.
  }
}


/**
 * @param {*} error
 * @return {boolean} whether `error` is an evicted engine's read failing as
 *   already reported, so a reader's own report of it must be skipped: a
 *   rehydrate failure sent to Sentry by {@link reportRehydrateFailure}; one
 *   with no source to reopen (`RehydrateUnavailableError`, counted in GA as
 *   `engine_rehydrate_unavailable`, expected); or a read given up because
 *   its scene was dropped or its rehydrate evicted (`LoadAbortedError`,
 *   nothing to fix)
 */
export function isReportedRehydrateFailure(error) {
  if (error === null || typeof error !== 'object') {
    return false
  }
  // By name: the class is the session layer's (session/modelSession.js),
  // which this module, imported by a panel, does not pull in.
  return reported.has(error) || error.name === 'RehydrateUnavailableError' || error instanceof LoadAbortedError
}
