import {useEffect, useRef} from 'react'
import {recentsLedger} from '../connections/persistence'
import {reportRehydrateFailure} from '../app/reportRehydrateFailure'
import {reportEngineEviction, reportSessionEvent} from '../app/sessionEvent'
import {getEngineHost} from '../engine/EngineHost'
import {load} from '../loader/Loader'
import {LoadReporter} from '../loader/loadProgress'
import {editContextFor} from '../session/edit/editContext'
import {getModelSessionHost} from '../session/modelSession'
import {storeProjection} from '../store/modelProjection'
import {displayMachinery} from '../viewer/display/displayMachinery'


/**
 * Bind this view (CadView) to the page's model session host
 * (session/modelSession.js#getModelSessionHost; open-205 #2019,
 * design/new/in-app-model-switch.md §4.9; open-t200 slice 3a,
 * design/tracks/open-t200/layering.md §4.5, "The session host is the page's,
 * not CadView's").
 *
 * The host is the page's, so a session outlives the view that opened it, and
 * the view hands it what the session layer must not import: the loader, each
 * run's reporter (it reaches Sentry's React SDK), the engine host, the page's
 * recents ledger, the store's projection, the edit context's maker and the
 * display's viewer-layer code (viewer/display/displayMachinery.js). The
 * view's `onForget` is the host's from this view's mount on.
 *
 * Leaving on unmount: an in-app open across route families (`/v/p`, `/v/gh`
 * and `/v/local-only` sit under one parent route; `/v/u` and `/v/g` do not,
 * ShareRoutes.jsx) remounts Share and CadView. Left running, the old view's
 * load streamed into the viewer the next view disposed and failed at its
 * scene: an alert, a Sentry capture, and `load_failed`, over the model the
 * user had just opened (found by step F's burn-in, GoogleDriveConnect.spec.ts:
 * a Drive pick from a hosted model). So on unmount, a microtask later and
 * only if no view has bound since, the host leaves the active session. A
 * remount binds the next view first, which leaves the session to it: the
 * next view's open closes it if it is another model's. The microtask is for
 * StrictMode (index.jsx), which runs the cleanup and the effect again at once
 * in development; that is no unmount, and a load already started then (a
 * remount into the store's viewer) would be given up and started again for
 * nothing.
 *
 * @param {Function} onForget the host's `onForget` while this view is bound.
 *   The latest one is called, so it may close over the current render.
 * @return {object} the page's ModelSessionHost
 */
export default function useModelSessionHost(onForget) {
  const onForgetRef = useRef(onForget)
  onForgetRef.current = onForget
  const engineHost = getEngineHost()
  // Admission's evictions, counted (EngineHost#evictOwner_): expected and
  // self-healing, so never Sentry, and through the cookieless session-event
  // report, since browser GA is off (#2354; app/sessionEvent.js). Set here,
  // as the session's reporter is, because the engine layer reaches no
  // reporting module.
  engineHost.setEvictionReporter(reportEngineEviction)
  const host = getModelSessionHost().configure({
    makeReport: (options) => new LoadReporter(options),
    engineHost,
    load,
    env: {recents: recentsLedger},
    projection: storeProjection,
    // Slice 4's conditions (engine-worker.md §5.5): a session gone dormant
    // and a rehydrate, counted through the same cookieless report; a failed
    // rehydrate, to Sentry.
    reportEvent: reportSessionEvent,
    captureRehydrateFailure: reportRehydrateFailure,
    // How a session's editing makes its model's edit context (#2624,
    // session/edit/modelEditing.js): the batched backend reaches Sentry.
    editContextFor,
    // What a session's display drives (#2613, session/display/modelDisplay.js):
    // the residency appliers, the motion driver and the grid, viewer code the
    // session layer may not import.
    display: displayMachinery,
  })
  const isMountedRef = useRef(false)
  useEffect(() => {
    isMountedRef.current = true
    const token = host.bindView((options) => onForgetRef.current(options))
    return () => {
      isMountedRef.current = false
      queueMicrotask(() => {
        if (!isMountedRef.current) {
          host.leaveIfBound(token)
        }
      })
    }
  }, [host])
  return host
}
