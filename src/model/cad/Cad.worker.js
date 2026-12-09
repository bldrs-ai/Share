// The CAD kernel, off the main thread (create-320 Tier 2;
// design/new/create-engine.md §"Tier 2: SMLib").
//
// SMLib (`@classcad/smlibwasm`) instantiates a 6.2 MB wasm in a top-level
// await at import, and every modeling call after that is synchronous: a
// boolean chain or a fillet can hold a thread for seconds. Both are reasons
// to keep it here, out of the main bundle and off the main thread, built as
// its own module bundle beside it (tools/esbuild/build.js, which also copies
// `smlibwasm.wasm` next to it, where the module's `new URL(..., import.meta.url)`
// looks for it).
//
// Module worker only: the top-level await needs it, and every browser that
// runs Share's engine has module workers.
//
// Protocol: `{id, tree, name}` in; `{id, ok: true, result}` or
// `{id, ok: false, error: {name, message}}` out (cadService.js). A `ready`
// message with no id announces that the kernel loaded.
import * as S from '@classcad/smlibwasm'
import {buildPartStep} from './buildPart'


self.addEventListener('message', (event) => {
  const {id, tree, name} = event.data ?? {}
  if (typeof id !== 'number') {
    return
  }
  try {
    const result = buildPartStep(S, tree, name)
    self.postMessage({id, ok: true, result})
  } catch (e) {
    // The kernel's own error classes (ModelingError, KernelError) and the
    // tree checks' TypeError/RangeError all carry a message written for the
    // person changing the tree, so it is passed on as it is.
    self.postMessage({id, ok: false, error: {name: e?.name ?? 'Error', message: String(e?.message ?? e)}})
  }
})

self.postMessage({ready: true, version: S.version ?? null})
