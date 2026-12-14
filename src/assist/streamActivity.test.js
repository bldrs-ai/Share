/** @jest-environment node */ // eslint-disable-line jsdoc/check-tag-names
/* eslint-disable no-magic-numbers */
import {createStreamActivity} from './streamActivity'


describe('assist/streamActivity', () => {
  it('reports the response and each chunk of its body, keep-alive comments included, and passes them through', async () => {
    const encoder = new TextEncoder()
    const parts = [': OPENROUTER PROCESSING\n\n', ': OPENROUTER PROCESSING\n\n', 'data: {"x":1}\n\n']
    const body = new ReadableStream({
      start(controller) {
        parts.forEach((part) => controller.enqueue(encoder.encode(part)))
        controller.close()
      },
    })
    const activity = createStreamActivity()
    let heard = 0
    const unwatch = activity.watch(() => {
      heard++
    })
    const fetchFn = activity.wrap(() => Promise.resolve(new Response(body, {status: 200, headers: {'x-a': 'b'}})))
    const res = await fetchFn('https://example.test/', {})
    expect(heard).toBe(1)
    expect(res.status).toBe(200)
    expect(res.headers.get('x-a')).toBe('b')
    expect(await res.text()).toBe(parts.join(''))
    expect(heard).toBe(1 + parts.length)

    unwatch()
    const again = await activity.wrap(() => Promise.resolve(new Response('later')))('https://example.test/')
    await again.text()
    expect(heard).toBe(1 + parts.length)
  })

  it('keeps an error response readable, and a listener that throws does not fail the stream', async () => {
    const activity = createStreamActivity()
    activity.watch(() => {
      throw new Error('listener bug')
    })
    const res = await activity.wrap(() => Promise.resolve(new Response('{"error":"x"}', {status: 402})))('u')
    expect(res.ok).toBe(false)
    expect(await res.json()).toEqual({error: 'x'})
  })
})
