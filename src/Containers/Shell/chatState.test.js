import {DEFAULT_MODEL_LABEL} from '../../tools/assistModels'
import {ESCAPE_CLOSE, ESCAPE_LEAVE_FULL_SCENE, chatEscapeStep, modelChoiceLabel, replySummary} from './chatState'


describe('chatState', () => {
  describe('replySummary', () => {
    it('is null before any reply has text', () => {
      expect(replySummary([])).toBeNull()
      expect(replySummary(undefined)).toBeNull()
      expect(replySummary([
        {kind: 'user', text: 'select the walls'},
        {kind: 'assistant', text: '   '},
        {kind: 'tasks', tasks: []},
      ])).toBeNull()
    })

    it('is the first line of the newest reply with text, not an error, notice or the user', () => {
      expect(replySummary([
        {kind: 'assistant', text: 'An older reply.'},
        {kind: 'user', text: 'and now?'},
        {kind: 'assistant', text: '\n\nSelected 7 proxies.\nThey are under Build.'},
        {kind: 'error', text: 'Something went wrong.'},
        {kind: 'notice', text: 'A notice.'},
      ])).toBe('Selected 7 proxies.')
    })

    it('drops Markdown line marks and inline emphasis', () => {
      expect(replySummary([{kind: 'assistant', text: '## **Project**: `Bldrs`'}])).toBe('Project: Bldrs')
      expect(replySummary([{kind: 'assistant', text: '- first item\n- second'}])).toBe('first item')
      expect(replySummary([{kind: 'assistant', text: '> 1. quoted   and  spaced'}])).toBe('quoted and spaced')
      // A line that is only marks says nothing; there is no other line.
      expect(replySummary([{kind: 'assistant', text: '***'}])).toBeNull()
    })

    it('cuts a long line with an ellipsis at the limit', () => {
      const limit = 20
      const line = 'word '.repeat(limit * 2).trim()
      const summary = replySummary([{kind: 'assistant', text: line}], limit)
      expect(summary).toHaveLength(limit)
      expect(summary.endsWith('…')).toBe(true)
      expect(replySummary([{kind: 'assistant', text: 'short'}], limit)).toBe('short')
    })
  })


  describe('modelChoiceLabel', () => {
    it('says what answers next', () => {
      expect(modelChoiceLabel({freeModels: false, model: null}, false)).toBe(DEFAULT_MODEL_LABEL)
      expect(modelChoiceLabel({freeModels: true, model: 'x/picked'}, false)).toBe('Free models')
      expect(modelChoiceLabel({freeModels: false, model: 'x/picked'}, false)).toBe('x/picked')
      // A key of the user's own always uses the default.
      expect(modelChoiceLabel({freeModels: true, model: 'x/picked'}, true)).toBe(DEFAULT_MODEL_LABEL)
    })
  })


  describe('chatEscapeStep', () => {
    it('leaves full scene first on a desktop, else closes', () => {
      expect(chatEscapeStep({isFullScene: true, isMobile: false})).toBe(ESCAPE_LEAVE_FULL_SCENE)
      expect(chatEscapeStep({isFullScene: false, isMobile: false})).toBe(ESCAPE_CLOSE)
      // A phone draws no full scene, so it closes.
      expect(chatEscapeStep({isFullScene: true, isMobile: true})).toBe(ESCAPE_CLOSE)
    })
  })
})
