import {DEFAULT_MODEL_LABEL} from '../../tools/assistModels'
import {
  CHAT_BACKING_FRAME,
  CHAT_BACKING_NONE,
  CHAT_BACKING_VEIL,
  ESCAPE_CLOSE,
  ESCAPE_LEAVE_FULL_SCENE,
  chatEscapeStep,
  chatFrameView,
  chatFullSceneRight,
  modelChoiceLabel,
  replySummary,
  sessionSummary,
} from './chatState'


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

  describe('sessionSummary (Follow-up E)', () => {
    it('is the chip\'s summary whenever the chat has a reply', () => {
      const messages = [
        {kind: 'user', text: 'Where is the roof?'},
        {kind: 'assistant', text: '## **On top**, as usual'},
        {kind: 'user', text: 'And the door?'},
      ]
      expect(sessionSummary(messages)).toBe(replySummary(messages))
      expect(sessionSummary(messages)).toBe('On top, as usual')
    })

    it('is "You: " and the user\'s newest message before any reply, and nothing for an empty chat', () => {
      expect(sessionSummary([{kind: 'user', text: '  first\n  line two'}, {kind: 'notice', text: 'Paused'}]))
        .toBe('You: first')
      expect(sessionSummary([{kind: 'user', text: 'one'}, {kind: 'error', text: 'x'}, {kind: 'user', text: 'two   words'}]))
        .toBe('You: two words')
      expect(sessionSummary([])).toBeNull()
      expect(sessionSummary([{kind: 'notice', text: 'n'}, {kind: 'user', text: '   '}])).toBeNull()
    })

    it('cuts a long one at the limit, as the chip does', () => {
      const limit = 12
      const label = sessionSummary([{kind: 'user', text: 'a very long question indeed'}], limit)
      expect(label).toHaveLength(limit)
      expect(label.endsWith('…')).toBe(true)
      expect(label.startsWith('You: ')).toBe(true)
    })
  })

  describe('chatFrameView (Follow-up D)', () => {
    const windowed = {isPinned: false, isMinimized: false, isFullScene: false, isBackingOn: false, isVeilOn: true}

    it('draws a windowed chat frameless, its glass and header only while hovered, focused, dragged or in settings', () => {
      expect(chatFrameView(windowed)).toEqual({
        isFramed: false, isHeaderShown: false, isGlassShown: false, hasOpacityControl: true, backing: CHAT_BACKING_NONE,
      })
      for (const cause of ['isHovered', 'hasFocus', 'isDragging', 'isSettingsOpen']) {
        const view = chatFrameView({...windowed, [cause]: true})
        expect(view.isHeaderShown, cause).toBe(true)
        expect(view.isGlassShown, cause).toBe(true)
      }
    })

    it('keeps the header drawn minimized and where nothing can hover', () => {
      expect(chatFrameView({...windowed, isMinimized: true}).isHeaderShown).toBe(true)
      expect(chatFrameView({...windowed, canHover: false}).isHeaderShown).toBe(true)
    })

    it('puts the backing behind a windowed chat by its own switch, off by default', () => {
      expect(chatFrameView({...windowed, isBackingOn: true}).backing).toBe(CHAT_BACKING_FRAME)
      // The veil's switch is full scene's, not this one.
      expect(chatFrameView({...windowed, isVeilOn: true}).backing).toBe(CHAT_BACKING_NONE)
    })

    it('draws a pinned chat as a framed panel: header always, no glass, no opacity control', () => {
      expect(chatFrameView({...windowed, isPinned: true, isBackingOn: true})).toEqual({
        isFramed: true, isHeaderShown: true, isGlassShown: false, hasOpacityControl: false, backing: CHAT_BACKING_NONE,
      })
    })

    it('in full scene keeps the header, and veils by the veil\'s switch', () => {
      const full = {...windowed, isFullScene: true}
      expect(chatFrameView(full)).toEqual({
        isFramed: false, isHeaderShown: true, isGlassShown: false, hasOpacityControl: true, backing: CHAT_BACKING_VEIL,
      })
      expect(chatFrameView({...full, isVeilOn: false, isBackingOn: true}).backing).toBe(CHAT_BACKING_NONE)
      // Full scene wins over pinned, as the frame's placement does.
      expect(chatFrameView({...full, isPinned: true}).isFramed).toBe(false)
    })
  })


  describe('chatFullSceneRight (Follow-up D)', () => {
    const width = 300
    const margin = 8
    const apps = 284
    const floatingStack = width + (2 * margin)
    const base = {shown: [], pinned: [], panelWidth: width, panelMargin: margin, appsWidth: 0}

    it('is nothing with nothing open on the right', () => {
      expect(chatFullSceneRight(base)).toBe(0)
    })

    it('makes room for a floating panel and its margins, or a pinned column flush', () => {
      expect(chatFullSceneRight({...base, shown: ['notes']})).toBe(floatingStack)
      expect(chatFullSceneRight({...base, shown: ['notes'], pinned: ['notes']})).toBe(width)
      // A floating panel beside a pinned one hangs off the column with its margins.
      expect(chatFullSceneRight({...base, shown: ['notes', 'properties'], pinned: ['notes']})).toBe(floatingStack)
    })

    it('adds a floating Apps drawer, and takes the card\'s reach when it is further', () => {
      expect(chatFullSceneRight({...base, appsWidth: apps})).toBe(apps)
      expect(chatFullSceneRight({...base, shown: ['notes'], appsWidth: apps})).toBe(apps + floatingStack)
      expect(chatFullSceneRight({...base, shown: ['notes'], cardReserve: floatingStack + 1})).toBe(floatingStack + 1)
      expect(chatFullSceneRight({...base, shown: ['notes'], cardReserve: floatingStack - 1})).toBe(floatingStack)
    })
  })
})
