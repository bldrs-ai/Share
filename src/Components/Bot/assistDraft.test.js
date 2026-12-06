import {assistDraftKey, readAssistDraft, resetAssistDrafts, writeAssistDraft} from './assistDraft'


describe('Bot/assistDraft', () => {
  afterEach(() => resetAssistDrafts())

  it('keeps a draft per model and sign-in', () => {
    const onA = assistDraftKey({modelRoute: '/a.ifc', scope: 'anonymous'})
    writeAssistDraft(onA, 'about a')
    expect(readAssistDraft(onA)).toBe('about a')
    expect(readAssistDraft(assistDraftKey({modelRoute: '/a.ifc', scope: 'anonymous'}))).toBe('about a')
    expect(readAssistDraft(assistDraftKey({modelRoute: '/b.ifc', scope: 'anonymous'}))).toBe('')
    expect(readAssistDraft(assistDraftKey({modelRoute: '/a.ifc', scope: 'user-1234abcd'}))).toBe('')
    expect(readAssistDraft(assistDraftKey({modelRoute: null, scope: 'anonymous'}))).toBe('')
  })

  it('forgets a draft set to empty, and every draft on reset', () => {
    const key = assistDraftKey({modelRoute: '/a.ifc', scope: 'anonymous'})
    writeAssistDraft(key, 'x')
    writeAssistDraft(key, '')
    expect(readAssistDraft(key)).toBe('')
    writeAssistDraft(key, 'y')
    resetAssistDrafts()
    expect(readAssistDraft(key)).toBe('')
  })

  it('can\'t confuse two pairs whose parts run together', () => {
    writeAssistDraft(assistDraftKey({modelRoute: 'b', scope: 'a|'}), 'one')
    expect(readAssistDraft(assistDraftKey({modelRoute: '|b', scope: 'a'}))).toBe('')
  })
})
