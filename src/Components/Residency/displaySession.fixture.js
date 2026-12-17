import {act} from '@testing-library/react'
import {getModelSessionHost, resetModelSessionHostForTest} from '../../session/modelSession'
import {storeProjection, unbindSession} from '../../store/modelProjection'
import useStore from '../../store/useStore'
import {displayMachinery} from '../../viewer/display/displayMachinery'
import {applyDisplayTerms} from './displayActions'


/**
 * The page as the Display menu's tests need it (#2613): a model shown by a
 * model session bound to the store, with the session's display upkeep
 * (session/display/modelDisplay.js) driving the real viewer-layer code, and
 * the one restore step's display term applied to it, as CadView's load does
 * (`applyViewTerms`). Without a session the store's model has no display
 * upkeep at all: the controller, the driver and the grid are the session's.
 */


let count = 0


/**
 * The page's host, configured as useModelSessionHost.js does for the
 * display, and given `viewer` as useModelDisplaySession.js would (showModel
 * hands it the store's).
 *
 * @param {object|null} [viewer]
 * @param {string} [gridColor]
 * @return {object} the host
 */
export function displayHost(viewer = null, gridColor = undefined) {
  const host = getModelSessionHost().configure({projection: storeProjection, display: displayMachinery})
  host.attachDisplayView({viewer, gridColor})
  return host
}


/**
 * Open a session of its own for `model` and show it, as a load does: the
 * model, then the link's display terms (the restore step), then ready.
 *
 * @param {object|null} model
 * @param {object} [options]
 * @param {boolean} [options.ready] raise `isModelReady`, as the step's end does
 * @return {Promise<object>} the session
 */
export async function showModel(model, {ready = true} = {}) {
  let session
  await act(async () => {
    session = displayHost(useStore.getState().viewer).open(`model-${++count}`)
    session.writeState({model})
    applyDisplayTerms(window.location, model)
    if (ready) {
      session.writeState({isModelReady: true})
    }
    await settle()
  })
  return session
}


/** @return {Promise<void>} once the display upkeep's microtask flush has run */
export async function settle() {
  for (let i = 0; i < 3; i++) {
    await Promise.resolve()
  }
}


/** Close every session and forget the page's host, for the next test. */
export async function resetDisplayHost() {
  await act(async () => {
    const host = getModelSessionHost()
    for (const session of [...host.held.values()]) {
      session.close()
    }
    host.active = null
    unbindSession()
    resetModelSessionHostForTest()
    await settle()
  })
}
