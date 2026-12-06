import {addUsage, assistUsage, chatTokens, noteAssistUsage, resetAssistUsage} from './assistUsage'


describe('assistUsage', () => {
  afterEach(() => resetAssistUsage())


  it('sums one chat\'s sends', () => {
    let state = addUsage(null, 'c1', {type: 'usage', inputTokens: 120, outputTokens: 12, totalTokens: 132})
    state = addUsage(state, 'c1', {type: 'usage', inputTokens: 200, outputTokens: 30, totalTokens: 230})
    const total = 362
    expect(state).toEqual({conversationId: 'c1', inputTokens: 320, outputTokens: 42, totalTokens: total})
    expect(chatTokens(state, 'c1')).toBe(total)
  })

  it('starts again for another chat (a New chat, another model)', () => {
    let state = addUsage(null, 'c1', {type: 'usage', inputTokens: 1, outputTokens: 2, totalTokens: 3})
    expect(chatTokens(state, 'c2')).toBe(0)
    state = addUsage(state, 'c2', {type: 'usage', inputTokens: 5, outputTokens: 5, totalTokens: 10})
    expect(state).toEqual({conversationId: 'c2', inputTokens: 5, outputTokens: 5, totalTokens: 10})
    expect(chatTokens(state, 'c1')).toBe(0)
  })

  it('adds the parts when the provider gives no total, and ignores counts that aren\'t', () => {
    let state = addUsage(null, 'c1', {type: 'usage', inputTokens: 7, outputTokens: 3})
    expect(state.totalTokens).toBe(10)
    state = addUsage(state, 'c1', {type: 'usage'})
    state = addUsage(state, 'c1', {type: 'usage', inputTokens: NaN, outputTokens: -4, totalTokens: Infinity})
    expect(state).toEqual({conversationId: 'c1', inputTokens: 7, outputTokens: 3, totalTokens: 10})
  })

  it('is an external store its readers hear from', () => {
    const heard = jest.fn()
    const unsubscribe = assistUsage.subscribe(heard)
    noteAssistUsage('c9', {type: 'usage', inputTokens: 1, outputTokens: 1, totalTokens: 2})
    expect(heard).toHaveBeenCalledTimes(1)
    expect(chatTokens(assistUsage.get(), 'c9')).toBe(2)
    unsubscribe()
    noteAssistUsage('c9', {type: 'usage', totalTokens: 2})
    expect(heard).toHaveBeenCalledTimes(1)
    expect(chatTokens(assistUsage.get(), 'c9')).toBe(4)
  })
})
