import {answerApproval, confirmInChat, isApprovalPending} from './assistApprovals'


describe('assistApprovals', () => {
  it('holds the question until the card answers, and only Approve is a yes', async () => {
    const yes = confirmInChat({callId: 'a'})
    const no = confirmInChat({callId: 'b'})
    expect(isApprovalPending('a')).toBe(true)
    expect(answerApproval('a', true)).toBe(true)
    expect(answerApproval('b', false)).toBe(true)
    expect(await yes).toBe(true)
    expect(await no).toBe(false)
    expect(isApprovalPending('a')).toBe(false)
    // Answered once: a second click has nothing to answer.
    expect(answerApproval('a', true)).toBe(false)
  })

  it('treats anything but true as a no', async () => {
    const asked = confirmInChat({callId: 'c'})
    answerApproval('c', 'yes')
    expect(await asked).toBe(false)
  })

  it('declines when the turn is stopped, and takes the question down', async () => {
    const controller = new AbortController()
    const asked = confirmInChat({callId: 'd', signal: controller.signal})
    controller.abort()
    expect(await asked).toBe(false)
    expect(isApprovalPending('d')).toBe(false)
    expect(answerApproval('d', true)).toBe(false)
  })

  it('declines a question it cannot show: a turn already stopped, or no call id', async () => {
    const controller = new AbortController()
    controller.abort()
    expect(await confirmInChat({callId: 'e', signal: controller.signal})).toBe(false)
    expect(await confirmInChat({})).toBe(false)
  })

  it('declines both of two calls in flight under one id, so no card is left that answers nothing', async () => {
    const first = confirmInChat({callId: 'f'})
    expect(await confirmInChat({callId: 'f'})).toBe(false)
    expect(await first).toBe(false)
    expect(isApprovalPending('f')).toBe(false)
  })

  it('keeps a collided id declined for the rest of its turn, and asks again in the next', async () => {
    const turn = new AbortController()
    const first = confirmInChat({callId: 'g', signal: turn.signal})
    expect(await confirmInChat({callId: 'g', signal: turn.signal})).toBe(false)
    expect(await first).toBe(false)
    // A third call under the id: its task was closed by the first two's denials.
    expect(await confirmInChat({callId: 'g', signal: turn.signal})).toBe(false)
    expect(isApprovalPending('g')).toBe(false)
    // A provider that reuses the id in a later turn is asked as usual.
    const next = confirmInChat({callId: 'g', signal: new AbortController().signal})
    expect(isApprovalPending('g')).toBe(true)
    answerApproval('g', true)
    expect(await next).toBe(true)
  })

  it('takes a question down when it expires, without touching the turn\'s collided ids', async () => {
    const turn = new AbortController()
    const expired = new AbortController()
    const asked = confirmInChat({callId: 'x1', signal: turn.signal, expired: expired.signal})
    expect(isApprovalPending('x1')).toBe(true)
    expired.abort()
    expect(await asked).toBe(false)
    expect(isApprovalPending('x1')).toBe(false)
    expect(answerApproval('x1', true)).toBe(false)
    // An already-expired question is never asked.
    expect(await confirmInChat({callId: 'x2', expired: expired.signal})).toBe(false)
    expect(isApprovalPending('x2')).toBe(false)
  })
})
