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

  it('declines a question it cannot show: a turn already stopped, no call id, or one already asked', async () => {
    const controller = new AbortController()
    controller.abort()
    expect(await confirmInChat({callId: 'e', signal: controller.signal})).toBe(false)
    expect(await confirmInChat({})).toBe(false)
    const first = confirmInChat({callId: 'f'})
    expect(await confirmInChat({callId: 'f'})).toBe(false)
    // The first one still stands.
    answerApproval('f', true)
    expect(await first).toBe(true)
  })
})
