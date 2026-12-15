import useStore from '../../store/useStore'
import {
  TOOL_CUT,
  TOOL_HIDE,
  TOOL_ISOLATE,
  TOOL_WALK,
  isSwitchable,
  offTools,
  onTools,
  toggleTool,
  turnToolOff,
} from './viewToolsState'


const mockNoteUserDisplayChange = jest.fn()
jest.mock('../../Components/Share/viewLink', () => ({
  ...jest.requireActual('../../Components/Share/viewLink'),
  noteUserDisplayChange: () => mockNoteUserDisplayChange(),
}))
const mockResetState = jest.fn()
jest.mock('../../Components/CutPlane/CutPlaneMenu', () => ({
  __esModule: true,
  default: () => null,
  resetState: (...args) => mockResetState(...args),
}))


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


  describe('turnToolOff', () => {
    let initial
    let viewer
    let walkController

    beforeAll(() => {
      initial = useStore.getState()
    })

    beforeEach(() => {
      jest.clearAllMocks()
      viewer = {
        isolator: {
          toggleIsolationMode: jest.fn(), resetTempIsolation: jest.fn(), unHideAllElements: jest.fn(),
          hideSelectedElements: jest.fn(), setIsolationOn: jest.fn(), setHidesOn: jest.fn(),
        },
      }
      walkController = {mode: 'walking', exit: jest.fn(), startPlacing: jest.fn()}
      useStore.setState({viewer, walkController})
    })

    afterAll(() => {
      useStore.setState(initial, true)
    })

    // Ends it, drawn or switched off (#2609): never the toggle, which would
    // isolate the selection while the isolation is off.
    it('ends the isolation and notes the user\'s display change', () => {
      turnToolOff(TOOL_ISOLATE)
      expect(viewer.isolator.resetTempIsolation).toHaveBeenCalledTimes(1)
      expect(viewer.isolator.toggleIsolationMode).not.toHaveBeenCalled()
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(1)
    })

    it('shows every hidden element and notes the change, as Show all', () => {
      turnToolOff(TOOL_HIDE)
      expect(viewer.isolator.unHideAllElements).toHaveBeenCalledTimes(1)
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(1)
    })

    it('clears the cut planes as CutPlaneMenu\'s Clear all, with the store\'s setters', () => {
      turnToolOff(TOOL_CUT)
      const {setCutPlaneDirections, setIsCutPlaneActive} = useStore.getState()
      expect(mockResetState).toHaveBeenCalledWith(viewer, setCutPlaneDirections, setIsCutPlaneActive)
      expect(mockNoteUserDisplayChange).not.toHaveBeenCalled()
    })

    it('stops walking, as the person button does', () => {
      turnToolOff(TOOL_WALK)
      expect(walkController.exit).toHaveBeenCalledTimes(1)
      expect(walkController.startPlacing).not.toHaveBeenCalled()
    })
  })


  // #2609: a press on the chip's body.
  describe('toggleTool', () => {
    let initial
    let viewer

    beforeAll(() => {
      initial = useStore.getState()
    })

    beforeEach(() => {
      jest.clearAllMocks()
      viewer = {isolator: {setIsolationOn: jest.fn(), setHidesOn: jest.fn(), resetTempIsolation: jest.fn()}}
      useStore.setState({viewer, walkController: {mode: 'walking', exit: jest.fn(), startPlacing: jest.fn()}})
    })

    afterAll(() => {
      useStore.setState(initial, true)
    })

    it('switches a drawn isolation off and one that is off back on, noting each change', () => {
      useStore.setState({isIsolationOff: false})
      toggleTool(TOOL_ISOLATE)
      expect(viewer.isolator.setIsolationOn).toHaveBeenLastCalledWith(false)
      useStore.setState({isIsolationOff: true})
      toggleTool(TOOL_ISOLATE)
      expect(viewer.isolator.setIsolationOn).toHaveBeenLastCalledWith(true)
      expect(viewer.isolator.resetTempIsolation).not.toHaveBeenCalled()
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(2)
    })

    it('switches the hides off and back on', () => {
      useStore.setState({isHidingOff: false})
      toggleTool(TOOL_HIDE)
      expect(viewer.isolator.setHidesOn).toHaveBeenLastCalledWith(false)
      useStore.setState({isHidingOff: true})
      toggleTool(TOOL_HIDE)
      expect(viewer.isolator.setHidesOn).toHaveBeenLastCalledWith(true)
    })

    it('stops walking, as its remove does', () => {
      const {walkController} = useStore.getState()
      toggleTool(TOOL_WALK)
      expect(walkController.exit).toHaveBeenCalledTimes(1)
    })
  })
})
