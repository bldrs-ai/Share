import {
  MENTION_LABEL_MAX,
  asMention,
  hasMention,
  mentionLabel,
  mentionMarkdown,
  parseMentions,
  pendingMentionCount,
  requestMention,
  resetMentionRequests,
  serializeMentions,
  subscribeMentionRequests,
  takeMentionRequests,
} from './chatMentions'


// A canonical compressed GlobalId (model-edit.md §5): 22 characters, first 0–3.
const GLOBAL_ID = '2O2Fr$t4X7Zf8NOew3FLOH'


describe('Components/Bot/chatMentions', () => {
  afterEach(() => {
    resetMentionRequests()
  })

  describe('mentionLabel', () => {
    it('keeps a plain name', () => {
      expect(mentionLabel('Wand-036')).toBe('Wand-036')
    })

    it('takes out what would end the link text, and collapses space', () => {
      expect(mentionLabel(' Wall [A]\n  north ')).toBe('Wall A north')
    })

    it('cuts a long name with an ellipsis', () => {
      const label = mentionLabel('x'.repeat(MENTION_LABEL_MAX * 2))
      expect(label).toHaveLength(MENTION_LABEL_MAX)
      expect(label.endsWith('…')).toBe(true)
    })
  })

  describe('asMention', () => {
    it('takes a label and a well-formed ref', () => {
      expect(asMention({label: 'Wand-036', ref: `g${GLOBAL_ID}`})).toEqual({label: 'Wand-036', ref: `g${GLOBAL_ID}`})
      expect(asMention({label: 'Bolt', ref: 'o1.2.3'})).toEqual({label: 'Bolt', ref: 'o1.2.3'})
    })

    it('refuses a bare express id, a malformed ref and an empty label', () => {
      expect(asMention({label: 'Wall', ref: '123'})).toBeNull()
      expect(asMention({label: 'Wall', ref: 'eabc'})).toBeNull()
      expect(asMention({label: '  ', ref: 'e1'})).toBeNull()
      expect(asMention(null)).toBeNull()
    })
  })

  describe('the message text', () => {
    it('writes a mention as the assistant writes one, a ref: link', () => {
      expect(mentionMarkdown({label: 'Wand-036', ref: `g${GLOBAL_ID}`})).toBe(`[Wand-036](ref:g${GLOBAL_ID})`)
    })

    it('percent-encodes parentheses a name path can hold, and still reads it back', () => {
      const text = mentionMarkdown({label: 'Box (2)', ref: 'nBox%20(2)'})
      expect(text).toBe('[Box (2)](ref:nBox%20%282%29)')
      expect(parseMentions(text)).toEqual([{type: 'mention', label: 'Box (2)', ref: 'nBox%20%282%29'}])
    })

    it('splits words and mentions in order, and round-trips', () => {
      const text = `see [Wand-036](ref:g${GLOBAL_ID}) and\n[Door](ref:e12) now`
      const segments = parseMentions(text)
      expect(segments).toEqual([
        {type: 'text', text: 'see '},
        {type: 'mention', label: 'Wand-036', ref: `g${GLOBAL_ID}`},
        {type: 'text', text: ' and\n'},
        {type: 'mention', label: 'Door', ref: 'e12'},
        {type: 'text', text: ' now'},
      ])
      expect(serializeMentions(segments)).toBe(text)
      expect(hasMention(text)).toBe(true)
    })

    it('leaves a link that is not a well-formed ref: as typed', () => {
      const text = 'a [site](https://example.com) and [x](ref:123)'
      expect(parseMentions(text)).toEqual([{type: 'text', text}])
      expect(hasMention(text)).toBe(false)
    })
  })

  describe('"Mention in chat" requests', () => {
    it('queue until taken, and tell each listener', () => {
      const listener = jest.fn()
      const unsubscribe = subscribeMentionRequests(listener)
      expect(requestMention({label: 'Wand-036', ref: 'e7'})).toBe(true)
      expect(listener).toHaveBeenCalledTimes(1)
      expect(pendingMentionCount()).toBe(1)
      expect(takeMentionRequests()).toEqual([{label: 'Wand-036', ref: 'e7'}])
      expect(pendingMentionCount()).toBe(0)
      unsubscribe()
      requestMention({label: 'Door', ref: 'e8'})
      expect(listener).toHaveBeenCalledTimes(1)
    })

    it('carry the text a template puts around the mention', () => {
      requestMention({label: 'Door', ref: 'e8'}, {before: 'Edit ', after: ': '})
      expect(takeMentionRequests()).toEqual([{label: 'Door', ref: 'e8', before: 'Edit ', after: ': '}])
    })

    it('refuse what is not a mention', () => {
      expect(requestMention({label: 'Wall', ref: '123'})).toBe(false)
      expect(pendingMentionCount()).toBe(0)
    })
  })
})
