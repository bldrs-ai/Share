import {
  TOOL_CUT,
  TOOL_HIDE,
  TOOL_ISOLATE,
  TOOL_WALK,
  isSwitchable,
  offTools,
  onTools,
} from './viewToolsState'


const IDLE = {
  isTempIsolationModeOn: false, isIsolationOff: false, hiddenElements: {}, isHidingOff: false, cutPlanes: [], walkMode: 'off',
}


describe('viewToolsState', () => {
  describe('onTools', () => {
    it('is empty while no tool is on', () => {
      expect(onTools(IDLE)).toEqual([])
    })

    it('names each tool that is on, in the bar\'s order', () => {
      expect(onTools({
        ...IDLE,
        hiddenElements: {12: true},
        cutPlanes: [{direction: 'x', offset: 0}],
        walkMode: 'walking',
      })).toEqual([TOOL_HIDE, TOOL_CUT, TOOL_WALK])
    })

    it('counts hidden elements only while one is hidden now', () => {
      expect(onTools({...IDLE, hiddenElements: {12: false}})).toEqual([])
      expect(onTools({...IDLE, hiddenElements: {12: false, 13: true}})).toEqual([TOOL_HIDE])
    })

    it('counts placing a walker as walk being on', () => {
      expect(onTools({...IDLE, walkMode: 'placing'})).toEqual([TOOL_WALK])
    })

    it('during isolation leaves out cut planes, as ElementsControl does, and keeps hidden elements (#2546)', () => {
      expect(onTools({
        ...IDLE,
        isTempIsolationModeOn: true,
        hiddenElements: {12: true},
        cutPlanes: [{direction: 'x', offset: 0}],
        walkMode: 'walking',
      })).toEqual([TOOL_ISOLATE, TOOL_HIDE, TOOL_WALK])
    })

    // #2609. Break-it: list the isolation only while it is drawn, and the
    // chip of an isolation switched off leaves the bar.
    it('keeps an isolation and hides switched off, as off, and offers cut planes again', () => {
      const state = {
        ...IDLE,
        isIsolationOff: true,
        isHidingOff: true,
        cutPlanes: [{direction: 'x', offset: 0}],
      }
      expect(onTools(state)).toEqual([TOOL_ISOLATE, TOOL_HIDE, TOOL_CUT])
      expect([...offTools(state)]).toEqual([TOOL_ISOLATE, TOOL_HIDE])
      expect(offTools({...IDLE, isTempIsolationModeOn: true, hiddenElements: {12: true}}).size).toBe(0)
    })

    it('switches only the isolation and the hides; Cut and Walk only stop', () => {
      expect([TOOL_ISOLATE, TOOL_HIDE, TOOL_CUT, TOOL_WALK].map(isSwitchable)).toEqual([true, true, false, false])
    })
  })
})
