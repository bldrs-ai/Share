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

  // A session of several models (interface-shell.md "Follow-up F") has one
  // draft on each of them; two sessions on one model have one each.
  it('keys a saved chat\'s draft by the chat alone, whichever of its models is on screen', () => {
    writeAssistDraft(assistDraftKey({modelRoute: '/a.ifc', scope: 'anonymous', sessionKey: 's1'}), 'half a thought')
    expect(readAssistDraft(assistDraftKey({modelRoute: '/b.ifc', scope: 'anonymous', sessionKey: 's1'})))
      .toBe('half a thought')
    expect(readAssistDraft(assistDraftKey({modelRoute: '/a.ifc', scope: 'anonymous', sessionKey: 's2'}))).toBe('')
    expect(readAssistDraft(assistDraftKey({modelRoute: '/a.ifc', scope: 'anonymous'}))).toBe('')
  })
})
