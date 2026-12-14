/**
 * Byte-level liveness of a transport's model stream, for the turn clock's
 * stall check (`turnClock.ts` STREAM_STALL_MS). Counted at `fetch`, below the
 * SSE parser, because the parser drops the comment lines OpenRouter sends as
 * keep-alives while a model thinks before its first token: counted any
 * higher, a model thinking quietly would look like a dead connection.
 *
 * Kept free of any `ai` import, like the transports that use it.
 */


export type ActivityListener = () => void


export interface StreamActivity {
  /** `base`, with every response body's chunks reported to the listeners as they are read. */
  wrap(base: typeof fetch): typeof fetch
  /** Listen for chunks; returns the unsubscribe. */
  watch(listener: ActivityListener): () => void
}


/**
 * @return one transport's activity: its wrapped fetch and its listeners
 */
export function createStreamActivity(): StreamActivity {
  const listeners = new Set<ActivityListener>()
  const notify = () => {
    for (const listener of listeners) {
      try {
        listener()
      } catch {
        // A listener's failure must not fail the stream.
      }
    }
  }
  return {
    wrap: (base) => (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await base(input, init)
      notify()
      if (!res.body || typeof TransformStream === 'undefined') {
        return res
      }
      const counted = res.body.pipeThrough(new TransformStream({
        transform(chunk, controller) {
          notify()
          controller.enqueue(chunk)
        },
      }))
      return new Response(counted, {status: res.status, statusText: res.statusText, headers: res.headers})
    }) as typeof fetch,
    watch: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
