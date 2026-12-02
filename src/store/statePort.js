import useStore from './useStore'


/**
 * The store as a state port (session/statePort.js), which the binder hands
 * the viewer at attach (Containers/rootBinding.js). Until slice 3a puts each
 * session's state behind its own port, a model's per-model state is the
 * store's (store/modelState.js), so this is the attached model's state.
 */
export const storeStatePort = Object.freeze({
  get: () => useStore.getState(),
  set: (partial) => useStore.setState(partial),
  subscribe: (listener) => useStore.subscribe(listener),
})
